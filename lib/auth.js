'use strict';

/**
 * Minimal account layer: email + password, HMAC-signed session cookie.
 *
 * Deliberately built on vetted Node primitives only — crypto.scrypt for password
 * hashing (salted, memory-hard, timing-safe compare) and HMAC-SHA256 for the
 * session token, which is unguessable and self-verifying, so no session table is
 * needed (that matters on Vercel, where a DB write per login would cost a round
 * trip). It is honest, not fancy: if you later open this to strangers, put a
 * managed identity provider in front of it.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const COOKIE = 'qrad_sess';
const MAX_AGE = 30 * 24 * 3600; // seconds
const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

/* ------------------------------------------------------------- passwords */

function hashPassword(password, salt = crypto.randomBytes(16)) {
  const hash = crypto.scryptSync(String(password), salt, 32, SCRYPT);
  return { salt: salt.toString('base64url'), hash: hash.toString('base64url') };
}

function verifyPassword(password, saltB64, hashB64) {
  // no salt means no password was ever set (a pending profile) — never match, and do
  // not let an empty-string password compare equal to an empty stored hash
  if (!saltB64 || !hashB64) return false;
  const expect = Buffer.from(String(hashB64), 'base64url');
  let got;
  try {
    got = crypto.scryptSync(String(password), Buffer.from(String(saltB64), 'base64url'), expect.length, SCRYPT);
  } catch (_) {
    return false;
  }
  return got.length === expect.length && crypto.timingSafeEqual(got, expect);
}

/* -------------------------------------------------------------- sessions */

let cachedSecret = null;

/** QRAD_SECRET in production; a 0600 local file so dev restarts do not sign everyone out. */
let warned = false;
function secret() {
  if (process.env.QRAD_SECRET) return Buffer.from(process.env.QRAD_SECRET, 'utf8');
  if (cachedSecret) return cachedSecret;
  const dir = process.env.QRAD_DATA_DIR || path.join(__dirname, '..', 'data');
  const file = path.join(dir, 'session.key');
  try {
    cachedSecret = fs.readFileSync(file);
  } catch (_) {
    cachedSecret = crypto.randomBytes(32);
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(file, cachedSecret, { mode: 0o600 });
    } catch (writeErr) {
      // Read-only filesystem (serverless). Sessions then only verify inside the
      // instance that issued them, so set QRAD_SECRET.
      if (!warned) {
        warned = true;
        console.warn('[qrad] QRAD_SECRET is not set and the session key cannot be persisted —' +
          ' sign-in will break across instances. Set QRAD_SECRET in the platform environment.');
      }
    }
  }
  return cachedSecret;
}

const b64u = (s) => Buffer.from(String(s), 'utf8').toString('base64url');
const unb64u = (s) => Buffer.from(String(s), 'base64url').toString('utf8');

function signPayload(payload) {
  const body = b64u(JSON.stringify(payload));
  const sig = crypto.createHmac('sha256', secret()).update(body).digest('base64url');
  return `v1.${body}.${sig}`;
}

function verifyToken(token) {
  if (typeof token !== 'string') return null;
  const [v, body, sig] = token.split('.');
  if (v !== 'v1' || !body || !sig) return null;
  const want = crypto.createHmac('sha256', secret()).update(body).digest();
  const got = Buffer.from(sig, 'base64url');
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return null;
  let payload;
  try { payload = JSON.parse(unb64u(body)); } catch (_) { return null; }
  if (!payload || !payload.uid || !payload.exp || payload.exp < Date.now()) return null;
  return payload;
}

function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i > -1) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

const secure = (req) => req.secure || String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';

function setSession(res, req, userId) {
  const token = signPayload({ uid: userId, exp: Date.now() + MAX_AGE * 1000 });
  res.setHeader('Set-Cookie', [
    `${COOKIE}=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${MAX_AGE}`,
    secure(req) ? 'Secure' : '',
  ].filter(Boolean).join('; '));
}

function clearSession(res, req) {
  res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure(req) ? '; Secure' : ''}`);
}

/** Attaches req.user when the cookie holds a live session. */
function session(store) {
  return async function sessionMiddleware(req, _res, next) {
    req.user = null;
    const payload = verifyToken(parseCookies(req.headers.cookie)[COOKIE]);
    if (payload) {
      try { req.user = await store.getUser(payload.uid); } catch (err) { req.storeError = String(err.message || err); }
    }
    next();
  };
}

const requireUser = (req, res, next) =>
  req.user ? next() : res.status(401).json({ error: 'Sign in first.' });

/* ----------------------------------------------------------------- roles

   Three levels, and the difference between them is only ever asked in one
   place each, so the checks live here rather than being re-typed per route:

     super   — platform owner. Creates companies, grants company admins.
     admin   — runs one company: join code, brand, members.
     member  — an account attached to a company.

   A user's role is read from the stored document on every request, never from
   the session cookie, so revoking an admin takes effect immediately rather
   than when their cookie expires in 30 days.
   --------------------------------------------------------------- */

/** QRAD_SUPER_EMAIL="you@company.com, ops@company.com" */
function isSuperEmail(email) {
  const list = String(process.env.QRAD_SUPER_EMAIL || '')
    .split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
  return list.includes(String(email || '').toLowerCase());
}

/**
 * Who gets the platform owner role at signup: anyone named in QRAD_SUPER_EMAIL,
 * and — only while the database has no accounts at all — whoever signs up first,
 * so a fresh install is usable without env setup. Set QRAD_SUPER_EMAIL before
 * inviting anyone: whoever registers first on an empty store owns the platform.
 */
async function nextUserRole(store, email) {
  if (isSuperEmail(email)) return 'super';
  if ((await store.countUsers()) === 0) return 'super';
  return 'user';
}

const deny = (res, req, msg) => (req.user ? res.status(403).json({ error: msg }) : res.status(401).json({ error: 'Sign in first.' }));

const requireSuper = (req, res, next) =>
  req.user && req.user.role === 'super' ? next() : deny(res, req, 'Only the platform owner can do that.');

/**
 * Browser-facing guard: a person who is not signed in should land on the sign-in
 * page and come back where they were, not read a JSON 401.
 */
const requireUserPage = (req, res, next) =>
  req.user ? next() : res.redirect('/login?next=' + encodeURIComponent(safeNext(req.originalUrl) || '/'));

/**
 * Only ever a same-site relative path: '//evil.com' and 'https://evil.com' are
 * dropped, so ?next= can never turn the sign-in page into an open redirect.
 */
function safeNext(target) {
  const t = String(target || '');
  if (!t.startsWith('/') || t.startsWith('//') || t.includes('\\') || /[\x00-\x1f\s]/.test(t)) return null;
  return t.slice(0, 500);
}

/** Company staff, or the platform owner acting on any company. */
const requireOrgMember = (req, res, next) =>
  req.user && (req.user.role === 'super' || req.user.orgId)
    ? next() : deny(res, req, 'This page belongs to a company account.');

/** Company admin, or super. Routes that mutate pass the loaded org. */
function canManageOrg(user, orgId) {
  if (!user) return false;
  if (user.role === 'super') return true;
  return !!orgId && user.orgId === orgId && user.orgRole === 'admin';
}

const requireOrgAdmin = (getOrgId) => (req, res, next) =>
  canManageOrg(req.user, typeof getOrgId === 'function' ? getOrgId(req) : req.user && req.user.orgId)
    ? next() : deny(res, req, 'Only a company admin can do that.');

/* ------------- CSRF: SameSite=Lax does the heavy lifting; these close gaps */

function sameOrigin(req) {
  const site = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  if (site === 'cross-site') return false;
  const origin = req.headers.origin;
  if (!origin) return true; // same-origin XHR from older browsers sends no Origin
  try { return new URL(origin).host === String(req.headers.host || '').toLowerCase(); } catch (_) { return false; }
}

const guard = (req, res, next) =>
  ['GET', 'HEAD', 'OPTIONS'].includes(req.method) || sameOrigin(req)
    ? next()
    : res.status(403).json({ error: 'Cross-origin request rejected.' });

/* --------------------------------------------------- login rate limiting */

const attempts = new Map(); // ip -> { n, until }
const WINDOW = 15 * 60 * 1000;
const MAX_FAILS = 8;

function allowLogin(ip) {
  const rec = attempts.get(ip);
  if (!rec) return true;
  if (rec.until && rec.until > Date.now()) return false;
  if (rec.until && rec.until <= Date.now()) attempts.delete(ip);
  return true;
}

function noteLoginResult(ip, ok) {
  const key = String(ip || 'unknown');
  if (ok) return attempts.delete(key);
  const rec = attempts.get(key) || { n: 0 };
  rec.n += 1;
  if (rec.n >= MAX_FAILS) { rec.until = Date.now() + WINDOW; rec.n = 0; }
  attempts.set(key, rec);
  return undefined;
}

const validEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(e || '').trim()) && String(e).length <= 160;
const validPassword = (p) => typeof p === 'string' && p.length >= 10 && p.length <= 200;

module.exports = {
  COOKIE, hashPassword, verifyPassword, signPayload, verifyToken,
  setSession, clearSession, session, requireUser, requireSuper, requireOrgMember, requireOrgAdmin,
  canManageOrg, isSuperEmail, nextUserRole, requireUserPage, safeNext, guard,
  allowLogin, noteLoginResult, validEmail, validPassword, sameOrigin,
};
