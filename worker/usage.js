// Usage estimation and free-tier alert emails.

import { nowSec, todayUtc, json } from "./utils.js";

// Workers AI pricing used for estimates (dollars per 1M tokens), converted with
// $0.011 per 1,000 neurons => 1 neuron = $0.000011.
const NEURON_DOLLAR = 0.011 / 1000;
const LLM_RATES = {
  "@cf/meta/llama-3.1-8b-instruct-fast": { in: 0.045, out: 0.384 },
  "@cf/meta/llama-3.1-8b-instruct": { in: 0.045, out: 0.384 },
  "@cf/meta/llama-3.2-3b-instruct": { in: 0.021, out: 0.304 },
  "@cf/meta/llama-3.2-1b-instruct": { in: 0.027, out: 0.201 },
};
const DEFAULT_LLM_RATE = { in: 0.06, out: 0.4 };
const WHISPER_NEURONS_PER_SECOND = 0.6857; // ~41 neurons per audio minute

const DEFAULT_NEURON_LIMIT = 10000;
const DEFAULT_R2_LIMIT_BYTES = 10 * 1024 * 1024 * 1024; // 10 GB free
const DEFAULT_D1_LIMIT_BYTES = 500 * 1024 * 1024; // 500 MB per database on the free plan
const DEFAULT_ALERT_THRESHOLD = 0.8;

function thresholdOf(env) {
  const v = parseFloat(env.ALERT_THRESHOLD || "");
  return Number.isFinite(v) && v > 0 && v < 1 ? v : DEFAULT_ALERT_THRESHOLD;
}

export function estimateLlmNeurons(model, inputChars, outputChars) {
  const rate = LLM_RATES[model] || DEFAULT_LLM_RATE;
  const inputTokens = Math.ceil(Math.max(0, inputChars) / 4);
  const outputTokens = Math.ceil(Math.max(0, outputChars) / 4);
  const dollars =
    (inputTokens / 1e6) * rate.in + (outputTokens / 1e6) * rate.out;
  return dollars / NEURON_DOLLAR;
}

export function estimateWhisperNeurons(audioSeconds) {
  return Math.max(0, audioSeconds) * WHISPER_NEURONS_PER_SECOND;
}

async function addDailyUsage(env, { neurons = 0, audioSeconds = 0 }) {
  const day = todayUtc();
  const now = nowSec();
  await env.DB.prepare(
    `INSERT INTO usage_daily (day, neurons, audio_seconds, ai_calls, updated_at)
     VALUES (?, ?, ?, 1, ?)
     ON CONFLICT(day) DO UPDATE SET
       neurons = neurons + excluded.neurons,
       audio_seconds = audio_seconds + excluded.audio_seconds,
       ai_calls = ai_calls + 1,
       updated_at = excluded.updated_at`
  )
    .bind(day, neurons, audioSeconds, now)
    .run();

  const row = await env.DB.prepare("SELECT neurons, audio_seconds, ai_calls FROM usage_daily WHERE day = ?")
    .bind(day)
    .first();
  return {
    day,
    neurons: Number(row?.neurons || 0),
    audioSeconds: Number(row?.audio_seconds || 0),
    aiCalls: Number(row?.ai_calls || 0),
  };
}

export async function recordWhisperUsage(env, ctx, audioSeconds, actualNeurons) {
  const neurons =
    Number.isFinite(actualNeurons) && actualNeurons >= 0
      ? actualNeurons
      : estimateWhisperNeurons(audioSeconds);
  const usage = await addDailyUsage(env, { neurons, audioSeconds });
  ctx?.waitUntil?.(maybeNeuronAlert(env, usage));
  return usage;
}

export async function recordLlmUsage(env, ctx, { model, inputChars, outputChars, neurons: actualNeurons }) {
  const neurons =
    Number.isFinite(actualNeurons) && actualNeurons >= 0
      ? actualNeurons
      : estimateLlmNeurons(model, inputChars, outputChars);
  const usage = await addDailyUsage(env, { neurons });
  ctx?.waitUntil?.(maybeNeuronAlert(env, usage));
  return usage;
}

export async function maybeNeuronAlert(env, usage) {
  const limit = parseFloat(env.NEURON_DAILY_LIMIT || "") || DEFAULT_NEURON_LIMIT;
  const threshold = thresholdOf(env);
  const pct = usage.neurons / limit;
  if (pct >= 1) {
    await sendAlertOnce(env, {
      kind: "neurons",
      period: usage.day,
      level: "100",
      title: "Workers AI daily limit reached",
      detail: `Estimated ${Math.round(usage.neurons)} of ${limit} free daily neurons used (${Math.round(pct * 100)}%). AI features will pause until 00:00 UTC or until a paid/alternative model is configured.`,
    });
  } else if (pct >= threshold) {
    await sendAlertOnce(env, {
      kind: "neurons",
      period: usage.day,
      level: "80",
      title: "Workers AI usage is at 80%",
      detail: `Estimated ${Math.round(usage.neurons)} of ${limit} free daily neurons used (${Math.round(pct * 100)}%). The free allowance resets at 00:00 UTC.`,
    });
  }
}

export async function getUsageSummary(env) {
  const day = todayUtc();
  const usageRow = await env.DB.prepare("SELECT neurons, audio_seconds, ai_calls FROM usage_daily WHERE day = ?")
    .bind(day)
    .first();
  const r2Row = await env.DB.prepare(
    "SELECT COALESCE(SUM(audio_bytes), 0) AS bytes FROM meetings WHERE audio_bytes > 0"
  ).first();
  const d1Row = await env.DB.prepare(
    `SELECT
      COALESCE((SELECT SUM(LENGTH(COALESCE(text, '')) + LENGTH(COALESCE(translation, ''))) FROM segments), 0)
      + COALESCE((SELECT SUM(LENGTH(COALESCE(notes_json, '')) + LENGTH(title) + LENGTH(COALESCE(audio_key, ''))) FROM meetings), 0)
      + COALESCE((SELECT SUM(LENGTH(email) + LENGTH(name) + 160) FROM users), 0)
      AS bytes`
  ).first();

  const neuronLimit = parseFloat(env.NEURON_DAILY_LIMIT || "") || DEFAULT_NEURON_LIMIT;
  const r2Limit = parseFloat(env.R2_LIMIT_BYTES || "") || DEFAULT_R2_LIMIT_BYTES;
  const d1Limit = parseFloat(env.D1_LIMIT_BYTES || "") || DEFAULT_D1_LIMIT_BYTES;

  const neurons = Number(usageRow?.neurons || 0);
  const r2Bytes = Number(r2Row?.bytes || 0);
  const d1Bytes = Number(d1Row?.bytes || 0);

  return {
    day,
    neurons: {
      used: Math.round(neurons * 10) / 10,
      limit: neuronLimit,
      percent: Math.min(999, Math.round((neurons / neuronLimit) * 100)),
      audioSeconds: Math.round(Number(usageRow?.audio_seconds || 0)),
      calls: Number(usageRow?.ai_calls || 0),
    },
    r2: {
      bytes: r2Bytes,
      limitBytes: r2Limit,
      percent: Math.min(999, Math.round((r2Bytes / r2Limit) * 100)),
      limitLabel: "10 GB",
    },
    d1: {
      bytesEstimate: d1Bytes,
      limitBytes: d1Limit,
      percent: Math.min(999, Math.round((d1Bytes / d1Limit) * 100)),
      limitLabel: "500 MB",
    },
    threshold: thresholdOf(env),
  };
}

export async function checkStorageAlerts(env) {
  const summary = await getUsageSummary(env);
  const threshold = summary.threshold;

  for (const [kind, info, label] of [
    ["r2", summary.r2, "R2 audio storage"],
    ["d1", summary.d1, "D1 database storage"],
  ]) {
    const pct = info.percent / 100;
    if (pct >= 1) {
      await sendAlertOnce(env, {
        kind,
        period: summary.day,
        level: "100",
        title: `${label} is full`,
        detail: `Approximately ${Math.round(pct * 100)}% of the free ${info.limitLabel} allowance is used. New recordings or notes may fail until space is freed.`,
      });
    } else if (pct >= threshold) {
      await sendAlertOnce(env, {
        kind,
        period: summary.day,
        level: "80",
        title: `${label} is at 80%`,
        detail: `Approximately ${Math.round(pct * 100)}% of the free ${info.limitLabel} allowance is used. Consider deleting old meetings or upgrading before it fills up.`,
      });
    }
  }
}

export async function runUsageChecks(env) {
  const summary = await getUsageSummary(env);
  const neuronLimit = summary.neurons.limit;
  await maybeNeuronAlert(env, {
    day: summary.day,
    neurons: summary.neurons.used,
    limit: neuronLimit,
  });
  await checkStorageAlerts(env);
  return summary;
}

async function adminRecipient(env) {
  const direct = String(env.ALERT_EMAIL || env.ADMIN_EMAIL || "").trim();
  if (direct) return direct;
  const row = await env.DB.prepare(
    "SELECT email FROM users ORDER BY is_admin DESC, created_at ASC LIMIT 1"
  ).first();
  return row?.email || "";
}

async function sendEmail(env, { to, subject, text }) {
  if (env.RESEND_API_KEY) {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        authorization: `Bearer ${env.RESEND_API_KEY}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        from: env.ALERT_FROM || "Giraffe <onboarding@resend.dev>",
        to: [to],
        subject,
        text,
      }),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      console.error("Resend alert failed", res.status, detail.slice(0, 300));
      return false;
    }
    return true;
  }

  if (env.ALERT_WEBHOOK_URL) {
    const res = await fetch(env.ALERT_WEBHOOK_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ to, subject, text, content: `${subject}\n\n${text}` }),
    });
    if (!res.ok) {
      console.error("Alert webhook failed", res.status);
      return false;
    }
    return true;
  }

  console.warn(`[Giraffe alert] No email provider configured. Would email ${to}: ${subject} — ${text}`);
  return false;
}

async function sendAlertOnce(env, { kind, period, level, title, detail }) {
  const existing = await env.DB.prepare(
    "SELECT id FROM alert_log WHERE kind = ? AND period = ? AND level = ?"
  )
    .bind(kind, period, level)
    .first();
  if (existing) return;

  const to = await adminRecipient(env);
  const subject = `Giraffe alert: ${title}`;
  const text = [
    title,
    "",
    detail,
    "",
    `Time (UTC): ${new Date().toISOString()}`,
    "Giraffe usage monitor",
  ].join("\n");

  let delivered = false;
  if (to) {
    try {
      delivered = await sendEmail(env, { to, subject, text });
    } catch (err) {
      console.error("Alert email error", err?.message || err);
    }
  } else {
    console.warn(`[Giraffe alert] No recipient configured. ${title}: ${detail}`);
  }

  // Record the alert even if delivery failed so we don't retry on every chunk.
  await env.DB.prepare(
    "INSERT OR IGNORE INTO alert_log (kind, period, level, sent_at, delivered) VALUES (?, ?, ?, ?, ?)"
  )
    .bind(kind, period, level, nowSec(), delivered ? 1 : 0)
    .run();
}

export async function handleUsage(request, env) {
  const summary = await getUsageSummary(env);
  return json({ usage: summary });
}
