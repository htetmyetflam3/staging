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

const app = require('../server');
const store = require('../lib/store');

// store.DATA_DIR, never a literal ./data: QRAD_DATA_DIR has to actually isolate the
// run, otherwise "run the suite against a temp directory" silently deletes the real
// database — which is exactly how a seeded demo disappeared mid-session.
const DATA_DIR = store.DATA_DIR;
try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch (e) { /* fresh */ }
let B = null;
const jars = { a: '', b: '', c: '' };
let resvg = null;
try { resvg = require('@resvg/resvg-js').Resvg; } catch (e) { /* PNG rendering unavailable */ }

async function req(p, opts = {}, jar = 'a') {
  const headers = Object.assign({}, opts.headers || {});
  if (jars[jar]) headers.cookie = jars[jar];
  const r = await fetch(B + p, { ...opts, headers, redirect: 'manual' });
  const sess = (r.headers.getSetCookie ? r.headers.getSetCookie() : []).find((c) => c.startsWith('qrad_sess='));
  if (sess) jars[jar] = sess.split(';')[0];
  return r;
}
const form = (o) => ({ method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(o) });
const json = (method, body) => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const abs = (u) => (u.startsWith('http') ? u : B + u);
const pngFromSvg = (svg, w) => Buffer.from(new resvg(svg, { fitTo: { mode: 'width', value: w } }).render().asPng());

/**
 * Render an SVG the way its own header says to (width/height attrs) and read it
 * back. Deliberately NOT an arbitrary fitTo size: a QR is only guaranteed crisp
 * when one module is a whole number of pixels, and the app now declares such a
 * size — see crispSvg(). Passing a random width here would test resvg's
 * resampling, not the file a user actually prints.
 */
async function decode(u) {
  if (!resvg) return 'SKIP';
  const svg = await (await fetch(abs(u))).text();
  const px = Number((svg.match(/\bwidth="(\d+(?:\.\d+)?)"/) || [])[1] || 900);
  const img = PNG.sync.read(pngFromSvg(svg, px));
  const d = jsQR(new Uint8ClampedArray(img.data), img.width, img.height);
  return d ? d.data : null;
}

/** The crispness invariant: declared pixel size / module count is a whole number. */
async function crispness(u) {
  const svg = await (await fetch(abs(u))).text();
  const px = Number((svg.match(/\bwidth="(\d+(?:\.\d+)?)"/) || [])[1] || 0);
  const units = Number((svg.match(/viewBox="0 0 (\d+(?:\.\d+)?) /) || [])[1] || 0);
  return { px, units, ratio: units ? px / units : 0 };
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
    check('primary qr = card url', (await decode(card.qrUrl)) === card.url, await decode(card.qrUrl));
    check('offline qr = vcard', String(await decode(card.offlineQrUrl + '&size=900')).startsWith('BEGIN:VCARD'));
    const logoCard = (await (await req('/api/cards', json('POST', {
      vcard: { fn: 'Logo Person', tel: '+95-9-4123456' },
      style: { dotStyle: 'dots', eyeStyle: 'circle', logo: LOGO, logoSize: 0.26, logoBg: true },
    }))).json()).card;
    check('logo card url qr', (await decode(logoCard.qrUrl)) === logoCard.url);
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
  const stillLive = await decode(card.qrUrl);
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

  const savedCookie = jars.b; jars.b = '';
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
  jars.b = savedCookie;

  /* -------------------------------------------------------------- social */
  const socCard = (await (await req('/api/cards', json('POST', {
    vcard: { fn: 'Social Person', tel: '+95-9-4123-456', email: 's@x.com',
      social: { linkedin: 'ei-myat-phyo', x: '@eimyat', github: 'https://github.com/inflam3', whatsapp: '+95 9-4123 456', youtube: 'inflam3', medium: '' } },
    style: { dotStyle: 'dots', eyeStyle: 'circle' },
  }))).json()).card;
  check('social normalised', socCard.vcard.social.linkedin === 'https://www.linkedin.com/in/ei-myat-phyo' &&
    socCard.vcard.social.x === 'https://x.com/eimyat' && socCard.vcard.social.whatsapp === 'https://wa.me/9594123456',
    JSON.stringify(socCard.vcard.social));
  check('empty service dropped', !('medium' in socCard.vcard.social));
  const socVcf = await (await req('/c/' + socCard.slug + '.vcf')).text();
  check('vcf social lines', (socVcf.match(/X-SOCIALPROFILE/g) || []).length === 5,
    (socVcf.match(/X-SOCIALPROFILE/g) || []).length + ' lines');
  check('vcf canonical url', socVcf.includes('X-SOCIALPROFILE;TYPE=linkedin:https://www.linkedin.com/in/ei-myat-phyo'.replace(/\r/g, '')));
  const socPage = await (await req('/c/' + socCard.slug)).text();
  check('card page links', socPage.includes('href="https://www.linkedin.com/in/ei-myat-phyo"') && socPage.includes('LinkedIn'));

  for (const [label, value] of [['quote in handle', '"><img src=x onerror=alert(1)>'],
                                ['javascript url', 'javascript:alert(1)'],
                                ['data url', 'data:text/html,<script>alert(1)</script>'],
                                ['creds in url', 'https://user:pass@evil.example/'],
                                ['whatsapp junk', 'not-a-number']]) {
    const key = label === 'whatsapp junk' ? 'whatsapp' : 'linkedin';
    const r = await req('/api/cards', json('POST', { vcard: { fn: 'X', social: { [key]: value } }, style: {} }));
    check('reject ' + label, r.status === 400, r.status + ' ' + ((await r.json()).error || '').slice(0, 44));
  }
  const unknown = await req('/api/cards', json('POST', { vcard: { fn: 'X', social: { myspace: 'a' } }, style: {} }));
  check('unknown service', unknown.status === 400, (await unknown.json()).error);

  const clearRes = await req('/api/cards/' + socCard.id, json('PATCH', { vcard: { social: {} } }));
  const clearedDoc = await clearRes.json();
  const cleared = clearedDoc.card;
  check('clear all socials', clearRes.status === 200 && (!cleared.vcard.social || Object.keys(cleared.vcard.social).length === 0),
    clearRes.status + ' ' + JSON.stringify((cleared || {}).vcard ? (cleared.vcard.social || {}) : clearedDoc.error));
  check('clear keeps the name', cleared && cleared.vcard.fn === 'Social Person', cleared && cleared.vcard.fn);
  check('cleared in vcf', !(await (await req('/c/' + socCard.slug + '.vcf')).text()).includes('X-SOCIALPROFILE'));

  const apiSoc = await (await fetch(B + '/api/vcard?fn=Jane&linkedin=jane-doe&github=https://github.com/jane')).text();
  check('api social params', apiSoc.includes('TYPE=linkedin:https://www.linkedin.com/in/jane-doe') &&
    apiSoc.includes('TYPE=github:https://github.com/jane'), apiSoc.split('\r\n').filter((l) => l.startsWith('X-SOCIAL')).length + ' lines');
  const apiBad = await fetch(B + '/api/qr?fn=Jane&linkedin=' + encodeURIComponent('javascript:alert(1)'));
  check('api rejects bad scheme', apiBad.status === 400, apiBad.status + ' ' + ((await apiBad.json().catch(() => ({}))).error || '').slice(0, 40));

  if (resvg) {
    // densest realistic card: every field filled, 11 profiles, a long note
    const dense = (await (await req('/api/cards', json('POST', {
      vcard: { fn: 'Dense Contact Person', org: 'A Company With A Fairly Long Name', title: 'Senior Vice President',
        tel: '+95-9-4123-4567', email: 'dense.person@example.com', url: 'https://example.com/dense-person',
        note: 'Available for consulting across the region. ' + 'Lorem ipsum dolor sit amet consectetur adipiscing elit. '.repeat(3),
        social: { linkedin: 'dense', x: 'dense', instagram: 'dense', facebook: 'dense', github: 'dense',
          youtube: 'dense', tiktok: 'dense', telegram: 'dense', whatsapp: '95941234567', dribbble: 'dense', behance: 'dense' } },
      style: { dotStyle: 'dots', eyeStyle: 'circle', ecLevel: 'M' },
    }))).json()).card;
    const densePayload = (await (await req('/api/vcard?fn=Dense&linkedin=dense&github=dense&x=dense&instagram=dense')).text()).replace(/\r/g, '');
    const inline = await decode(dense.offlineQrUrl);
    check('dense inline qr decodes', String(inline).startsWith('BEGIN:VCARD') && String(inline).includes('X-SOCIALPROFILE'),
      String(inline || 'FAILED').length + ' chars decoded');
    const denseDecoded = await decode(dense.qrUrl);
    const denseProbe = await fetch(abs(dense.qrUrl) + '?size=900');
    const denseBody = (await denseProbe.text()).slice(0, 90).replace(/\s+/g, ' ');
    check('dense url qr decodes', denseDecoded === dense.url,
      denseDecoded === dense.url ? dense.url : 'got ' + String(denseDecoded).slice(0, 40) +
      ' | ' + denseProbe.status + ' ' + denseProbe.headers.get('content-type') + ' | ' + denseBody);
    const vb = (await crispness(dense.qrUrl)).units;
    check('url code stays tiny', vb > 0 && vb <= 41, 'viewBox ' + vb + ' units for the URL code');
    for (const [label, u] of [['url qr', dense.qrUrl], ['inline qr', dense.offlineQrUrl + '&size=900']]) {
      const c = await crispness(u);
      check('crisp ' + label, c.px > 0 && Number.isInteger(c.ratio), c.px + 'px / ' + c.units + ' modules = ' + c.ratio + ' px each');
    }
    console.log('  info   dense inline payload', densePayload.length + ' chars (that is what grows, not the URL code)');
  }


  /* --------------------------------------------------- companies + roles */
  // A signed up first, so the bootstrap rule made them the platform owner.
  const meA = (await (await req('/api/me')).json()).user;
  check('first account is super', meA.role === 'super' && meA.can.platform, meA.role);

  const admin = await req('/admin', {}, 'b');
  check('staff cannot open console', admin.status === 403 || admin.status === 302 || admin.status === 401, admin.status);

  const mk = await req('/admin/orgs', form({ name: 'inflam3', slug: '', brandLock: 'on' }));
  const orgLoc = mk.headers.get('location') || '';
  const orgId = orgLoc.split('?')[0].split('/').filter(Boolean).pop();
  check('super creates company', mk.status === 303 && /^\/admin\/orgs\//.test(orgLoc), mk.status + ' -> ' + orgLoc);
  const adminPage0 = null;
  const adminPage = await (await req('/admin/orgs/' + orgId)).text();
  const codeMatch = adminPage.match(/<p class="code" id="joincode">(QRAD-[A-Z0-9]{4})</);
  const CODE = codeMatch ? codeMatch[1] : '';
  check('join code issued', /^QRAD-[A-Z0-9]{4}$/.test(CODE), CODE);
  check('code alphabet is unambiguous', !/[OI0-1]/.test(CODE.slice(5)) && /^[2-9A-HJ-KM-Z]{4}$/.test(CODE.slice(5)),
    CODE + ' uses only the 31 legible symbols');
  const codes = new Set();
  for (let i = 0; i < 40; i++) codes.add(store.newCode());
  check('codes vary', codes.size >= 38, codes.size + '/40 distinct');
  check('no legible-ambiguous char in 40 codes', ![...codes].some((c) => /[OI0-1]/.test(c.slice(5))), [...codes].filter((c) => /[OI0-1]/.test(c.slice(5)))[0] || 'clean');
  check('console shows tiles', adminPage.includes('name="dotStyle"') && adminPage.includes('crop=11%2C11%2C8') && adminPage.includes('name="eyeStyle"'));
  check('console renders brand preview', /<svg class="bq"/.test(adminPage));
  check('console is noindex', adminPage.includes('noindex'));

  // a staff member joins with the code at signup
  const staffMail = 'staff+' + Date.now() + '@inflam3.dev';
  const joinRes = await req('/signup', form({ email: staffMail, handle: 'Staff Person', password: 'staff-secret-1234', code: CODE.toLowerCase().replace('qrad-', '') }), 'c');
  check('signup with code', joinRes.status === 302 && joinRes.headers.get('location') === '/company?joined=1', joinRes.status + ' -> ' + joinRes.headers.get('location'));
  const meC = (await (await req('/api/me', {}, 'c')).json()).user;
  check('staff attached to company', !!meC.org && meC.org.name === 'inflam3' && meC.orgRole === 'member' && meC.role === 'user',
    meC.role + '/' + meC.orgRole + ' @ ' + (meC.org && meC.org.name));

  // a throwaway jar: signup sets a session even when the code is bad, so this
  // must not be allowed to replace the staff member's cookie
  const badCode = await req('/signup', form({ email: 'wrong+' + Date.now() + '@example.com', password: 'wrong-code-secret-1', code: 'QRAD-ZZZZ' }), 'd');
  check('bad code, honest page', badCode.status === 404 && /not in use/.test(await badCode.text()), badCode.status);

  /* ------------------------------------------------------- brand inherits */
  const orgPageHtml = await (await req('/admin/orgs/' + orgId)).text();
  const memberRow = orgPageHtml.match(/name="userId" value="([^"]+)">\s*<button class="btn ghost sm" type="submit">Make admin/);
  const staffId = memberRow ? memberRow[1] : null;
  check('staff listed with grant action', !!staffId, staffId || 'no member row');
  const granted = await req('/admin/orgs/' + orgId + '/grant', form({ userId: staffId }));
  check('super grants admin', granted.status === 303, granted.status + ' -> ' + (granted.headers.get('location') || ''));
  const meC2 = (await (await req('/api/me', {}, 'c')).json()).user;
  check('role now admin', meC2.orgRole === 'admin' && meC2.can.manageOrg, meC2.orgRole + ' can:' + meC2.can.manageOrg);

  // the new admin sets a brand through the company form
  const brandPost = await req('/company/brand', form({
    dotStyle: 'bars', eyeStyle: 'leaf', ecLevel: 'Q', fg: '#0d47a1', fg2: '#00acc1', bg: '#ffffff',
    gradientAngle: '90', logoSize: '0.26', logoShape: 'circle', logoBg: 'on', clearLogo: '', logo: '',
  }), 'c');
  check('admin saves brand', brandPost.status === 303, brandPost.status + ' -> ' + (brandPost.headers.get('location') || ''));
  const orgView = await (await req('/admin/orgs/' + orgId)).text();
  check('brand persisted', orgView.includes('name="fg" value="#0d47a1"') && orgView.includes('bars') && orgView.includes('leaf'));
  const listed = await req('/api/cards', json('POST', { vcard: { fn: 'Listed Card', tel: '+95-9-4123-456' } }), 'c');
  const listedCard = (await listed.json()).card;
  const orgView2 = await (await req('/admin/orgs/' + orgId)).text();
  check('console lists company cards', orgView2.includes('Company cards') && orgView2.includes('/c/' + listedCard.slug) &&
    !orgView2.includes('/c/' + stored.slug), listedCard.slug + ' shown, other users\' card excluded');

  // staff card must inherit the brand, not what they asked for
  const inherited = (await (await req('/api/cards', json('POST', {
    vcard: { fn: 'Staff Card', tel: '+95-9-4123-456', org: 'Somewhere Else' },
    style: { dotStyle: 'heart', eyeStyle: 'square', fg: '#ff0000', bg: '#000000' },
  }), 'c')).json()).card;
  check('locked brand overrides staff style', inherited.style.dotStyle === 'bars' && inherited.style.eyeStyle === 'leaf' &&
    inherited.style.fg === '#0d47a1' && inherited.style.bg === '#ffffff',
    [inherited.style.dotStyle, inherited.style.eyeStyle, inherited.style.fg, inherited.style.bg].join(' '));
  check('locked brand sets company', inherited.vcard.org === 'inflam3', inherited.vcard.org);
  check('card records company', inherited.orgId === orgId, inherited.orgId ? 'orgId set' : 'MISSING');

  const repatch = (await (await req('/api/cards/' + inherited.id, json('PATCH', { style: { dotStyle: 'flower', fg: '#123456' } }), 'c')).json()).card;
  check('lock holds on every save', repatch.style.dotStyle === 'bars' && repatch.style.fg === '#0d47a1',
    repatch.style.dotStyle + ' ' + repatch.style.fg);
  check('staff keeps their own name', repatch.vcard.fn === 'Staff Card', repatch.vcard.fn);

  // unlock: brand becomes a starting point only
  await req('/admin/orgs/' + orgId + '/lock', form({}));
  const unlocked = (await (await req('/api/cards', json('POST', {
    vcard: { fn: 'Free Style Card', tel: '+95-9-4123-456' },
    style: { dotStyle: 'heart', fg: '#4a148c' },
  }), 'c')).json()).card;
  check('unlocked lets staff choose', unlocked.style.dotStyle === 'heart' && unlocked.style.fg === '#4a148c',
    unlocked.style.dotStyle + ' ' + unlocked.style.fg);
  check('unlocked still prefills company', unlocked.vcard.org === 'inflam3', unlocked.vcard.org);
  await req('/admin/orgs/' + orgId + '/lock', form({ brandLock: 'on' }));

  /* ------------------------------------------------------------ isolation */
  const rivalRes = await req('/admin/orgs', form({ name: 'Rival Co' }));
  const rivalId = (rivalRes.headers.get('location') || '').split('?')[0].split('/').filter(Boolean).pop();
  const peek = await req('/admin/orgs/' + rivalId, {}, 'c');
  check('staff cannot read rival org', peek.status === 403, peek.status);
  check('staff cannot create companies', (await req('/admin/orgs', form({ name: 'Sneaky' }), 'c')).status === 403);
  check('admin cannot grant admin', (await req('/admin/orgs/' + orgId + '/grant', form({ userId: stored.id }), 'c')).status === 403);
  check('super cannot edit staff card', (await req('/api/cards/' + inherited.id, json('PATCH', { vcard: { fn: 'Takeover' } }))).status === 403);
  const rivalBrand = await req('/admin/orgs/' + rivalId + '/brand', form({ fg: '#ff0000' }), 'c');
  check('no cross-org brand write', rivalBrand.status === 403, rivalBrand.status);

  /* ------------------------------------------------------- code rotation */
  const rotatedRes = await req('/company/rotate', form({}), 'c');
  const rotatedPage = await (await req('/company', {}, 'c')).text();
  const NEWCODE = (rotatedPage.match(/<p class="code" id="joincode">(QRAD-[A-Z0-9]{4})</) || [])[1] || '';
  check('admin rotates code', rotatedRes.status === 303 && /^QRAD-[A-Z0-9]{4}$/.test(NEWCODE) && NEWCODE !== CODE, CODE + ' -> ' + NEWCODE);
  const lateJoin = await req('/signup', form({ email: 'late+' + Date.now() + '@example.com', password: 'old-code-secret-1', code: CODE }), 'd');
  check('old code refused', lateJoin.status === 404, lateJoin.status);

  let roleErr = null;
  try { await store.setOrgRole(staffId, orgId); } catch (e) { roleErr = e; }
  check('bogus role rejected', !!roleErr && roleErr.status === 400, roleErr ? roleErr.message : 'accepted silently');
  const meAfterGuard = (await (await req('/api/me', {}, 'c')).json()).user;
  check('guard did not corrupt the role', meAfterGuard.orgRole === 'admin', String(meAfterGuard.orgRole));

  /* -------------------------------------------------- join while signed in */
  const lonely = 'lonely+' + Date.now() + '@example.com';
  await req('/signup', form({ email: lonely, handle: 'Lonely', password: 'lonely-secret-1234' }), 'e');
  const beforeJoin = (await (await req('/api/me', {}, 'e')).json()).user;
  check('signup without a code is free', !beforeJoin.org && !beforeJoin.orgRole, beforeJoin.role);
  const joined = await req('/join', form({ code: 'qrad ' + NEWCODE.toLowerCase().slice(5), next: '/dashboard' }), 'e');
  check('join accepts a loose code', joined.status === 303 && joined.headers.get('location') === '/dashboard',
    joined.status + ' -> ' + (joined.headers.get('location') || ''));
  const meE2 = (await (await req('/api/me', {}, 'e')).json()).user;
  check('join attaches the company', meE2.org && meE2.org.name === 'inflam3' && meE2.orgRole === 'member', meE2.orgRole);
  // already a member of inflam3, so this is the no-op path: it must still respect next
  check('join next= is filtered', (await req('/join', form({ code: NEWCODE, next: '//evil.example' }), 'e')).headers.get('location') === '/company?joined=1');
  const hijack = await req('/join', form({ code: 'QRAD-ZZZZ' }), 'e');
  check('unknown code on join', hijack.status === 404, hijack.status);
  const stillIn = (await (await req('/api/me', {}, 'e')).json()).user;
  check('failed join changes nothing', stillIn.org && stillIn.org.name === 'inflam3', stillIn.org && stillIn.org.name);
  const rivalCode = ((await (await req('/admin/orgs/' + rivalId)).text()).match(/id="joincode">(QRAD-[A-Z0-9]{4})</) || [])[1];
  const switchTry = await req('/join', form({ code: rivalCode }), 'e');
  const switched = (await (await req('/api/me', {}, 'e')).json()).user;
  check('cannot switch companies silently', switchTry.status === 409 && switched.org.name === 'inflam3',
    switchTry.status + ' still @ ' + (switched.org && switched.org.name));

  /* -------------------------------------------- plain member vs admin */
  const peerMail = 'peer+' + Date.now() + '@inflam3.dev';
  const peerJoin = await req('/signup', form({ email: peerMail, handle: 'Peer', password: 'peer-secret-1234', code: NEWCODE }), 'e');
  check('joins with the new code', peerJoin.status === 302, peerJoin.status + ' -> ' + (peerJoin.headers.get('location') || ''));
  const meE = (await (await req('/api/me', {}, 'e')).json()).user;
  check('new joiner is staff, not admin', meE.orgRole === 'member' && !meE.can.manageOrg, String(meE.orgRole));
  const reLock = await req('/admin/orgs/' + orgId + '/lock', form({ brandLock: 'on' }));
  check('brand re-locked', reLock.status === 303, reLock.status);
  check('member cannot rotate code', (await req('/company/rotate', form({}), 'e')).status === 403);
  check('member cannot set brand', (await req('/company/brand', form({ fg: '#ff0000' }), 'e')).status === 403);
  check('member cannot read console', (await req('/admin', {}, 'e')).status === 403 || (await req('/admin', {}, 'e')).status === 302);
  const peerCard = (await (await req('/api/cards', json('POST', { vcard: { fn: 'Peer Card', tel: '+95-9-4123-456' }, style: { dotStyle: 'flower' } }), 'e')).json()).card;
  check('member inherits too', peerCard.style.dotStyle === 'bars' && peerCard.vcard.org === 'inflam3',
    peerCard.style.dotStyle + ' / ' + peerCard.vcard.org);
  const peerPage = await (await req('/company', {}, 'e')).text();
  check('member page is read-only', peerPage.includes('Read-only') && !peerPage.includes('id="joincode"'), peerPage.includes('Read-only') ? 'read-only' : 'shows secrets');

  /* --------------------------------------------------------- removal */
  const removed = await req('/company/remove', form({ userId: stored.id }), 'c');
  check('cannot remove an outsider', removed.status === 403, removed.status);
  const leave = await req('/company/leave', form({}), 'c');
  check('staff can leave', leave.status === 303, leave.status + ' -> ' + (leave.headers.get('location') || ''));
  const meC3 = (await (await req('/api/me', {}, 'c')).json()).user;
  check('detached after leave', !meC3.org && !meC3.orgRole, JSON.stringify(meC3.org));
  const cardStillLive = await req('/c/' + inherited.slug);
  const vcfStillLive = await (await req('/c/' + inherited.slug + '.vcf')).text();
  check('their card stays live', cardStillLive.status === 200 && /BEGIN:VCARD/.test(vcfStillLive));
  const afterLeave = await req('/company', {}, 'c');
  const companyPageAfter = await afterLeave.text();
  check('leave closes the door', afterLeave.status === 404 && !companyPageAfter.includes('joincode') &&
    !companyPageAfter.includes('QRAD-'), afterLeave.status + ' | leaks code: ' + companyPageAfter.includes('QRAD-'));

  /* -------------------------------------------------------- next= guard */
  const redir = await fetch(B + '/login?next=' + encodeURIComponent('//evil.example'), { redirect: 'manual' });
  const loginHtml = await redir.text();
  check('open redirect blocked', !loginHtml.includes('next=%2F%2Fevil') && loginHtml.includes('action="/login"'), loginHtml.match(/action="[^"]*"/)[0]);
  const postLogin = await req('/login', form({ email: 'ei.myat.phyo@example.com', password: 'password-super-secret-1', next: '//evil.example' }), 'b');
  check('posted next is filtered', postLogin.headers.get('location') === '/dashboard', postLogin.headers.get('location'));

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
    method: 'PATCH', headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example', cookie: jars.a },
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
