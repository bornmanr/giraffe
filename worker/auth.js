// Password hashing, sessions, signup/login and invite codes.

import {
  json, fail, readJson, randomToken, sha256Hex, parseCookies,
  sessionCookie, clearSessionCookie, nowSec, SESSION_COOKIE, SESSION_DAYS, clampString,
} from "./utils.js";

const PBKDF2_ITERATIONS = 100000;

function bytesToB64(bytes) {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

function b64ToBytes(str) {
  const binary = atob(str);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

async function derivePassword(password, salt) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: PBKDF2_ITERATIONS },
    key,
    256
  );
  return bytesToB64(new Uint8Array(bits));
}

function constantTimeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function publicUser(row) {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    isAdmin: !!row.is_admin,
  };
}

export function isValidEmail(email) {
  return typeof email === "string" && email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export async function createSession(env, userId) {
  const token = randomToken(32);
  const tokenHash = await sha256Hex(token);
  const now = nowSec();
  await env.DB.prepare(
    "INSERT INTO sessions (id, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)"
  )
    .bind(tokenHash, userId, now, now + SESSION_DAYS * 86400)
    .run();
  return token;
}

export async function destroySession(request, env) {
  const token = parseCookies(request)[SESSION_COOKIE];
  if (!token) return;
  const tokenHash = await sha256Hex(token);
  await env.DB.prepare("DELETE FROM sessions WHERE id = ?").bind(tokenHash).run();
}

export async function getAuth(request, env) {
  const token = parseCookies(request)[SESSION_COOKIE];
  if (!token) return null;
  const tokenHash = await sha256Hex(token);
  const row = await env.DB.prepare(
    `SELECT u.id, u.email, u.name, u.is_admin, s.expires_at
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.id = ? AND s.expires_at > ?`
  )
    .bind(tokenHash, nowSec())
    .first();
  if (!row) return null;
  return publicUser(row);
}

async function resolveInvite(env, code) {
  const envCodes = String(env.INVITE_CODES || "")
    .split(",")
    .map((c) => c.trim())
    .filter(Boolean);

  let anyConfigured = envCodes.length > 0;

  const dbCount = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM invite_codes WHERE revoked = 0"
  ).first();
  if ((dbCount?.n || 0) > 0) anyConfigured = true;

  if (code && envCodes.includes(code)) {
    return { valid: true, row: null, anyConfigured };
  }

  if (code) {
    const row = await env.DB.prepare(
      "SELECT code FROM invite_codes WHERE code = ? AND used_by IS NULL AND revoked = 0"
    )
      .bind(code)
      .first();
    if (row) return { valid: true, row, anyConfigured };
  }

  return { valid: false, row: null, anyConfigured };
}

async function handleSignup(request, env) {
  const body = await readJson(request);
  if (!body) return fail("Invalid request body.");

  const name = clampString(body.name, 80);
  const email = clampString(body.email, 254).toLowerCase();
  const password = typeof body.password === "string" ? body.password : "";
  const inviteCode = clampString(body.inviteCode, 80);
  const consent = body.consent === true;

  if (!name) return fail("Please enter your name.");
  if (!isValidEmail(email)) return fail("Please enter a valid email address.");
  if (password.length < 8) return fail("Password must be at least 8 characters.");
  if (password.length > 200) return fail("Password is too long.");
  if (!consent) return fail("Please confirm the recording consent reminder.");

  const existing = await env.DB.prepare("SELECT id FROM users WHERE email = ?").bind(email).first();
  if (existing) return fail("An account with that email already exists.", 409);

  const userCount = (await env.DB.prepare("SELECT COUNT(*) AS n FROM users").first())?.n || 0;
  const invite = await resolveInvite(env, inviteCode);

  if (!invite.valid) {
    // Allow the very first account to bootstrap when no invite codes are configured at all.
    if (!(userCount === 0 && !invite.anyConfigured)) {
      return fail(
        inviteCode
          ? "That invite code isn't valid or has already been used."
          : "An invite code is required to create an account.",
        403,
        { code: "INVITE_REQUIRED" }
      );
    }
  }

  const adminEmail = String(env.ADMIN_EMAIL || "").trim().toLowerCase();
  const isAdmin = (adminEmail && email === adminEmail) || userCount === 0;

  const userId = "usr_" + randomToken(12);
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const passwordHash = await derivePassword(password, salt);
  const now = nowSec();

  try {
    await env.DB.prepare(
      `INSERT INTO users (id, email, name, password_hash, password_salt, is_admin, consent_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(userId, email, name, passwordHash, bytesToB64(salt), isAdmin ? 1 : 0, now, now)
      .run();
  } catch (err) {
    if (String(err?.message || err).toLowerCase().includes("unique")) {
      return fail("An account with that email already exists.", 409);
    }
    throw err;
  }

  if (invite.row) {
    await env.DB.prepare(
      "UPDATE invite_codes SET used_by = ?, used_at = ? WHERE code = ?"
    )
      .bind(userId, now, invite.row.code)
      .run();
  }

  const token = await createSession(env, userId);
  return json(
    { user: { id: userId, email, name, isAdmin } },
    201,
    { "set-cookie": sessionCookie(request, token) }
  );
}

async function handleLogin(request, env) {
  const body = await readJson(request);
  if (!body) return fail("Invalid request body.");
  const email = clampString(body.email, 254).toLowerCase();
  const password = typeof body.password === "string" ? body.password : "";
  if (!email || !password) return fail("Enter your email and password.");

  const row = await env.DB.prepare("SELECT * FROM users WHERE email = ?").bind(email).first();
  if (!row) return fail("Email or password is incorrect.", 401);

  const derived = await derivePassword(password, b64ToBytes(row.password_salt));
  if (!constantTimeEqual(derived, row.password_hash)) {
    return fail("Email or password is incorrect.", 401);
  }

  const token = await createSession(env, row.id);
  return json(
    { user: publicUser(row) },
    200,
    { "set-cookie": sessionCookie(request, token) }
  );
}

export async function handleAuth(request, env, path, method) {
  if (path === "/api/auth/signup" && method === "POST") return handleSignup(request, env);
  if (path === "/api/auth/login" && method === "POST") return handleLogin(request, env);

  if (path === "/api/auth/logout" && method === "POST") {
    await destroySession(request, env);
    return json({ ok: true }, 200, { "set-cookie": clearSessionCookie(request) });
  }

  if (path === "/api/auth/me" && method === "GET") {
    const user = await getAuth(request, env);
    return json({ user });
  }

  return null;
}

// ---------- Admin invites ----------

export async function handleAdminInvites(request, env, path, method, user) {
  if (path === "/api/admin/invites" && method === "GET") {
    const { results } = await env.DB.prepare(
      `SELECT i.code, i.created_at, i.used_at, i.revoked, u.name AS used_by_name, u.email AS used_by_email
         FROM invite_codes i LEFT JOIN users u ON u.id = i.used_by
        ORDER BY i.created_at DESC LIMIT 100`
    ).all();
    return json({ invites: results || [] });
  }

  if (path === "/api/admin/invites" && method === "POST") {
    const code = "giraffe-" + randomToken(6).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8);
    const now = nowSec();
    await env.DB.prepare(
      "INSERT INTO invite_codes (code, created_by, created_at) VALUES (?, ?, ?)"
    )
      .bind(code, user.id, now)
      .run();
    return json({ invite: { code, created_at: now, revoked: 0 } }, 201);
  }

  const revokeMatch = path.match(/^\/api\/admin\/invites\/([A-Za-z0-9_-]+)\/revoke$/);
  if (revokeMatch && method === "POST") {
    const code = revokeMatch[1];
    const row = await env.DB.prepare("SELECT * FROM invite_codes WHERE code = ?").bind(code).first();
    if (!row) return fail("Invite not found.", 404);
    if (row.used_by) return fail("That invite has already been used.", 409);
    await env.DB.prepare("UPDATE invite_codes SET revoked = 1 WHERE code = ?").bind(code).run();
    return json({ ok: true });
  }

  return null;
}
