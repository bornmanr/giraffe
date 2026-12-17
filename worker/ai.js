// Workers AI wrappers: Whisper transcription, EN/AF translation, live notes.
// When MOCK_AI=true (or the AI binding is missing) deterministic mock responses
// are returned so the full app can be developed and tested locally.

import { normalizeNotes, todayUtc, fromBase64 } from "./utils.js";
import { recordWhisperUsage, recordLlmUsage } from "./usage.js";

const LANGUAGE_NAMES = { en: "English", af: "Afrikaans" };

function isMock(env) {
  return String(env.MOCK_AI || "").toLowerCase() === "true" || !env.AI;
}

function wrapAiError(err) {
  const message = String(err?.message || err || "AI request failed");
  const wrapped = new Error(message);
  if (
    err?.status === 429 ||
    /3036|\b429\b|rate.?limit|too many requests|neuron|quota|capacity|credit/i.test(message)
  ) {
    wrapped.code = "AI_LIMIT";
    wrapped.message = "Giraffe has used today's free AI allowance. Please try again after 00:00 UTC.";
  }
  return wrapped;
}

function extractWhisperText(res) {
  if (typeof res === "string") return res;
  if (typeof res?.text === "string") return res.text;
  if (typeof res?.result?.text === "string") return res.result.text;
  if (typeof res?.transcription === "string") return res.transcription;
  return "";
}

function extractTextResponse(res) {
  if (typeof res === "string") return res;
  if (typeof res?.response === "string") return res.response;
  if (typeof res?.result?.response === "string") return res.result.response;
  if (Array.isArray(res?.choices) && res.choices[0]?.message?.content) {
    return res.choices[0].message.content;
  }
  if (typeof res?.result === "string") return res.result;
  return "";
}

// ---------- Mock data for local development ----------

const MOCK_LINES = [
  "Morning everyone, quick sync on the launch. The beta signup page went live last night and we already have twelve hundred signups.",
  "That's brilliant. I'll finish the refreshed onboarding illustration in Figma by Thursday.",
  "The recording pipeline is stable. We can ship live transcription to the beta group on Monday.",
  "Let's make sure the privacy page clearly explains that recordings stay in the EU.",
  "I'll add a short explainer animation to the onboarding email too.",
  "We also need a fallback message when the microphone permission is denied.",
  "Agreed. Let's keep the launch date on the 14th and review progress again Friday.",
  "Sounds good. I'll send the calendar invite for the Friday review.",
];

function mockTranscribe(startMs) {
  const index = Math.floor(Math.max(0, startMs) / 6000) % MOCK_LINES.length;
  return MOCK_LINES[index];
}

function mockTranslate(text, to) {
  return `[${to.toUpperCase()}] ${text}`;
}

function fallbackNotes(segments, translateToEnglish) {
  const lines = segments
    .map((s) => (translateToEnglish ? s.translation || s.text : s.text))
    .filter(Boolean);
  const sentences = lines
    .flatMap((line) => line.split(/(?<=[.!?])\s+/))
    .map((s) => s.trim())
    .filter((s) => s.length > 8);
  const summary = sentences.slice(0, 4);
  const decisions = sentences.filter((s) => /\b(decid|agree|keep the|ship|launch date)\b/i.test(s)).slice(0, 3);
  const actions = [];
  for (const line of lines) {
    const match = line.match(/\b(?:I'll|I will|we need to|we need|let's|please)\s+([^.!?]+)/i);
    if (match) actions.push({ owner: "Team", text: match[0].replace(/^[A-Z']+ll\s+/i, "").trim(), due: "" });
    if (actions.length >= 4) break;
  }
  return normalizeNotes({ summary, decisions, actions });
}

function fallbackTranslation(text, to) {
  // If the model couldn't translate, keep the original rather than losing content.
  return text;
}

// ---------- Transcription ----------

async function transcribeWithGroq(env, ctx, { audioBase64, audioSeconds, language }) {
  const bytes = fromBase64(audioBase64);
  const form = new FormData();
  form.append("file", new File([bytes], "chunk.wav", { type: "audio/wav" }));
  form.append("model", env.GROQ_STT_MODEL || "whisper-large-v3");
  form.append("language", language === "af" ? "af" : "en");
  form.append("response_format", "json");
  form.append("temperature", "0");

  let res;
  try {
    res = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
      method: "POST",
      headers: { authorization: `Bearer ${env.GROQ_API_KEY}` },
      body: form,
    });
  } catch (err) {
    const e = new Error("Transcription provider is unreachable.");
    e.code = "AI_ERROR";
    throw e;
  }

  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    console.error("Groq transcription failed", res.status, detail.slice(0, 300));
    const e = new Error(
      res.status === 429
        ? "Transcription limit reached. Please try again later."
        : res.status === 401
          ? "Transcription provider key was rejected."
          : "Transcription failed for this chunk."
    );
    e.code = res.status === 429 ? "STT_LIMIT" : "AI_ERROR";
    throw e;
  }

  const data = await res.json().catch(() => ({}));
  await recordWhisperUsage(env, ctx, audioSeconds, 0);
  return {
    text: String(data.text || "").trim(),
    model: env.GROQ_STT_MODEL || "whisper-large-v3",
    provider: "groq",
  };
}

export async function transcribeAudio(env, ctx, { audioBase64, audioSeconds, language, startMs = 0 }) {
  if (isMock(env)) {
    return { text: mockTranscribe(startMs), model: "mock", mock: true };
  }

  // Optional higher-accuracy provider (recommended for Afrikaans): Groq Whisper large-v3.
  const provider = String(env.STT_PROVIDER || "").toLowerCase();
  const useGroq = provider === "groq" || (!provider && env.GROQ_API_KEY);
  if (useGroq && env.GROQ_API_KEY) {
    return transcribeWithGroq(env, ctx, { audioBase64, audioSeconds, language });
  }

  const model = env.WHISPER_MODEL || "@cf/openai/whisper-large-v3-turbo";
  let res;
  try {
    res = await env.AI.run(model, {
      audio: audioBase64,
      task: "transcribe",
      language: language === "af" ? "af" : "en",
    });
  } catch (err) {
    throw wrapAiError(err);
  }

  await recordWhisperUsage(env, ctx, audioSeconds, res?.usage?.neurons);
  return { text: extractWhisperText(res).trim(), model };
}

async function runText(env, messages, { maxTokens = 600, temperature = 0.2 } = {}) {
  const model = env.TEXT_MODEL || "@cf/meta/llama-4-scout-17b-16e-instruct";
  let res;
  try {
    res = await env.AI.run(model, { messages, max_tokens: maxTokens, temperature });
  } catch (err) {
    throw wrapAiError(err);
  }
  return { text: extractTextResponse(res).trim(), model, neurons: res?.usage?.neurons };
}

// ---------- Translation ----------

export async function translateText(env, ctx, { text, from, to }) {
  const clean = String(text || "").trim();
  if (!clean || !from || !to || from === to) return "";

  if (isMock(env)) return mockTranslate(clean, to);

  const sourceName = LANGUAGE_NAMES[from] || from;
  const targetName = LANGUAGE_NAMES[to] || to;
  const system =
    `You are a precise meeting translator. Translate the user's text from ${sourceName} to ${targetName}. ` +
    "Keep the meaning, names and tone. Return ONLY the translation with no quotes, preamble or notes. " +
    "If the text is already in the target language, return it unchanged.";
  const messages = [
    { role: "system", content: system },
    { role: "user", content: clean },
  ];

  const { text: output, model, neurons } = await runText(env, messages, {
    maxTokens: Math.min(800, Math.max(200, Math.ceil(clean.length / 2) + 80)),
    temperature: 0.1,
  });

  await recordLlmUsage(env, ctx, {
    model,
    inputChars: system.length + clean.length,
    outputChars: output.length,
    neurons,
  });

  const translation = output
    .replace(/^```[a-z]*\s*/i, "")
    .replace(/```$/i, "")
    .trim()
    .replace(/^["'“”]+|["'“”]+$/g, "")
    .trim();

  return translation || fallbackTranslation(clean, to);
}

// ---------- Live notes ----------

function parseJsonLoose(text) {
  const cleaned = String(text || "")
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```$/i, "")
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start !== -1 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

function transcriptForNotes(meeting, segments) {
  const toEnglish = meeting.source_lang !== "en";
  const lines = segments.map((s) => {
    const speaker = s.speaker === "me" ? "Me" : s.speaker === "them" ? "Them" : "Speaker";
    const time = Math.floor((s.start_ms || 0) / 1000);
    const mm = String(Math.floor(time / 60)).padStart(2, "0");
    const ss = String(time % 60).padStart(2, "0");
    const content = toEnglish ? s.translation || s.text : s.text;
    return `[${mm}:${ss}] ${speaker}: ${content}`;
  });
  let transcript = lines.join("\n");
  const MAX_CHARS = 12000;
  if (transcript.length > MAX_CHARS) {
    transcript = "…(earlier transcript omitted)…\n" + transcript.slice(-MAX_CHARS);
  }
  return transcript;
}

export async function rewriteNotes(env, ctx, { meeting, segments, previousNotes }) {
  const prev = normalizeNotes(previousNotes);

  if (isMock(env)) {
    return {
      notes: fallbackNotes(segments, meeting.source_lang !== "en"),
      mock: true,
    };
  }

  const transcript = transcriptForNotes(meeting, segments);
  if (!transcript.trim()) return { notes: prev };

  const system =
    "You are Giraffe, a precise meeting assistant. Rewrite the meeting notes from the transcript. " +
    "Always respond with ONLY valid JSON (no markdown fences, no commentary) in this exact shape: " +
    '{"summary":["..."],"decisions":["..."],"actions":[{"owner":"...","text":"...","due":"..."}]}. ' +
    "Rules: write all notes in English; summary has 3 to 8 concise bullets covering the meeting so far; " +
    "decisions lists only clear decisions actually made; actions lists tasks someone committed to or was assigned, " +
    "with owner as the person's name when stated (otherwise a short label such as Team), due only when mentioned (otherwise empty string); " +
    "never invent facts, owners or dates; merge duplicates; keep valid points from previous notes and update them with the new transcript; " +
    "if a section has nothing yet, use an empty array.";

  const previousJson = prev.summary.length || prev.decisions.length || prev.actions.length
    ? JSON.stringify(prev)
    : "{}";
  const user = `Today is ${todayUtc()}.\n\nPrevious notes JSON:\n${previousJson}\n\nTranscript:\n${transcript}`;
  const messages = [
    { role: "system", content: system },
    { role: "user", content: user },
  ];

  const { text: raw, model, neurons } = await runText(env, messages, { maxTokens: 900, temperature: 0.2 });

  await recordLlmUsage(env, ctx, {
    model,
    inputChars: system.length + user.length,
    outputChars: raw.length,
    neurons,
  });

  const parsed = parseJsonLoose(raw);
  if (!parsed) {
    const fallback = fallbackNotes(segments, meeting.source_lang !== "en");
    const hasPrev = prev.summary.length || prev.decisions.length || prev.actions.length;
    return { notes: hasPrev ? prev : fallback };
  }

  return { notes: normalizeNotes(parsed) };
}
