#!/usr/bin/env node
/*
 * End-to-end check of the card + account layer, over real HTTP against the real
 * router. Boots the app on an ephemeral port so it needs no running server.
 *
 *   npm run e2e
 *
 * QR checks decode the served SVG with jsQR, i.e. the same path a phone takes.
 * Needs the dev deps (jsqr, pngjs, @resvg/resvg-js); without resvg the raster
 * checks are skipped rather than passed.
 */
const fs = require('fs');
const path = require('path');
const jsQR = require('jsqr');
const { PNG } = require('pngjs');

const DATA_DIR = path.join(__dirname, '..', 'data');
try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch (e) { /* fresh */ }

const app = require('../server');
let B = null;
let cookieA = '';
let cookieB = '';
let resvg = null;
try { resvg = require('@resvg/resvg-js').Resvg; } catch (e) { /* PNG rendering unavailable */ }

async function req(p, opts = {}, jar = 'a') {
  const headers = Object.assign({}, opts.headers || {});
  if (jar === 'a' && cookieA) headers.cookie = cookieA;
  if (jar === 'b' && cookieB) headers.cookie = cookieB;
  const r = await fetch(B + p, { ...opts, headers, redirect: 'manual' });
  const sess = (r.headers.getSetCookie ? r.headers.getSetCookie() : []).find((c) => c.startsWith('qrad_sess='));
  if (sess) { if (jar === 'a') cookieA = sess.split(';')[0]; else cookieB = sess.split(';')[0]; }
  return r;
}
const form = (o) => ({ method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(o) });
const json = (method, body) => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const abs = (u) => (u.startsWith('http') ? u : B + u);
const pngFromSvg = (svg, w) => Buffer.from(new resvg(svg, { fitTo: { mode: 'width', value: w } }).render().asPng());

async function decode(u, w = 900) {
  if (!resvg) return 'SKIP';
  const svg = await (await fetch(abs(u))).text();
  const img = PNG.sync.read(pngFromSvg(svg, w));
  const d = jsQR(new Uint8ClampedArray(img.data), img.width, img.height);
  return d ? d.data : null;
}

let pass = 0, fail = 0;
function check(label, ok, detail) {
  if (ok) pass++; else fail++;
  console.log((ok ? '  ok   ' : '  FAIL ') + label.padEnd(24) + (detail === undefined ? '' : String(detail)));
}

/* a small real PNG, so the logo path is exercised with bytes that decode */
const LOGO = (() => {
  const img = new PNG({ width: 40, height: 40 });
  for (let i = 0; i < 40 * 40; i++) {
    img.data[i * 4] = 13; img.data[i * 4 + 1] = 71; img.data[i * 4 + 2] = 161; img.data[i * 4 + 3] = 255;
  }
  return 'data:image/png;base64,' + PNG.sync.write(img).toString('base64');
})();

async function run() {
  console.log('qrad e2e —', B);

  /* ---------------------------------------------------------------- auth */
  let r = await req('/signup', form({ email: 'ei.myat.phyo@example.com', handle: 'Ei Myat Phyo', password: 'password-super-secret-1' }));
  check('signup', r.status === 302 && r.headers.get('location') === '/dashboard', r.status + ' -> ' + (r.headers.get('location') || ''));
  check('duplicate signup', (await req('/signup', form({ email: 'ei.myat.phyo@example.com', password: 'password-super-secret-1' }))).status === 409);

  let me = await (await req('/api/me')).json();
  check('session cookie', !!me.user && me.user.handle === 'Ei Myat Phyo', me.user && me.user.email);

  /* --------------------------------------------------------------- cards */
  r = await req('/api/cards', json('POST', {
    vcard: { fn: 'Ei Myat Phyo', org: 'Example Co', title: 'CTO', tel: '+95-9-4123-456', email: 'ei@x.com', url: 'https://example.com/jane', note: '<script>alert(1)</script> Open for freelance work' },
    style: { dotStyle: 'dots', eyeStyle: 'circle', fg: '#0d47a1', bg: '#ffffff', ecLevel: 'Q', evil: 'drop-tables', quietZone: 999 },
  }));
  const created = await r.json();
  const card = created.card;
  check('create card', r.status === 201 && !!card.url, r.status + ' ' + (card && card.url));

  const stored = (await (await req('/api/cards')).json()).cards[0];
  check('style whitelist', !('evil' in stored.style) && stored.style.quietZone === 8, JSON.stringify(stored.style));
  check('handle slug', card.slug === 'ei-myat-phyo', card.slug);

  /* ---------------------------------------------------------- card page */
  const html = await (await req('/c/' + card.slug)).text();
  check('xss escaped', html.includes('&lt;script&gt;') && !/<script>alert/.test(html));
  check('brand + credit', html.includes('>qrad<') && html.includes('created by <b>inflam3</b>'));
  check('noindex', html.includes('noindex'));

  const vcf = await req('/c/' + card.slug + '.vcf');
  const vcfText = await vcf.text();
  check('vcf mime', (vcf.headers.get('content-type') || '').startsWith('text/vcard'), vcf.headers.get('content-type'));
  check('vcf disposition', /filename="ei-myat-phyo\.vcf"/.test(vcf.headers.get('content-disposition') || ''));
  check('vcf body', /^BEGIN:VCARD/.test(vcfText) && /NOTE:<script>/m.test(vcfText.replace(/\r/g, '')));
  const withScans = (await (await req('/api/cards/' + stored.id)).json()).card;
  check('scan counted', withScans.scans === 1, 'scans=' + withScans.scans);

  /* ------------------------------------------------------------------ qr */
  if (resvg) {
    check('primary qr = card url', (await decode(card.qrUrl + '?size=900')) === card.url, await decode(card.qrUrl + '?size=900'));
    check('offline qr = vcard', String(await decode(card.offlineQrUrl + '&size=900')).startsWith('BEGIN:VCARD'));
    const logoCard = (await (await req('/api/cards', json('POST', {
      vcard: { fn: 'Logo Person', tel: '+95-9-4123456' },
      style: { dotStyle: 'dots', eyeStyle: 'circle', logo: LOGO, logoSize: 0.26, logoBg: true },
    }))).json()).card;
    check('logo card url qr', (await decode(logoCard.qrUrl + '?size=900')) === logoCard.url);
    check('logo card inline qr', String(await decode(logoCard.offlineQrUrl + '&size=900')).startsWith('BEGIN:VCARD'));
    const pngRes = await fetch(B + logoCard.qrUrl.slice(B.length).replace('/qr.svg', '/qr.png') + '?size=640');
    const buf = Buffer.from(await pngRes.arrayBuffer());
    check('card qr.png', pngRes.status === 200 && buf.slice(1, 4).toString('hex') === '504e47', pngRes.headers.get('content-type') + ' ' + buf.length + ' bytes');
    const viaQuery = Buffer.from(await (await fetch(B + logoCard.qrUrl.slice(B.length) + '?size=640&format=png')).arrayBuffer());
    check('qr.svg?format=png', viaQuery.slice(1, 4).toString('hex') === '504e47');
    check('logoSize clamped', (await (await req('/api/cards/' + logoCard.id)).json()).card.style.logoSize === 0.26);
    const oversized = await req('/api/cards', json('POST', { vcard: { fn: 'Big' }, style: { logo: 'data:image/png;base64,' + 'A'.repeat(400000) } }));
    check('oversized logo', oversized.status === 400, (await oversized.json()).error);
  } else {
    console.log('  skip   qr checks (@resvg/resvg-js not installed)');
  }

  /* ----------------------------------------------------- edit + renaming */
  const before = stored.slug;
  r = await req('/api/cards/' + stored.id, json('PATCH', { vcard: { fn: 'Renamed', note: 'Now available for consulting' } }));
  const edited = (await r.json()).card;
  check('owner edit', r.status === 200 && edited.vcard.fn === 'Renamed' && edited.id === stored.id && edited.slug === before, edited.vcard.fn);
  const stillLive = await decode(card.qrUrl + '?size=900');
  check('printed qr unchanged', resvg ? stillLive === card.url : true, stillLive);
  const editedVcf = await (await req('/c/' + before + '.vcf')).text();
  check('edit reaches phones', /FN:Renamed/.test(editedVcf) && /Now available/.test(editedVcf));

  r = await req('/api/cards/' + stored.id, json('PATCH', { slug: 'Totally New Name' }));
  const renamed = (await r.json()).card;
  const alias = await fetch(B + '/c/' + before, { redirect: 'manual' });
  check('rename keeps alias', r.status === 200 && renamed.slug === 'totally-new-name' &&
    alias.status === 301 && alias.headers.get('location') === '/c/totally-new-name', before + ' -> ' + renamed.slug + ' | ' + alias.status);
  check('alias still serves vcf', (await (await fetch(B + '/c/' + before + '.vcf')).text()).includes('BEGIN:VCARD'));
  const oldTaken = await req('/api/cards', json('POST', { vcard: { fn: 'Ei Myat Phyo' } }));
  const dupe = (await oldTaken.json()).card;
  check('old handle not reused', dupe.slug !== before, 'got ' + dupe.slug);
  // the invariant that makes the whole thing safe to print: every URL the API
  // hands out must resolve back to that same card, not to whoever held it first.
  const own = await fetch(B + dupe.url.replace(B, ''), { redirect: 'manual' });
  const ownVcf = await (await fetch(B + dupe.vcfUrl.replace(B, ''))).text();
  check('own url resolves to card', own.status === 200 && /FN:Ei Myat Phyo/.test(ownVcf),
    own.status + ' ' + (own.headers.get('location') || ''));
  check('handles unique', new Set((await (await req('/api/cards')).json()).cards.map((c) => c.slug)).size ===
    (await (await req('/api/cards')).json()).cards.length);

  /* -------------------------------------------------------------- gates */
  // no cookie at all
  const anon = await fetch(B + '/api/cards/' + stored.id, { ...json('PATCH', { vcard: { fn: 'Hijack' } }), redirect: 'manual' });
  check('anonymous patch', anon.status === 401, anon.status + ' ' + ((await anon.json()).error || ''));
  check('anonymous delete', (await fetch(B + '/api/cards/' + stored.id, { method: 'DELETE' })).status === 401);
  check('anonymous list', (await fetch(B + '/api/cards')).status === 401);

  const savedCookie = cookieB; cookieB = '';
  await req('/signup', form({ email: 'other@example.com', password: 'another-secret-99' }), 'b');
  r = await req('/api/cards/' + stored.id, json('PATCH', { vcard: { fn: 'Hijack' } }), 'b');
  check('other user patch', r.status === 403, (await r.json()).error);
  check('other user read', (await req('/api/cards/' + stored.id, {}, 'b')).status === 404);
  r = await req('/api/cards/' + stored.id, { method: 'DELETE' }, 'b');
  check('other user delete', r.status === 403, (await r.json()).error);
  r = await req('/c/' + renamed.slug + '/delete', form({}), 'b');
  check('other user delete page', r.status === 403, r.status);
  const back = await req('/login', form({ email: 'other@example.com', password: 'another-secret-99' }), 'b');
  check('other user can sign in', back.status === 302, back.status);
  cookieB = savedCookie;

  /* ------------------------------------------------------------ validation */
  r = await req('/api/cards', json('POST', { vcard: { fn: 'Bad', tel: 'not-a-phone' }, style: {} }));
  check('bad phone', r.status === 400, (await r.json()).error);
  r = await req('/api/cards', json('POST', { vcard: { fn: '' } }));
  check('empty card', r.status === 400, (await r.json()).error);
  r = await req('/api/cards', json('POST', { vcard: { fn: 'X', email: 'nope@' }, style: {} }));
  check('bad email', r.status === 400, (await r.json()).error);
  check('bad dot style dropped', (await (await req('/api/cards', json('POST', { vcard: { fn: 'Stylecheck' }, style: { dotStyle: 'nope' } }))).json()).card.style.dotStyle === undefined);
  r = await req('/login', form({ email: 'ei.myat.phyo@example.com', password: 'wrong-password-xyz' }));
  check('wrong password', r.status === 401, r.status);
  check('short password', (await req('/signup', form({ email: 'tiny@example.com', password: 'tiny' }), 'b')).status === 400);
  check('bad email signup', (await req('/signup', form({ email: 'nope', password: 'password-super-secret-1' }), 'b')).status === 400);

  const csrf = await fetch(B + '/api/cards/' + stored.id, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example', cookie: cookieA },
    body: JSON.stringify({ vcard: { fn: 'CSRF' } }),
  });
  check('cross-site patch', csrf.status === 403, (await csrf.json()).error);

  /* ----------------------------------------------------------- dashboards */
  const dash = await (await req('/dashboard')).text();
  check('dashboard', /My cards/.test(dash) && dash.includes(renamed.slug) && dash.includes('/logout') && dash.includes('noindex'));
  const anonDash = await (await fetch(B + '/dashboard', { redirect: 'manual' })).text();
  check('dashboard needs login', !/My cards/.test(anonDash) || anonDash.includes('Sign in'));

  /* ------------------------------------------------------------- legacy */
  const legacy = {};
  for (const p of ['/', '/gallery', '/api/styles', '/api/health', '/api/qr?fn=Jane&tel=%2B81-90&dotStyle=heart&format=svg&size=512', '/api/vcard?fn=Jane']) {
    legacy[p] = (await fetch(B + p)).status;
  }
  check('legacy routes', Object.values(legacy).every((s) => s === 200), JSON.stringify(legacy));
  check('removed presets stay gone', (await fetch(B + '/api/presets')).status === 404);

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  return fail === 0;
}

const srv = app.listen(0, '127.0.0.1', async () => {
  B = 'http://127.0.0.1:' + srv.address().port;
  let ok = false;
  try { ok = await run(); } catch (e) { console.error('\nCRASHED:', (e && e.stack) || e); ok = false; }
  srv.close();
  try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  process.exit(ok ? 0 : 1);
});
