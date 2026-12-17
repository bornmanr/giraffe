// Giraffe Worker — API, auth, recording pipeline, sharing, retention and alerts.

import {
  json, fail, readJson, nowSec, randomToken, isValidLang, clampString,
  parseNotes, normalizeNotes, fromBase64, RETENTION_DAYS, MAX_AUDIO_BYTES,
  todayUtc, sameOrigin,
} from "./utils.js";
import { handleAuth, handleAdminInvites, getAuth } from "./auth.js";
import { transcribeAudio, translateText, rewriteNotes } from "./ai.js";
import { handleUsage, checkStorageAlerts, runUsageChecks, maybeNeuronAlert } from "./usage.js";

const AUDIO_TYPES = {
  "audio/webm": "webm",
  "audio/ogg": "ogg",
  "audio/mp4": "m4a",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
};

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;

    try {
      if (path.startsWith("/api/")) return await handleApi(request, env, ctx, url);
      if (path.startsWith("/s/")) return await serveSharePage(request, env, url);
      return await env.ASSETS.fetch(request);
    } catch (err) {
      console.error("Unhandled error", err?.stack || err);
      return fail("Something went wrong. Please try again.", 500);
    }
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(runMaintenance(env));
  },
};

// ---------------- Static share page ----------------

async function serveSharePage(request, env, url) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return fail("Method not allowed.", 405);
  }
  if (!/^\/s\/[A-Za-z0-9_-]+\/?$/.test(url.pathname)) {
    return new Response("Not found", { status: 404 });
  }
  const assetUrl = new URL("/share.html", url.origin);
  return env.ASSETS.fetch(new Request(assetUrl.toString(), { headers: request.headers }));
}

// ---------------- API router ----------------

async function handleApi(request, env, ctx, url) {
  const path = url.pathname;
  const method = request.method;

  if (method !== "GET" && method !== "HEAD" && !sameOrigin(request)) {
    return fail("Cross-origin request blocked.", 403);
  }

  // Public auth routes
  const authResponse = await handleAuth(request, env, path, method);
  if (authResponse) return authResponse;

  // Public share JSON
  const shareMatch = path.match(/^\/api\/share\/([A-Za-z0-9_-]+)$/);
  if (shareMatch && method === "GET") {
    return handlePublicShare(env, shareMatch[1]);
  }

  // Everything below requires a session
  const user = await getAuth(request, env);
  if (!user) return fail("Please sign in to continue.", 401, { code: "UNAUTHENTICATED" });

  if (path === "/api/usage" && method === "GET") {
    return handleUsage(request, env);
  }

  if (path === "/api/admin/invites" || path.startsWith("/api/admin/invites/")) {
    if (!user.isAdmin) return fail("Admin access required.", 403);
    const res = await handleAdminInvites(request, env, path, method, user);
    if (res) return res;
  }

  if (path === "/api/meetings" && method === "GET") {
    return listMeetings(env, user);
  }
  if (path === "/api/meetings" && method === "POST") {
    return createMeeting(request, env, user);
  }

  const meetingAudioMatch = path.match(/^\/api\/meetings\/([A-Za-z0-9_-]+)\/audio$/);
  if (meetingAudioMatch) {
    if (method === "POST") return uploadAudio(request, env, ctx, user, meetingAudioMatch[1]);
    if (method === "GET") return streamAudio(request, env, user, meetingAudioMatch[1]);
  }

  const meetingChunkMatch = path.match(/^\/api\/meetings\/([A-Za-z0-9_-]+)\/chunk$/);
  if (meetingChunkMatch && method === "POST") {
    return processChunk(request, env, ctx, user, meetingChunkMatch[1]);
  }

  const meetingFinishMatch = path.match(/^\/api\/meetings\/([A-Za-z0-9_-]+)\/finish$/);
  if (meetingFinishMatch && method === "POST") {
    return finishMeeting(request, env, ctx, user, meetingFinishMatch[1]);
  }

  const meetingShareMatch = path.match(/^\/api\/meetings\/([A-Za-z0-9_-]+)\/share$/);
  if (meetingShareMatch) {
    if (method === "POST") return createShare(env, user, meetingShareMatch[1]);
    if (method === "DELETE") return revokeShare(env, user, meetingShareMatch[1]);
  }

  const meetingMatch = path.match(/^\/api\/meetings\/([A-Za-z0-9_-]+)$/);
  if (meetingMatch) {
    if (method === "GET") return getMeeting(env, user, meetingMatch[1]);
    if (method === "DELETE") return deleteMeeting(env, user, meetingMatch[1]);
  }

  return fail("Not found.", 404);
}

// ---------------- Meetings ----------------

function clientMeeting(row, shareToken = null) {
  return {
    id: row.id,
    title: row.title,
    status: row.status,
    sourceLang: row.source_lang,
    targetLang: row.target_lang,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    durationMs: row.duration_ms,
    expiresAt: row.expires_at,
    hasAudio: !!row.audio_key,
    audioUrl: row.audio_key ? `/api/meetings/${row.id}/audio` : null,
    audioBytes: row.audio_bytes || 0,
    notesUpdatedAt: row.notes_updated_at || null,
    share: shareToken ? { token: shareToken, url: `/s/${shareToken}` } : null,
  };
}

async function getOwnedMeeting(env, userId, meetingId) {
  return env.DB.prepare("SELECT * FROM meetings WHERE id = ? AND user_id = ?")
    .bind(meetingId, userId)
    .first();
}

function isExpired(meeting) {
  return meeting?.expires_at && meeting.expires_at <= nowSec();
}

async function segmentsFor(env, meetingId) {
  const { results } = await env.DB.prepare(
    `SELECT id, speaker, start_ms, end_ms, text, translation, created_at
       FROM segments WHERE meeting_id = ? ORDER BY start_ms ASC, id ASC`
  )
    .bind(meetingId)
    .all();
  return (results || []).map((s) => ({
    id: s.id,
    speaker: s.speaker,
    startMs: s.start_ms,
    endMs: s.end_ms,
    text: s.text,
    translation: s.translation || "",
    createdAt: s.created_at,
  }));
}

async function listMeetings(env, user) {
  const { results } = await env.DB.prepare(
    `SELECT m.id, m.title, m.status, m.source_lang, m.target_lang, m.started_at, m.ended_at,
            m.duration_ms, m.expires_at, m.audio_bytes, m.notes_updated_at,
            CASE WHEN m.audio_key IS NOT NULL THEN 1 ELSE 0 END AS has_audio,
            (SELECT COUNT(*) FROM segments s WHERE s.meeting_id = m.id) AS segment_count,
            (SELECT token FROM share_links l WHERE l.meeting_id = m.id AND l.revoked = 0 LIMIT 1) AS share_token
       FROM meetings m
      WHERE m.user_id = ?
      ORDER BY m.started_at DESC
      LIMIT 50`
  )
    .bind(user.id)
    .all();

  const meetings = (results || []).map((r) => ({
    ...clientMeeting({ ...r, audio_key: r.has_audio ? "yes" : null }, r.share_token || null),
    segmentCount: r.segment_count || 0,
  }));

  return json({ meetings });
}

async function createMeeting(request, env, user) {
  const body = (await readJson(request)) || {};
  const sourceLang = isValidLang(body.sourceLang) ? body.sourceLang : "en";
  // Target language may equal the source language: that means transcribe only, no translation.
  const targetLang = isValidLang(body.targetLang) ? body.targetLang : sourceLang === "en" ? "af" : "en";
  const title = clampString(body.title, 120) || "Untitled meeting";
  const now = nowSec();
  const id = "mtg_" + randomToken(10);

  await env.DB.prepare(
    `INSERT INTO meetings (id, user_id, title, status, source_lang, target_lang, started_at, created_at)
     VALUES (?, ?, ?, 'recording', ?, ?, ?, ?)`
  )
    .bind(id, user.id, title, sourceLang, targetLang, now, now)
    .run();

  const row = await getOwnedMeeting(env, user.id, id);
  return json({ meeting: clientMeeting(row), notes: { summary: [], decisions: [], actions: [] }, segments: [] }, 201);
}

async function getMeeting(env, user, meetingId) {
  const row = await getOwnedMeeting(env, user.id, meetingId);
  if (!row) return fail("Meeting not found.", 404);
  if (isExpired(row)) return fail("This meeting has expired and was deleted.", 410, { code: "EXPIRED" });

  const segments = await segmentsFor(env, meetingId);
  const share = await env.DB.prepare(
    "SELECT token FROM share_links WHERE meeting_id = ? AND revoked = 0 LIMIT 1"
  )
    .bind(meetingId)
    .first();

  return json({
    meeting: clientMeeting(row, share?.token || null),
    notes: parseNotes(row.notes_json),
    segments,
  });
}

async function deleteMeeting(env, user, meetingId) {
  const row = await getOwnedMeeting(env, user.id, meetingId);
  if (!row) return fail("Meeting not found.", 404);

  if (row.audio_key) {
    try {
      await env.BUCKET.delete(row.audio_key);
    } catch (err) {
      console.error("Failed to delete audio object", err?.message || err);
    }
  }
  await env.DB.prepare("DELETE FROM segments WHERE meeting_id = ?").bind(meetingId).run();
  await env.DB.prepare("DELETE FROM share_links WHERE meeting_id = ?").bind(meetingId).run();
  await env.DB.prepare("DELETE FROM meetings WHERE id = ? AND user_id = ?").bind(meetingId, user.id).run();

  return json({ ok: true });
}

// ---------------- Recording pipeline ----------------

function wavDurationSeconds(base64Audio) {
  try {
    const bytes = fromBase64(base64Audio);
    let dataBytes = bytes.length;
    if (bytes.length > 44 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46) {
      dataBytes = bytes.length - 44;
    }
    // 16 kHz, 16-bit mono PCM = 32000 bytes/second.
    return Math.max(0.2, Math.min(30, dataBytes / 32000));
  } catch {
    return 6;
  }
}

async function flagAiLimit(env, ctx) {
  const limit = parseFloat(env.NEURON_DAILY_LIMIT || "") || 10000;
  const p = maybeNeuronAlert(env, { day: todayUtc(), neurons: limit });
  if (ctx?.waitUntil) ctx.waitUntil(p);
  else await p;
}

async function processChunk(request, env, ctx, user, meetingId) {
  const meeting = await getOwnedMeeting(env, user.id, meetingId);
  if (!meeting) return fail("Meeting not found.", 404);
  if (meeting.status !== "recording") return fail("This meeting has already ended.", 409, { code: "MEETING_ENDED" });

  const body = await readJson(request);
  if (!body || typeof body.audio !== "string" || body.audio.length < 100) {
    return fail("Audio chunk is missing.", 400);
  }
  if (body.audio.length > 6 * 1024 * 1024) return fail("Audio chunk is too large.", 413);

  const speaker = ["me", "them", "speaker"].includes(body.speaker) ? body.speaker : "speaker";
  const startMs = Math.max(0, Math.floor(Number(body.startMs) || 0));
  const endMs = Math.max(startMs, Math.floor(Number(body.endMs) || startMs));
  const audioSeconds = wavDurationSeconds(body.audio);

  let transcription;
  try {
    transcription = await transcribeAudio(env, ctx, {
      audioBase64: body.audio,
      audioSeconds,
      language: meeting.source_lang,
      startMs,
    });
  } catch (err) {
    if (err?.code === "STT_LIMIT") {
      return fail(err.message, 429, { code: "AI_LIMIT" });
    }
    if (err?.code === "AI_LIMIT") {
      await flagAiLimit(env, ctx);
      return fail(err.message, 429, { code: "AI_LIMIT" });
    }
    console.error("Transcription failed", err?.message || err);
    return fail("Transcription failed for this chunk.", 502, { code: "AI_ERROR" });
  }

  const text = clampString(transcription.text || "", 5000);
  if (!text) {
    return json({ segment: null, notes: null, notesUpdated: false, skipped: true });
  }

  let translation = "";
  let warning = "";
  if (meeting.target_lang !== meeting.source_lang) {
    try {
      translation = clampString(
        await translateText(env, ctx, { text, from: meeting.source_lang, to: meeting.target_lang }),
        5000
      );
    } catch (err) {
      if (err?.code === "AI_LIMIT") {
        await flagAiLimit(env, ctx);
        warning = "Translation paused: daily AI allowance reached.";
      } else {
        console.error("Translation failed", err?.message || err);
        warning = "Translation failed for this line.";
      }
    }
  }

  const now = nowSec();
  const insert = await env.DB.prepare(
    `INSERT INTO segments (meeting_id, speaker, start_ms, end_ms, text, translation, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(meetingId, speaker, startMs, endMs, text, translation, now)
    .run();

  const segId = insert?.meta?.last_row_id;
  const segment = {
    id: segId,
    speaker,
    startMs,
    endMs,
    text,
    translation,
    createdAt: now,
  };

  // Notes rewrite on the first segment and then every NOTES_EVERY_CHUNKS segments (~30s).
  let notes = null;
  let notesUpdated = false;
  const countRow = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM segments WHERE meeting_id = ?"
  )
    .bind(meetingId)
    .first();
  const segmentCount = countRow?.n || 1;
  const every = Math.max(1, parseInt(env.NOTES_EVERY_CHUNKS || "5", 10) || 5);
  const shouldRewriteNotes = segmentCount === 1 || segmentCount % every === 0;

  if (shouldRewriteNotes) {
    try {
      const segments = await segmentsFor(env, meetingId);
      const previousNotes = parseNotes(meeting.notes_json);
      const result = await rewriteNotes(env, ctx, { meeting, segments, previousNotes });
      notes = normalizeNotes(result.notes);
      await env.DB.prepare(
        "UPDATE meetings SET notes_json = ?, notes_updated_at = ? WHERE id = ?"
      )
        .bind(JSON.stringify(notes), nowSec(), meetingId)
        .run();
      notesUpdated = true;
    } catch (err) {
      if (err?.code === "AI_LIMIT") {
        await flagAiLimit(env, ctx);
        warning = "Notes paused: daily AI allowance reached.";
      } else {
        console.error("Notes rewrite failed", err?.message || err);
        warning = "Live notes could not be updated for this line.";
      }
    }
  }

  return json({ segment, notes: notesUpdated ? notes : null, notesUpdated, warning });
}

async function uploadAudio(request, env, ctx, user, meetingId) {
  const meeting = await getOwnedMeeting(env, user.id, meetingId);
  if (!meeting) return fail("Meeting not found.", 404);
  if (isExpired(meeting)) return fail("This meeting has expired.", 410);

  const mime = (request.headers.get("content-type") || "audio/webm").split(";")[0].trim();
  const safeMime = AUDIO_TYPES[mime] ? mime : null;
  if (!safeMime) return fail("Unsupported audio type.", 415);
  const ext = AUDIO_TYPES[safeMime];

  const declaredLength = Number(request.headers.get("content-length") || 0);
  if (declaredLength > MAX_AUDIO_BYTES) return fail("Recording is too large to save (max 60 MB).", 413);

  const buffer = await request.arrayBuffer();
  if (buffer.byteLength === 0) return fail("Empty audio file.", 400);
  if (buffer.byteLength > MAX_AUDIO_BYTES) return fail("Recording is too large to save (max 60 MB).", 413);

  const key = `audio/${user.id}/${meetingId}.${ext}`;
  if (meeting.audio_key && meeting.audio_key !== key) {
    try {
      await env.BUCKET.delete(meeting.audio_key);
    } catch (err) {
      console.error("Old audio cleanup failed", err?.message || err);
    }
  }

  await env.BUCKET.put(key, buffer, { httpMetadata: { contentType: safeMime } });
  await env.DB.prepare(
    "UPDATE meetings SET audio_key = ?, audio_mime = ?, audio_bytes = ? WHERE id = ? AND user_id = ?"
  )
    .bind(key, safeMime, buffer.byteLength, meetingId, user.id)
    .run();

  const storageCheck = checkStorageAlerts(env);
  if (ctx?.waitUntil) ctx.waitUntil(storageCheck);
  else await storageCheck;

  return json({ ok: true, audioBytes: buffer.byteLength });
}

async function streamAudio(request, env, user, meetingId) {
  const meeting = await getOwnedMeeting(env, user.id, meetingId);
  if (!meeting) return fail("Meeting not found.", 404);
  if (!meeting.audio_key) return fail("No audio saved for this meeting.", 404);

  const head = await env.BUCKET.head(meeting.audio_key);
  if (!head) return fail("Audio file is no longer available.", 404);
  const total = head.size;
  const contentType = meeting.audio_mime || head.httpMetadata?.contentType || "audio/webm";
  const rangeHeader = request.headers.get("range");

  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
    if (!match) {
      return new Response(null, { status: 416, headers: { "content-range": `bytes */${total}` } });
    }
    let start = match[1] === "" ? null : parseInt(match[1], 10);
    let end = match[2] === "" ? null : parseInt(match[2], 10);
    if (start === null && end === null) {
      return new Response(null, { status: 416, headers: { "content-range": `bytes */${total}` } });
    }
    if (start === null) {
      // Suffix range: last N bytes.
      const suffix = Math.max(0, end ?? 0);
      start = Math.max(0, total - suffix);
      end = total - 1;
    } else {
      if (end === null || end >= total) end = total - 1;
    }
    if (start > end || start >= total) {
      return new Response(null, { status: 416, headers: { "content-range": `bytes */${total}` } });
    }
    const length = end - start + 1;
    const obj = await env.BUCKET.get(meeting.audio_key, { range: { offset: start, length } });
    if (!obj) return fail("Audio file is no longer available.", 404);
    return new Response(obj.body, {
      status: 206,
      headers: {
        "content-type": contentType,
        "content-length": String(length),
        "content-range": `bytes ${start}-${end}/${total}`,
        "accept-ranges": "bytes",
        "cache-control": "private, max-age=600",
      },
    });
  }

  const obj = await env.BUCKET.get(meeting.audio_key);
  if (!obj) return fail("Audio file is no longer available.", 404);
  return new Response(obj.body, {
    status: 200,
    headers: {
      "content-type": contentType,
      "content-length": String(total),
      "accept-ranges": "bytes",
      "cache-control": "private, max-age=600",
    },
  });
}

async function finishMeeting(request, env, ctx, user, meetingId) {
  const meeting = await getOwnedMeeting(env, user.id, meetingId);
  if (!meeting) return fail("Meeting not found.", 404);

  if (meeting.status === "completed") {
    const segments = await segmentsFor(env, meetingId);
    const share = await env.DB.prepare(
      "SELECT token FROM share_links WHERE meeting_id = ? AND revoked = 0 LIMIT 1"
    )
      .bind(meetingId)
      .first();
    return json({
      meeting: clientMeeting(meeting, share?.token || null),
      notes: parseNotes(meeting.notes_json),
      segments,
    });
  }

  const body = (await readJson(request)) || {};
  const now = nowSec();
  const fallbackDuration = Math.max(0, (now - meeting.started_at) * 1000);
  const durationMs = Math.max(0, Math.min(24 * 3600 * 1000, Math.floor(Number(body.durationMs) || fallbackDuration)));
  const expiresAt = now + RETENTION_DAYS * 86400;

  await env.DB.prepare(
    `UPDATE meetings SET status = 'completed', ended_at = ?, duration_ms = ?, expires_at = ?
      WHERE id = ? AND user_id = ?`
  )
    .bind(now, durationMs, expiresAt, meetingId, user.id)
    .run();

  const updated = await getOwnedMeeting(env, user.id, meetingId);
  const segments = await segmentsFor(env, meetingId);
  let notes = parseNotes(meeting.notes_json);
  let warning = "";

  if (segments.length > 0) {
    try {
      const result = await rewriteNotes(env, ctx, {
        meeting: updated,
        segments,
        previousNotes: notes,
      });
      notes = normalizeNotes(result.notes);
      await env.DB.prepare(
        "UPDATE meetings SET notes_json = ?, notes_updated_at = ? WHERE id = ?"
      )
        .bind(JSON.stringify(notes), nowSec(), meetingId)
        .run();
      updated.notes_json = JSON.stringify(notes);
    } catch (err) {
      if (err?.code === "AI_LIMIT") {
        await flagAiLimit(env, ctx);
        warning = "Final notes polish skipped: daily AI allowance reached. Your live notes were kept.";
      } else {
        console.error("Final notes failed", err?.message || err);
        warning = "Final notes polish failed. Your live notes were kept.";
      }
    }
  }

  return json({
    meeting: clientMeeting(updated),
    notes,
    segments,
    warning: warning || undefined,
  });
}

// ---------------- Sharing ----------------

async function createShare(env, user, meetingId) {
  const meeting = await getOwnedMeeting(env, user.id, meetingId);
  if (!meeting) return fail("Meeting not found.", 404);
  if (meeting.status !== "completed") return fail("Finish the meeting before sharing it.", 409);
  if (isExpired(meeting)) return fail("This meeting has expired.", 410);

  const existing = await env.DB.prepare(
    "SELECT token FROM share_links WHERE meeting_id = ? AND revoked = 0 LIMIT 1"
  )
    .bind(meetingId)
    .first();
  if (existing) return json({ share: { token: existing.token, url: `/s/${existing.token}` } });

  const token = randomToken(18);
  await env.DB.prepare(
    "INSERT INTO share_links (token, meeting_id, created_by, created_at) VALUES (?, ?, ?, ?)"
  )
    .bind(token, meetingId, user.id, nowSec())
    .run();
  return json({ share: { token, url: `/s/${token}` } }, 201);
}

async function revokeShare(env, user, meetingId) {
  const meeting = await getOwnedMeeting(env, user.id, meetingId);
  if (!meeting) return fail("Meeting not found.", 404);
  await env.DB.prepare(
    "UPDATE share_links SET revoked = 1 WHERE meeting_id = ? AND revoked = 0"
  )
    .bind(meetingId)
    .run();
  return json({ ok: true });
}

async function handlePublicShare(env, token) {
  const row = await env.DB.prepare(
    `SELECT m.*, u.name AS owner_name
       FROM share_links l
       JOIN meetings m ON m.id = l.meeting_id
       LEFT JOIN users u ON u.id = m.user_id
      WHERE l.token = ? AND l.revoked = 0`
  )
    .bind(token)
    .first();

  if (!row) return fail("This shared link is invalid or was revoked.", 404, { code: "SHARE_NOT_FOUND" });
  if (isExpired(row)) return fail("This shared meeting has expired and was deleted.", 410, { code: "EXPIRED" });
  if (row.status !== "completed") return fail("This meeting is still in progress.", 409);

  const segments = await segmentsFor(env, row.id);
  return json({
    meeting: {
      title: row.title,
      startedAt: row.started_at,
      endedAt: row.ended_at,
      durationMs: row.duration_ms,
      sourceLang: row.source_lang,
      targetLang: row.target_lang,
      expiresAt: row.expires_at,
      ownerName: row.owner_name || "",
      hasAudio: false,
    },
    notes: parseNotes(row.notes_json),
    segments,
  });
}

// ---------------- Scheduled maintenance ----------------

async function runMaintenance(env) {
  const now = nowSec();
  const cutoff = now - 86400; // abandoned recordings older than 24h

  const { results } = await env.DB.prepare(
    `SELECT id, audio_key FROM meetings
      WHERE (status = 'completed' AND expires_at IS NOT NULL AND expires_at <= ?)
         OR (status = 'recording' AND started_at <= ?)`
  )
    .bind(now, cutoff)
    .all();

  for (const meeting of results || []) {
    if (meeting.audio_key) {
      try {
        await env.BUCKET.delete(meeting.audio_key);
      } catch (err) {
        console.error("R2 delete failed during cleanup", err?.message || err);
      }
    }
    await env.DB.prepare("DELETE FROM segments WHERE meeting_id = ?").bind(meeting.id).run();
    await env.DB.prepare("DELETE FROM share_links WHERE meeting_id = ?").bind(meeting.id).run();
    await env.DB.prepare("DELETE FROM meetings WHERE id = ?").bind(meeting.id).run();
  }

  await env.DB.prepare("DELETE FROM sessions WHERE expires_at <= ?").bind(now).run();
  await env.DB.prepare("DELETE FROM usage_daily WHERE day < ?").bind(todayUtc(-60)).run();
  await env.DB.prepare("DELETE FROM alert_log WHERE sent_at < ?").bind(now - 90 * 86400).run();

  await runUsageChecks(env);
}
