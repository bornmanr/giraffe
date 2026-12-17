// Shared helpers for the Giraffe Worker.

export const SESSION_COOKIE = "giraffe_session";
export const SESSION_DAYS = 30;
export const RETENTION_DAYS = 7;
export const MAX_AUDIO_BYTES = 60 * 1024 * 1024; // 60 MB per meeting

export function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...extraHeaders,
    },
  });
}

export function fail(message, status = 400, extra = {}) {
  return json({ error: message, ...extra }, status);
}

export async function readJson(request) {
  try {
    const body = await request.json();
    return body && typeof body === "object" ? body : null;
  } catch {
    return null;
  }
}

export function nowSec() {
  return Math.floor(Date.now() / 1000);
}

export function toBase64(bytes) {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function fromBase64(str) {
  const binary = atob(str);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function randomToken(bytes = 32) {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return toBase64(arr).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export async function sha256Hex(text) {
  const data = new TextEncoder().encode(text);
  const hash = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function parseCookies(request) {
  const header = request.headers.get("cookie") || "";
  const out = {};
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(val);
  }
  return out;
}

export function sessionCookie(request, token, maxAge = SESSION_DAYS * 86400) {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${secure}`;
}

export function clearSessionCookie(request) {
  return sessionCookie(request, "", 0);
}

export function todayUtc(offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 86400000);
  return d.toISOString().slice(0, 10);
}

export function sameOrigin(request) {
  const origin = request.headers.get("origin");
  if (!origin) return true; // non-browser clients
  try {
    const originHost = new URL(origin).host;
    const requestHost = new URL(request.url).host;
    const forwardedHost = request.headers.get("x-forwarded-host");
    return originHost === requestHost || (forwardedHost && originHost === forwardedHost);
  } catch {
    return false;
  }
}

export function clampString(value, max = 200) {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, max);
}

export function isValidLang(lang) {
  return lang === "en" || lang === "af";
}

export function parseNotes(raw) {
  if (!raw) return { summary: [], decisions: [], actions: [] };
  try {
    const parsed = JSON.parse(raw);
    return normalizeNotes(parsed);
  } catch {
    return { summary: [], decisions: [], actions: [] };
  }
}

export function normalizeNotes(input) {
  const notes = input && typeof input === "object" ? input : {};
  const asText = (v) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ") : "").slice(0, 400);
  const list = (arr, max) =>
    (Array.isArray(arr) ? arr : []).map(asText).filter(Boolean).slice(0, max);

  const summary = list(notes.summary, 8);
  const decisions = list(notes.decisions, 6);
  const actions = (Array.isArray(notes.actions) ? notes.actions : [])
    .map((a) => {
      if (typeof a === "string") {
        return { owner: "", text: asText(a), due: "" };
      }
      if (!a || typeof a !== "object") return null;
      const text = asText(a.text || a.task || a.action || "");
      if (!text) return null;
      return { owner: asText(a.owner || ""), text, due: asText(a.due || "") };
    })
    .filter(Boolean)
    .slice(0, 8);

  return { summary, decisions, actions };
}
