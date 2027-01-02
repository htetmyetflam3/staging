'use strict';

/**
 * vCard builder — turns a plain JS object into a vCard 3.0 string
 * suitable for embedding in a QR code payload.
 *
 * Accepted input (all fields optional except `fn`):
 * {
 *   fn: 'Jane Doe',                       // full name (required)
 *   n: { family, given, additional, prefix, suffix } | 'Doe;Jane',
 *   nickname, bday, uid, note,
 *   org: 'Acme Inc' | { name, unit },
 *   title: 'CTO',
 *   tel: '+81...' | [{ value, type: 'CELL'|'WORK'|'HOME'|'FAX'|'MSG' }],
 *   email: 'a@b.c' | [{ value, type: 'INTERNET'|'WORK'|'HOME' }],
 *   url: 'https://...' | [..],
 *   social: { linkedin: 'https://…', x: 'handle', github: 'inflam3', ... },
 *   adr: { street, city, region, zip, country, type } | [..],
 *   impp, key, geo, tz, ...               // passed through as-is
 * }
 */

const SOCIAL_TYPE = { x: 'twitter', whatsapp: 'whatsapp', telegram: 'telegram' };

const { normalizeAll } = require('./social');

function esc(value) {
  return String(value == null ? '' : value)
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n');
}

function asArray(v) {
  if (v == null || v === '') return [];
  return Array.isArray(v) ? v : [v];
}

function typeParam(type) {
  if (!type) return '';
  const types = asArray(type).map((t) => String(t).toUpperCase());
  return ';TYPE=' + types.join(',');
}

/** Fold long lines per RFC 2426 (75-octet limit, continuation = CRLF + space). */
function fold(line) {
  const buf = Buffer.from(line, 'utf8');
  if (buf.length <= 75) return line;
  const chunks = [];
  let offset = 0;
  let limit = 75;
  while (offset < buf.length) {
    let end = Math.min(offset + limit, buf.length);
    // don't split a multi-byte UTF-8 sequence
    while (end < buf.length && (buf[end] & 0xc0) === 0x80) end--;
    chunks.push(buf.slice(offset, end).toString('utf8'));
    offset = end;
    limit = 74; // continuation lines get a leading space
  }
  return chunks.join('\r\n ');
}

function buildVCard(input = {}) {
  const lines = ['BEGIN:VCARD', 'VERSION:3.0'];

  const fn = input.fn || input.fullName || input.name || '';
  if (fn) lines.push('FN:' + esc(fn));

  if (input.n) {
    if (typeof input.n === 'string') {
      lines.push('N:' + esc(input.n));
    } else {
      const n = input.n;
      lines.push(
        'N:' +
          [n.family, n.given, n.additional, n.prefix, n.suffix]
            .map((p) => esc(p || ''))
            .join(';')
      );
    }
  } else if (fn) {
    const parts = String(fn).trim().split(/\s+/);
    const family = parts.length > 1 ? parts.pop() : '';
    const given = parts.join(' ');
    lines.push('N:' + [esc(family), esc(given), '', '', ''].join(';'));
  }

  if (input.nickname) lines.push('NICKNAME:' + esc(input.nickname));
  if (input.bday) lines.push('BDAY:' + esc(input.bday));
  if (input.uid) lines.push('UID:' + esc(input.uid));

  if (input.org) {
    if (typeof input.org === 'string') {
      lines.push('ORG:' + esc(input.org));
    } else {
      lines.push('ORG:' + esc(input.org.name || '') + ';' + esc(input.org.unit || ''));
    }
  }
  if (input.title) lines.push('TITLE:' + esc(input.title));
  if (input.role) lines.push('ROLE:' + esc(input.role));

  for (const t of asArray(input.tel)) {
    if (typeof t === 'string') lines.push('TEL;TYPE=CELL:' + esc(t));
    else lines.push('TEL' + typeParam(t.type || 'CELL') + ':' + esc(t.value || t.number || ''));
  }
  for (const e of asArray(input.email)) {
    if (typeof e === 'string') lines.push('EMAIL;TYPE=INTERNET:' + esc(e));
    else lines.push('EMAIL' + typeParam(e.type || 'INTERNET') + ':' + esc(e.value || e.address || ''));
  }
  for (const u of asArray(input.url)) {
    lines.push('URL:' + esc(typeof u === 'string' ? u : u.value || ''));
  }
  // X-SOCIALPROFILE is the de-facto vCard 3.0 social field: iOS Contacts writes
  // it, Google Contacts imports it. `TYPE` uses the name the platforms expect
  // (X is still "twitter" out there).
  // Normalised here as well as at write time, so every entry point — the API,
  // a saved card, a hand-built object — produces real profile links.
  const social = input.social && typeof input.social === 'object' ? normalizeAll(input.social) : null;
  if (social) {
    for (const [key, value] of Object.entries(social)) {
      if (!value) continue;
      const type = SOCIAL_TYPE[String(key).toLowerCase()] || String(key).toLowerCase().replace(/[^a-z0-9.-]/g, '');
      if (!type) continue;
      // param *names* are case-insensitive; Apple's own exports use lowercase
      // values here, so mirror that instead of uppercasing like typeParam does.
      lines.push('X-SOCIALPROFILE;TYPE=' + type + ':' + esc(String(value)));
    }
  }

  for (const a of asArray(input.adr)) {
    const adr = typeof a === 'string' ? { street: a } : a;
    lines.push(
      'ADR' +
        typeParam(adr.type || 'WORK') +
        ':' +
        [
          esc(adr.poBox || ''),
          esc(adr.extended || ''),
          esc(adr.street || ''),
          esc(adr.city || ''),
          esc(adr.region || ''),
          esc(adr.zip || adr.postalCode || ''),
          esc(adr.country || ''),
        ].join(';')
    );
  }
  if (input.impp) lines.push('IMPP:' + esc(input.impp));
  if (input.geo) lines.push('GEO:' + esc(input.geo));
  if (input.tz) lines.push('TZ:' + esc(input.tz));
  if (input.note) lines.push('NOTE:' + esc(input.note));
  if (input.key) lines.push('KEY:' + esc(input.key));

  // Anything else the caller wants, verbatim (already-escaped values).
  if (input.extra && typeof input.extra === 'object') {
    for (const [k, v] of Object.entries(input.extra)) {
      lines.push(String(k).toUpperCase() + ':' + v);
    }
  }

  lines.push('END:VCARD');
  return lines.map(fold).join('\r\n');
}

module.exports = { buildVCard };
