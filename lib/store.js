'use strict';

/**
 * Tiny key/value store with two interchangeable drivers, so the same code runs
 * on your laptop and on Vercel:
 *
 *   vercel-kv  — used when KV_REST_API_URL / KV_REST_API_TOKEN are set (Vercel KV).
 *                Serverless has no usable filesystem, and files written by one
 *                invocation disappear, so this is the only durable option there.
 *   file       — data/db.json otherwise. Atomic rename, so a crash mid-write
 *                cannot leave a half-written database.
 *
 * Documents are stored as objects (file) or JSON strings (KV); reads normalise.
 * Counters use INCR semantics on KV (atomic across concurrent lambdas) and a
 * simple += locally.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = process.env.QRAD_DATA_DIR || path.join(__dirname, '..', 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');

/* ---------------------------------------------------------------- drivers */

function fileDriver() {
  let db = null;
  const load = () => {
    if (db) return db;
    try { db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); } catch (_) { db = {}; }
    return db;
  };
  const save = () => {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = `${DB_FILE}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
    fs.renameSync(tmp, DB_FILE);
  };
  return {
    name: 'file',
    async get(k) { return load()[k] === undefined ? null : load()[k]; },
    async set(k, v) { load()[k] = v; save(); },
    async del(k) { delete load()[k]; save(); },
    async incr(k) { load()[k] = (Number(load()[k]) || 0) + 1; save(); return load()[k]; },
  };
}

function kvDriver(url, token) {
  const req = async (args) => {
    const r = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
    });
    if (!r.ok) throw new Error(`KV request failed: HTTP ${r.status} ${(await r.text()).slice(0, 120)}`);
    const out = await r.json();
    return out.result;
  };
  const parse = (v) => {
    if (v == null) return null;
    if (typeof v !== 'string') return v;
    try { return JSON.parse(v); } catch (_) { return v; }
  };
  return {
    name: 'vercel-kv',
    async get(k) { return parse(await req(['GET', k])); },
    async set(k, v) { await req(['SET', k, JSON.stringify(v)]); },
    async del(k) { await req(['DEL', k]); },
    async incr(k) { return Number(await req(['INCR', k])) || 0; },
  };
}

const driver = process.env.KV_REST_API_URL && process.env.KV_REST_API_TOKEN
  ? kvDriver(process.env.KV_REST_API_URL, process.env.KV_REST_API_TOKEN)
  : fileDriver();

/* ------------------------------------------------------------------ keys */

const K = {
  user: (id) => `u:${id}`,
  email: (email) => `ue:${String(email).toLowerCase()}`,
  card: (id) => `c:${id}`,
  slug: (slug) => `s:${slug}`,
  ownerIndex: (userId) => `oc:${userId}`,
  scans: (cardId) => `n:${cardId}`,
  scansDay: (cardId, day) => `n:${cardId}:${day}`,
};

const newId = (bytes = 6) => crypto.randomBytes(bytes).toString('base64url').replace(/[-_]/g, '').slice(0, 8);

/** URL-safe card handle, unique-ified by the caller. */
function slugify(input, fallback = 'card') {
  const base = String(input || '')
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 36);
  return /^[a-z0-9]/.test(base) ? base : fallback;
}

/* ---------------------------------------------------------------- records */

async function createUser({ email, handle, salt, hash }) {
  const id = newId();
  const user = { id, email: String(email).toLowerCase(), handle, salt, hash, createdAt: new Date().toISOString() };
  if (await driver.get(K.email(user.email))) throw Object.assign(new Error('That email is already registered.'), { status: 409 });
  await driver.set(K.user(id), user);
  await driver.set(K.email(user.email), id);
  return user;
}

const getUser = (id) => (id ? driver.get(K.user(id)) : null);
const getUserByEmail = async (email) => {
  const id = await driver.get(K.email(String(email || '').toLowerCase()));
  return id ? driver.get(K.user(id)) : null;
};

async function createCard(card) {
  const id = card.id || newId();
  let slug = card.slug || slugify(card.vcard && card.vcard.fn) || 'card';
  // A printed QR is a long-lived promise: never reuse a handle, and never let a
  // later rename steal one that is already linked somewhere.
  for (let i = 0; i < 40; i++) {
    const taken = await driver.get(K.slug(i ? `${slug}-${i}` : slug));
    if (!taken) { if (i) slug = `${slug}-${i}`; break; }
    if (i === 39) throw Object.assign(new Error('Could not allocate a unique card handle.'), { status: 503 });
  }
  const now = new Date().toISOString();
  // Computed fields last: spreading `card` after them would restore the caller's
  // requested handle and silently orphan the card from the URL it was given.
  const rec = {
    ...card, id, slug, createdAt: now, updatedAt: now,
    vcard: card.vcard || {}, style: card.style || {},
  };
  await driver.set(K.card(id), rec);
  await driver.set(K.slug(slug), id);

  const index = (await driver.get(K.ownerIndex(rec.ownerId))) || [];
  if (!index.includes(id)) await driver.set(K.ownerIndex(rec.ownerId), [...index, id]);
  return rec;
}

const getCard = (id) => (id ? driver.get(K.card(id)) : null);

async function getCardByHandle(handle) {
  const id = await driver.get(K.slug(handle));
  return id ? driver.get(K.card(id)) : null;
}

async function updateCard(id, patch) {
  const existing = await driver.get(K.card(id));
  if (!existing) return null;
  const next = {
    ...existing,
    ...patch,
    vcard: { ...existing.vcard, ...(patch.vcard || {}) },
    style: { ...existing.style, ...(patch.style || {}) },
    id: existing.id,
    ownerId: existing.ownerId,
    createdAt: existing.createdAt,
    updatedAt: new Date().toISOString(),
  };
  if (patch.slug && patch.slug !== existing.slug) {
    const taken = await driver.get(K.slug(patch.slug));
    if (taken && taken !== id) throw Object.assign(new Error('That handle is already taken.'), { status: 409 });
    // The old handle stays as a permanent alias: a QR code that is already
    // printed must keep resolving after a rename. deleteCard() cleans them up.
    next.aliases = [...new Set([...(existing.aliases || []), existing.slug])];
    await driver.set(K.slug(patch.slug), id);
  }
  await driver.set(K.card(id), next);
  return next;
}

async function deleteCard(id) {
  const rec = await driver.get(K.card(id));
  if (!rec) return false;
  await driver.del(K.card(id));
  await driver.del(K.slug(rec.slug));
  for (const alias of rec.aliases || []) await driver.del(K.slug(alias));
  const index = ((await driver.get(K.ownerIndex(rec.ownerId))) || []).filter((x) => x !== id);
  await driver.set(K.ownerIndex(rec.ownerId), index);
  await driver.del(K.scans(id));
  return true;
}

async function listCards(ownerId) {
  const ids = (await driver.get(K.ownerIndex(ownerId))) || [];
  const out = [];
  for (const id of ids) {
    const c = await driver.get(K.card(id));
    if (c) out.push(c);
  }
  return out.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

/** Counted on the .vcf fetch — the moment a contact is actually saved. */
async function bumpScans(id) {
  const today = new Date().toISOString().slice(0, 10);
  const [total, todayCount] = await Promise.all([driver.incr(K.scans(id)), driver.incr(K.scansDay(id, today))]);
  return { total, today: todayCount };
}

const scans = (id) => driver.get(K.scans(id));

module.exports = {
  driver,
  createUser, getUser, getUserByEmail,
  createCard, getCard, getCardByHandle, updateCard, deleteCard, listCards,
  bumpScans, scans,
  slugify, newId, DATA_DIR,
};
