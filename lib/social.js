'use strict';

/**
 * Social profile fields.
 *
 * vCard 3.0 has no standard property for this, but `X-SOCIALPROFILE` is what
 * iOS/macOS Contacts writes and what Google Contacts imports, so it is the
 * format that actually shows up as a tappable profile on a phone.
 *
 * Users type either a handle (`ei-myat-phyo`) or a full URL. Everything is
 * normalised to a canonical URL before it is stored, because these values end
 * up as `<a href>` on a public card page: a bare handle cannot smuggle a
 * scheme, and a pasted URL is checked against an http(s)-only allowlist.
 */

const SERVICES = [
  {
    key: 'linkedin', label: 'LinkedIn', hint: 'linkedin.com/in/',
    base: 'https://www.linkedin.com/in/',
    hosts: ['linkedin.com', 'lnkd.in'], example: 'ei-myat-phyo',
  },
  {
    key: 'x', label: 'X / Twitter', hint: 'x.com/',
    base: 'https://x.com/',
    hosts: ['x.com', 'twitter.com'], example: 'eimyatphyo',
  },
  {
    key: 'instagram', label: 'Instagram', hint: 'instagram.com/',
    base: 'https://www.instagram.com/',
    hosts: ['instagram.com', 'instagr.am'], example: 'eimyatphyo',
  },
  {
    key: 'facebook', label: 'Facebook', hint: 'facebook.com/',
    base: 'https://www.facebook.com/',
    hosts: ['facebook.com', 'fb.com', 'fb.me'], example: 'eimyatphyo',
  },
  {
    key: 'github', label: 'GitHub', hint: 'github.com/',
    base: 'https://github.com/',
    hosts: ['github.com', 'git.io'], example: 'inflam3',
  },
  {
    key: 'youtube', label: 'YouTube', hint: 'youtube.com/@',
    base: 'https://youtube.com/@',
    hosts: ['youtube.com', 'youtu.be'], example: 'inflam3',
  },
  {
    key: 'tiktok', label: 'TikTok', hint: 'tiktok.com/@',
    base: 'https://www.tiktok.com/@',
    hosts: ['tiktok.com'], example: 'inflam3',
  },
  {
    key: 'telegram', label: 'Telegram', hint: 't.me/',
    base: 'https://t.me/',
    hosts: ['t.me', 'telegram.me'], example: 'inflam3',
  },
  {
    key: 'whatsapp', label: 'WhatsApp', hint: 'wa.me/ · country + number',
    base: 'https://wa.me/',
    hosts: ['wa.me', 'whatsapp.com'], example: '9594123456', digits: true,
  },
  {
    key: 'dribbble', label: 'Dribbble', hint: 'dribbble.com/',
    base: 'https://dribbble.com/',
    hosts: ['dribbble.com'], example: 'inflam3',
  },
  {
    key: 'behance', label: 'Behance', hint: 'behance.net/',
    base: 'https://www.behance.net/',
    hosts: ['behance.net'], example: 'inflam3',
  },
  {
    key: 'medium', label: 'Medium', hint: 'medium.com/@',
    base: 'https://medium.com/@',
    hosts: ['medium.com', 'medium.io'], example: 'inflam3',
  },
];

const BY_KEY = new Map(SERVICES.map((s) => [s.key, s]));
const MAX_LEN = 160;

const bad = (svc, why) => Object.assign(
  new Error(`${svc.label} ${why}.`), { status: 400 });

/**
 * Handle a pasted absolute URL: scheme allowlist, no credentials, no control
 * characters. `https://user:pass@host` is refused rather than silently kept —
 * it is almost always a mistake, and it is a great way to leak a host.
 */
function fromUrl(raw) {
  let u;
  try { u = new URL(raw); } catch (_) { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (u.username || u.password) return null;
  if (!u.hostname.includes('.')) return null;
  u.hash = '';
  let href = u.toString();
  if (href.endsWith('/') && u.pathname === '/') href = href.slice(0, -1);
  return href;
}

/**
 * One service value -> canonical URL, or null when empty.
 * Throws a 400-stamped Error with a human message when the value cannot be
 * understood, so a card is never saved with a link that goes nowhere.
 */
function normalize(key, raw) {
  const svc = BY_KEY.get(key);
  if (!svc) throw Object.assign(new Error(`Unknown social profile "${key}".`), { status: 400 });
  if (raw == null) return null;

  let value = String(raw).replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (!value) return null;
  if (value.length > MAX_LEN) throw bad(svc, 'is too long');

  // full URL pasted
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
    const url = fromUrl(value);
    if (!url) throw bad(svc, 'must be an http(s) link');
    return url;
  }

  // "linkedin.com/in/x" or "www.github.com/user" with no scheme
  const asDomain = value.replace(/^https?:\/\//i, '').replace(/^www\./i, '');
  const host = asDomain.split(/[\/?#]/)[0].toLowerCase();
  if (svc.hosts.includes(host) || (host.endsWith('.' + svc.hosts[0]) && svc.hosts.some((h) => host.endsWith('.' + h)))) {
    const url = fromUrl('https://' + asDomain);
    if (url) return url;
  }

  if (svc.digits) {
    const digits = value.replace(/[^\d]/g, '');
    if (digits.length < 7 || digits.length > 15) throw bad(svc, 'needs a full number with country code, digits only');
    return svc.base + digits;
  }

  // bare handle
  let handle = value.replace(/^@+/, '').replace(/\/+$/, '').trim();
  // allow "in/someone" and "users/name" style paths, but nothing wilder
  if (!/^[A-Za-z0-9._\-](\/?[A-Za-z0-9._\-])*\/?[A-Za-z0-9._\-]*$/.test(handle)) {
    throw bad(svc, `does not look like a ${svc.label} username — paste the full profile link instead`);
  }
  if (handle.length > 80) throw bad(svc, 'is too long');
  return svc.base + handle;
}

/** Normalise a whole social map. Unknown keys throw; empty values are dropped. */
function normalizeAll(input) {
  if (input == null) return undefined;
  if (typeof input !== 'object' || Array.isArray(input)) {
    throw Object.assign(new Error('social must be an object, e.g. { linkedin: "…" }.'), { status: 400 });
  }
  const out = {};
  for (const svc of SERVICES) {
    const url = normalize(svc.key, input[svc.key]);
    if (url) out[svc.key] = url;
  }
  for (const k of Object.keys(input)) if (!BY_KEY.has(k)) throw Object.assign(new Error(`Unknown social profile "${k}".`), { status: 400 });
  return Object.keys(out).length ? out : {};
}

/** Strip the decoration a reader does not need, for display on a card page. */
function display(url) {
  return String(url)
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '')
    .replace(/\/$/, '');
}

module.exports = { SERVICES, BY_KEY, normalize, normalizeAll, display };
