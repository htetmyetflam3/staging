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
  org: (id) => `o:${id}`,
  orgSlug: (slug) => `os:${slug}`,
  orgCode: (code) => `k:${code}`,
  orgMembers: (id) => `om:${id}`,
  orgIndex: () => 'orgs',
  invite: (hash) => `i:${hash}`,
  userInvite: (userId) => `ui:${userId}`,
  userCount: () => 'count:users',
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


/* ------------------------------------------------------- companies */

/**
 * Join codes are read aloud and typed on a phone, so the alphabet drops every
 * character that blurs into another one: 0/O, 1/I/L. That leaves 31 symbols
 * (2-9 plus A-Z minus I, L, O) and 31^4 ~= 923k codes per rotation. Uniform
 * index via crypto.randomInt — bytes[i] % 31 would bias 8 of the symbols, and
 * a join code is the only secret standing between a stranger and your staff list.
 * Format: QRAD-7F3K.
 */
const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
function newCode() {
  let out = '';
  for (let i = 0; i < 4; i++) out += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
  return `QRAD-${out}`;
}

/** 'qrad 7f3k' / '7f3k' -> 'QRAD-7F3K' (the prefix is optional when typing it). */
function parseCode(input) {
  const raw = String(input || '').toUpperCase().replace(/\s+/g, '');
  const m = /^QRAD-?([A-Z0-9]{4})$/.exec(raw) || /^([A-Z0-9]{4})$/.exec(raw);
  return m ? `QRAD-${m[1]}` : null;
}

async function createOrg({ name, slug, brand = {}, brandLock = true, ownerId }) {
  const id = newId();
  let handle = slugify(slug || name, 'company');
  for (let i = 0; i < 40; i++) {
    const probe = i ? `${handle}-${i}` : handle;
    if (!(await driver.get(K.orgSlug(probe)))) { handle = probe; break; }
    if (i === 39) throw Object.assign(new Error('Could not allocate a company name.'), { status: 503 });
  }
  let code = newCode();
  for (let i = 0; i < 40 && await driver.get(K.orgCode(code)); i++) code = newCode();
  const now = new Date().toISOString();
  const org = { id, name: String(name).slice(0, 120), slug: handle, code, brand, brandLock: !!brandLock,
    createdBy: ownerId || null, createdAt: now, updatedAt: now };
  await driver.set(K.org(id), org);
  await driver.set(K.orgSlug(handle), id);
  await driver.set(K.orgCode(code), id);
  await driver.set(K.orgMembers(id), []);
  const index = (await driver.get(K.orgIndex())) || [];
  await driver.set(K.orgIndex(), [id, ...index]);
  return org;
}

const getOrg = (id) => (id ? driver.get(K.org(id)) : null);

/** Org records created before logos existed have no array; treat that as empty. */
const orgLogos = (org) => (org && Array.isArray(org.logos) ? org.logos : []);
async function getOrgByCode(code) {
  const norm = parseCode(code);
  if (!norm) return null;
  const id = await driver.get(K.orgCode(norm));
  return id ? driver.get(K.org(id)) : null;
}
async function listOrgs() {
  const ids = (await driver.get(K.orgIndex())) || [];
  const out = [];
  for (const id of ids) { const o = await driver.get(K.org(id)); if (o) out.push(o); }
  return out;
}

/**
 * Company logos. An organisation is one name with a *set* of logos — a main mark, an
 * icon-only version, a subsidiary mark — and a staff card picks one of them. Logos are
 * stored on the org rather than copied into every card, so a company that fixes a
 * blurry mark sees it fixed on every card at once instead of chasing 40 re-saves.
 */
const MAX_LOGOS = 6;
const LOGO_RE = /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=\s]+$/;
const LOGO_MAX_BYTES = 256 * 1024;

async function addLogo(orgId, { label, dataUri }) {
  const org = await driver.get(K.org(orgId));
  if (!org) return null;
  const clean = String(dataUri || '').replace(/\s+/g, '');
  if (!LOGO_RE.test(clean)) throw Object.assign(new Error('Logo must be a PNG, JPEG, WebP or GIF data URI.'), { status: 400 });
  if (Math.ceil(clean.length * 0.75) > LOGO_MAX_BYTES) throw Object.assign(new Error('That logo is over 256 KB — shrink it first.'), { status: 400 });
  const logos = org.logos || [];
  if (logos.length >= MAX_LOGOS) throw Object.assign(new Error(`A company holds at most ${MAX_LOGOS} logos.`), { status: 400 });
  const logo = { id: newId(), label: String(label || '').trim().slice(0, 40) || `Logo ${logos.length + 1}`,
    dataUri: clean, bytes: Math.ceil(clean.length * 0.75), createdAt: new Date().toISOString() };
  await driver.set(K.org(orgId), { ...org, logos: [...logos, logo], updatedAt: logo.createdAt });
  return logo;
}

async function removeLogo(orgId, logoId) {
  const org = await driver.get(K.org(orgId));
  if (!org) return null;
  const logos = (org.logos || []).filter((l) => l.id !== logoId);
  await driver.set(K.org(orgId), { ...org, logos, updatedAt: new Date().toISOString() });
  return logos;
}

const findLogo = (org, logoId) => ((org && org.logos) || []).find((l) => l.id === logoId) || null;

/**
 * Change a person's own credentials or display name.
 *
 * Email is deliberately not here: `ue:<email>` is the lookup key, so changing it means
 * rewriting that index and deciding what happens to an account that races for the new
 * address. Password and name cover what the temp-password flow actually needs.
 */
async function updateUser(id, { handle, salt, hash, pending } = {}) {
  const user = await driver.get(K.user(id));
  if (!user) return null;
  const next = { ...user };
  if (handle !== undefined) next.handle = String(handle).slice(0, 80);
  if (salt !== undefined) next.salt = salt;
  if (hash !== undefined) next.hash = hash;
  if (pending !== undefined) next.pending = !!pending;
  next.updatedAt = new Date().toISOString();
  await driver.set(K.user(id), next);
  return next;
}

/**
 * Activation invites. An admin creates a profile without choosing anyone's password: the
 * person opens a single-use link and picks their own secret. The raw token only ever exists
 * in the URL — the store keeps a SHA-256 of it, so a leaked database is not a list of live
 * links. One invite per person at a time: issuing a new one deletes the old, because "send
 * it again" should not leave two working URLs in someone's inbox.
 */
const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const hashToken = (raw) => crypto.createHash('sha256').update(String(raw)).digest('hex');
const newToken = () => crypto.randomBytes(16).toString('base64url');

async function createInvite({ userId, orgId, email, role = 'member', createdBy }) {
  await revokeInvite(userId);                       // one live link per person
  const raw = newToken();
  const hash = hashToken(raw);
  const now = Date.now();
  const invite = { tokenHash: hash, userId, orgId, email, role, createdBy: createdBy || null,
    createdAt: new Date(now).toISOString(), expiresAt: new Date(now + INVITE_TTL_MS).toISOString(), usedAt: null };
  await driver.set(K.invite(hash), invite);
  await driver.set(K.userInvite(userId), hash);
  // `token` is the only place the raw value exists: the record keeps its hash, so the
  // caller can build the link once and a leaked store cannot hand out live URLs.
  return { ...invite, token: raw };
}

/** The invite for a raw token, or null if it is unknown, used, or expired. */
async function getInvite(raw) {
  if (!raw) return null;
  const invite = await driver.get(K.invite(hashToken(raw)));
  if (!invite) return null;
  if (invite.usedAt) return null;
  if (Date.parse(invite.expiresAt) <= Date.now()) return null;
  return invite;
}

async function revokeInvite(userId) {
  const hash = await driver.get(K.userInvite(userId));
  if (!hash) return false;
  await driver.del(K.invite(hash));
  await driver.del(K.userInvite(userId));
  return true;
}

/** Marks the invite spent and clears the index, so the link cannot be replayed. */
async function consumeInvite(raw) {
  const invite = await getInvite(raw);
  if (!invite) return null;
  await driver.del(K.invite(invite.tokenHash));
  await driver.del(K.userInvite(invite.userId));
  return { ...invite, usedAt: new Date().toISOString() };
}

async function updateOrg(id, patch = {}) {
  const existing = await driver.get(K.org(id));
  if (!existing) return null;
  const next = { ...existing, ...patch, id: existing.id, slug: existing.slug, createdAt: existing.createdAt,
    brand: { ...(existing.brand || {}), ...(patch.brand || {}) }, updatedAt: new Date().toISOString() };
  await driver.set(K.org(id), next);
  return next;
}

/** Rotate the join code: the old one stops working immediately. */
async function rotateOrgCode(id) {
  const org = await driver.get(K.org(id));
  if (!org) return null;
  let code = newCode();
  for (let i = 0; i < 40 && await driver.get(K.orgCode(code)); i++) code = newCode();
  await driver.del(K.orgCode(org.code));
  await driver.set(K.orgCode(code), id);
  const next = { ...org, code, updatedAt: new Date().toISOString() };
  await driver.set(K.org(id), next);
  return next;
}

async function joinOrg(userId, orgId) {
  const [user, org] = await Promise.all([driver.get(K.user(userId)), driver.get(K.org(orgId))]);
  if (!user || !org) return null;
  if (user.orgId && user.orgId !== orgId) {
    const current = await driver.get(K.org(user.orgId));
    throw Object.assign(new Error(`Your account already belongs to ${current ? current.name : 'another company'}. Leave it first, or ask that admin to move you.`), { status: 409 });
  }
  const next = { ...user, orgId, orgRole: user.orgRole || 'member' };
  await driver.set(K.user(userId), next);
  const members = (await driver.get(K.orgMembers(orgId))) || [];
  if (!members.includes(userId)) await driver.set(K.orgMembers(orgId), [...members, userId]);
  return next;
}

async function listMembers(orgId) {
  const ids = (await driver.get(K.orgMembers(orgId))) || [];
  const out = [];
  for (const uid of ids) {
    const u = await driver.get(K.user(uid));
    if (u) out.push({ id: u.id, email: u.email, handle: u.handle, role: u.role, orgRole: u.orgRole,
      pending: !!u.pending, hasPassword: !!u.hash, createdAt: u.createdAt });
  }
  return out;
}

async function setOrgRole(userId, orgRole) {
  // 'admin' is a privilege, so anything else is a bug rather than a value to store:
  // a caller that passes the arguments in the wrong order must fail loudly instead of
  // writing orgRole: 'bEffVL3F' and quietly leaving the admin with a read-only console.
  if (!['admin', 'member'].includes(orgRole)) {
    throw Object.assign(new Error(`Unknown company role "${orgRole}".`), { status: 400 });
  }
  const user = await driver.get(K.user(userId));
  if (!user) return null;
  const next = { ...user, orgRole };
  await driver.set(K.user(userId), next);
  return next;
}

async function leaveOrg(userId) {
  const user = await driver.get(K.user(userId));
  if (!user) return null;
  const orgId = user.orgId;
  const next = { ...user, orgId: null, orgRole: null };
  await driver.set(K.user(userId), next);
  if (orgId) {
    const members = ((await driver.get(K.orgMembers(orgId))) || []).filter((x) => x !== userId);
    await driver.set(K.orgMembers(orgId), members);
  }
  return { user: next, orgId };
}

/* ---------------------------------------------------------------- records */

async function createUser({ email, handle, salt, hash, role = 'user', pending = false }) {
  const id = newId();
  // A pending account has no password yet: it exists so the staff list can show the
  // person, and it cannot sign in until an activation link sets a password.
  const user = { id, email: String(email).toLowerCase(), handle, salt: salt || null, hash: hash || null, role,
    pending: !!pending, orgId: null, orgRole: null, createdAt: new Date().toISOString() };
  if (await driver.get(K.email(user.email))) throw Object.assign(new Error('That email is already registered.'), { status: 409 });
  await driver.set(K.user(id), user);
  await driver.set(K.email(user.email), id);
  await driver.incr(K.userCount());
  return user;
}

/** How many accounts exist — the bootstrap rule needs it, nothing else does. */
async function countUsers() { return Number((await driver.get(K.userCount())) || 0); }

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
  createUser, getUser, getUserByEmail, updateUser,
  createCard, getCard, getCardByHandle, updateCard, deleteCard, listCards,
  bumpScans, scans,
  slugify, newId, DATA_DIR, countUsers,
  newCode, parseCode, createOrg, getOrg, getOrgByCode, listOrgs, updateOrg, rotateOrgCode,
  joinOrg, leaveOrg, listMembers, setOrgRole,
  addLogo, removeLogo, findLogo, orgLogos, MAX_LOGOS,
  createInvite, getInvite, revokeInvite, consumeInvite, INVITE_TTL_MS,
};
