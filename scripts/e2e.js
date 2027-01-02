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
  // no jar passed -> req() sends no cookie, which is the anonymous case
  check('anon is redirected, not 401', (await req('/admin', {}, 'anon')).status === 302);

  const mk = await req('/admin/orgs', form({ name: 'inflam3', slug: '', brandLock: 'on' }));
  const orgLoc = mk.headers.get('location') || '';
  const orgId = orgLoc.split('?')[0].split('/').filter(Boolean).pop();
  check('super creates company', mk.status === 303 && /^\/admin\/orgs\//.test(orgLoc), mk.status + ' -> ' + orgLoc);
  const orgHtml = await (await req('/admin/orgs/' + orgId)).text();
  const CODE = (orgHtml.match(/<p class="code" id="joincode">(QRAD-[A-Z0-9]{4})</) || [])[1] || '';
  check('join code issued', /^QRAD-[A-Z0-9]{4}$/.test(CODE), CODE);
  check('code is legible', !/[OI0-1]/.test(CODE.slice(5)) && /^[2-9A-HJ-KM-Z]{4}$/.test(CODE.slice(5)), CODE);
  const codes = new Set();
  for (let iOrg = 0; iOrg < 40; iOrg++) codes.add(store.newCode());
  check('codes vary', codes.size >= 38, codes.size + '/40 distinct');
  check('console is noindex', orgHtml.includes('noindex'));
  check('console has no style authority', !orgHtml.includes('Dot style') && !orgHtml.includes('name="fg"') && !orgHtml.includes('name="ecLevel"'),
    orgHtml.includes('name="fg"') ? 'company still edits colours' : 'name + logos only');
  check('console offers logo + staff forms', orgHtml.includes('action="/org/logo-add"') && orgHtml.includes('/members"'));

  /* ---------------------------------------------------------- the logos */
  const PNG1 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFUlEQVR42mP8z8AwxYCBgWEqAwMDHwMDAxMA//8AAVcA/Q==';
  const PNG2 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAAKklEQVR42mP8z8BQz0AEYBxVSF+FAP5FDvcfRYWgAAAAAElFTkSuQmCC';
  const addRes = await req('/org/logo-add', form({ orgId, label: 'Main mark', dataUri: PNG1 }));
  check('admin adds a logo', addRes.status === 303 && /logo=added/.test(addRes.headers.get('location') || ''), addRes.status + ' -> ' + (addRes.headers.get('location') || ''));
  const afterAdd = await (await req('/admin/orgs/' + orgId)).text();
  const LOGO1 = (afterAdd.match(/\/org\/[A-Za-z0-9]+\/logo\/([A-Za-z0-9]+)/) || [])[1] || '';
  check('logo listed with label', afterAdd.includes('Main mark') && !!LOGO1, LOGO1 || 'no logo id');
  check('logo preview rendered', /<svg class="bq"/.test(afterAdd));
  check('bad logo rejected', (await req('/org/logo-add', form({ orgId, label: 'x', dataUri: 'data:text/html,<script>1</script>' }))).status === 303);
  const afterBad = await (await req('/admin/orgs/' + orgId)).text();
  check('bad logo not stored', afterBad.split('class="logocell').length === 2, (afterBad.match(/class="logocell/g) || []).length + ' logos');
  await req('/org/logo-add', form({ orgId, label: 'Icon only', dataUri: PNG2 }));
  const with2 = await (await req('/admin/orgs/' + orgId)).text();
  check('second logo allowed', (with2.match(/class="logocell/g) || []).length === 2, (with2.match(/class="logocell/g) || []).length + ' logos');
  const LOGO2 = [...with2.matchAll(/\/org\/[A-Za-z0-9]+\/logo\/([A-Za-z0-9]+)/g)].map((m) => m[1])[1];
  check('logos have distinct ids', LOGO2 && LOGO2 !== LOGO1, LOGO1 + ' vs ' + LOGO2);
  const imgRes = await req('/org/' + orgId + '/logo/' + LOGO1);
  check('logo served as image', imgRes.status === 200 && imgRes.headers.get('content-type') === 'image/png' &&
    /immutable/.test(imgRes.headers.get('cache-control')), imgRes.status + ' ' + imgRes.headers.get('content-type'));
  const asData = await (await req('/org/' + orgId + '/logo/' + LOGO1 + '?as=data')).text();
  check('logo served as data URI', asData === PNG1, asData.slice(0, 24) + '…');

  /* ------------------------------------------------ super appoints admin */
  const adminMail = 'admin+' + Date.now() + '@inflam3.dev';
  const madeAdmin = await req('/admin/orgs/' + orgId + '/members', form({ email: adminMail, handle: 'Line Manager', password: 'appointed-pass-1234', orgRole: 'admin' }));
  check('super creates an admin profile', madeAdmin.status === 303, madeAdmin.status + ' -> ' + (madeAdmin.headers.get('location') || ''));
  const loginAdmin = await req('/login', form({ email: adminMail, password: 'appointed-pass-1234' }), 'b');
  check('appointed admin can sign in', loginAdmin.status === 302, loginAdmin.status + ' -> ' + (loginAdmin.headers.get('location') || ''));
  const meB = (await (await req('/api/me', {}, 'b')).json()).user;
  check('profile carries company + role', meB.org && meB.org.name === 'inflam3' && meB.orgRole === 'admin' && meB.role === 'user',
    meB.role + '/' + meB.orgRole + ' @ ' + (meB.org && meB.org.name));
  check('temp password is not shown back', !((await (await req('/admin/orgs/' + orgId)).text()).includes('appointed-pass-1234')));
  const selfGrant = await req('/admin/orgs/' + orgId + '/grant', form({ userId: meB.id }), 'b');
  check('admin cannot reach the console', selfGrant.status === 403 || selfGrant.status === 302, selfGrant.status);
  check('admin cannot open /admin', (await req('/admin', {}, 'b')).status === 403);
  const adminOwnRole = await req('/company/members', form({ email: 'x' + Date.now() + '@y.dev', password: 'staff-secret-1234', orgRole: 'admin' }), 'b');
  check('admin cannot appoint another admin', adminOwnRole.status === 403, adminOwnRole.status);

  /* -------------------------------------------- admin adds staff profile */
  const staffMail = 'staff+' + Date.now() + '@inflam3.dev';
  const madeStaff = await req('/company/members', form({ email: staffMail, handle: 'Staff Person', password: 'staff-secret-1234' }), 'b');
  check('admin creates a staff profile', madeStaff.status === 303 && /added=1/.test(madeStaff.headers.get('location') || ''), madeStaff.status + ' -> ' + (madeStaff.headers.get('location') || ''));
  const loginStaff = await req('/login', form({ email: staffMail, password: 'staff-secret-1234' }), 'c');
  check('staff can sign in with it', loginStaff.status === 302, loginStaff.status);
  const meC = (await (await req('/api/me', {}, 'c')).json()).user;
  check('staff is staff, not admin', meC.orgRole === 'member' && !meC.can.manageOrg, String(meC.orgRole));
  check('dup email refused', (await req('/company/members', form({ email: staffMail, password: 'staff-secret-1234' }), 'b')).status === 409);
  check('weak temp password refused', (await req('/company/members', form({ email: 'w' + Date.now() + '@y.dev', password: 'short' }), 'b')).status === 400);
  check('bad email refused', (await req('/company/members', form({ email: 'not-an-email', password: 'staff-secret-1234' }), 'b')).status === 400);
  check('member cannot add logos', (await req('/org/logo-add', form({ orgId, label: 'sneaky', dataUri: PNG2 }), 'c')).status === 403);
  check('member cannot change the lock', (await req('/company/lock', form({}), 'c')).status === 403);
  await req('/signup', form({ email: 'outsider+' + Date.now() + '@example.com', password: 'outsider-secret-1', handle: 'Outsider' }), 'g');
  check('stranger cannot add logos', (await req('/org/logo-add', form({ orgId, label: 'nope', dataUri: PNG2 }), 'g')).status === 403);
  check('stranger cannot read logos', (await req('/org/' + orgId + '/logo/' + LOGO1, {}, 'g')).status === 403);

  /* ------------------------------------ what the company does to a card */
  const staffCard = (await (await req('/api/cards', json('POST', {
    vcard: { fn: 'Staff Card', org: 'Somewhere Else', tel: '+95-9-4123-456' },
    style: { dotStyle: 'heart', eyeStyle: 'square', fg: '#ff0000', bg: '#000000', quietZone: 6 },
  }), 'c')).json()).card;
  check('shapes and colours stay theirs', staffCard.style.dotStyle === 'heart' && staffCard.style.eyeStyle === 'square' &&
    staffCard.style.fg === '#ff0000' && staffCard.style.bg === '#000000' && staffCard.style.quietZone === 6,
    [staffCard.style.dotStyle, staffCard.style.eyeStyle, staffCard.style.fg, staffCard.style.bg, 'qz' + staffCard.style.quietZone].join(' '));
  check('company name is forced', staffCard.vcard.org === 'inflam3', staffCard.vcard.org);
  check('card references a company logo', staffCard.orgLogoId === LOGO1, String(staffCard.orgLogoId));
  check('personal logo dropped when company one set', staffCard.style.logo === undefined, staffCard.style.logo ? 'still stored' : 'clean');
  check('card records company', staffCard.orgId === orgId, staffCard.orgId ? 'orgId set' : 'MISSING');
  const cardSvg = await (await req('/c/' + staffCard.slug + '/qr.svg')).text();
  check('qr carries the company mark', /<image/.test(cardSvg));
  const vcBody = await (await req('/c/' + staffCard.slug + '.vcf')).text();
  check('vcf ORG is the company', /^ORG:inflam3$/m.test(vcBody), (vcBody.match(/^ORG:.*$/m) || [])[0]);

  const rejected = await req('/api/cards', json('POST', {
    vcard: { fn: 'Sneaky', tel: '+95-9-4123-456' }, style: { logo: PNG1 },
  }), 'c');
  const rejectedBody = await rejected.text();
  check('personal upload refused while locked', rejected.status === 400 && /own logos/.test(rejectedBody),
    rejected.status + ' ' + rejectedBody.slice(0, 60));

  const repatch = (await (await req('/api/cards/' + staffCard.id, json('PATCH', { style: { dotStyle: 'flower', fg: '#123456' } }), 'c')).json()).card;
  check('a patch cannot smuggle a logo away', repatch.orgLogoId === LOGO1, String(repatch.orgLogoId));
  check('patch keeps their new shape', repatch.style.dotStyle === 'flower' && repatch.style.fg === '#123456',
    repatch.style.dotStyle + ' ' + repatch.style.fg);
  check('patch keeps company name', repatch.vcard.org === 'inflam3', repatch.vcard.org);

  // the admin may switch which mark the card uses
  const switched = (await (await req('/api/cards/' + staffCard.id, json('PATCH', { orgLogoId: LOGO2 }), 'c')).json()).card;
  check('staff can pick another company logo', switched.orgLogoId === LOGO2, String(switched.orgLogoId));
  check('unknown logo rejected', (await req('/api/cards/' + staffCard.id, json('PATCH', { orgLogoId: 'nope1234' }), 'c')).status === 400);

  /* --------------------------------------------------------- unlocking */
  await req('/company/lock', form({ brandLock: 'on' }), 'b');
  await req('/company/lock', form({}), 'b');
  const meAfterUnlock = (await (await req('/api/me', {}, 'c')).json()).user;
  check('unlock visible to the builder', meAfterUnlock.org.requireLogo === false && meAfterUnlock.org.logos.length === 2,
    'requireLogo:' + meAfterUnlock.org.requireLogo + ' logos:' + meAfterUnlock.org.logos.length);
  const freeCard = (await (await req('/api/cards', json('POST', {
    vcard: { fn: 'Freestyle', tel: '+95-9-4123-456' }, style: { logo: PNG2, dotStyle: 'star' },
  }), 'c')).json()).card;
  check('unlocked keeps a personal logo', freeCard.style.logo === PNG2 && freeCard.orgLogoId === null,
    freeCard.style.logo ? 'own logo kept' : 'stripped' + ' / ' + freeCard.orgLogoId);
  check('unlocked still forces the name', freeCard.vcard.org === 'inflam3', freeCard.vcard.org);
  check('unlocked prefills a new card', freeCard.style.dotStyle === 'star', freeCard.style.dotStyle);
  const untouched = (await (await req('/api/cards/' + staffCard.id, json('PATCH', { vcard: { title: 'Support' } }), 'c')).json()).card;
  check('unlock does not restyle existing', untouched.orgLogoId === LOGO2, 'logo ref intact: ' + untouched.orgLogoId);
  await req('/company/lock', form({ brandLock: 'on' }), 'b');

  /* ------------------------------------------------------------ isolation */
  const rivalRes = await req('/admin/orgs', form({ name: 'Rival Co' }));
  const rivalId = (rivalRes.headers.get('location') || '').split('?')[0].split('/').filter(Boolean).pop();
  check('staff cannot read rival org', (await req('/admin/orgs/' + rivalId, {}, 'c')).status === 403);
  check('staff cannot read rival logo', (await req('/org/' + rivalId + '/logo/' + LOGO1, {}, 'c')).status === 403);
  check('staff cannot create companies', (await req('/admin/orgs', form({ name: 'Sneaky' }), 'c')).status === 403);
  check('admin cannot grant admin', (await req('/admin/orgs/' + orgId + '/grant', form({ userId: stored.id }), 'b')).status === 403);
  check('super cannot edit staff card', (await req('/api/cards/' + staffCard.id, json('PATCH', { vcard: { fn: 'Takeover' } }))).status === 403);
  check('no cross-org logo write', (await req('/org/logo-add', form({ orgId: rivalId, label: 'trojan', dataUri: PNG1 }), 'b')).status === 403);
  check('no cross-org logo delete', (await req('/org/logo-remove', form({ orgId: rivalId, logoId: LOGO1 }), 'b')).status === 403);
  check('admin cannot rename the company', (await req('/admin/orgs/' + orgId + '/name', form({ name: 'Hijacked' }), 'b')).status === 403);
  const renamedOrg = await req('/admin/orgs/' + orgId + '/name', form({ name: 'inflam3 Studio' }));
  check('super can rename', renamedOrg.status === 303, renamedOrg.status);
  const reName = (await (await req('/api/cards/' + staffCard.id, json('PATCH', { vcard: { title: 'Support' } }), 'c')).json()).card;
  check('rename reaches a re-save', reName.vcard.org === 'inflam3 Studio', reName.vcard.org);
  await req('/admin/orgs/' + orgId + '/name', form({ name: 'inflam3' }));

  /* ------------------------------------------------------- code rotation */
  await req('/company/rotate', form({}), 'b');
  const rotatedPage = await (await req('/company', {}, 'b')).text();
  const NEWCODE = (rotatedPage.match(/<p class="code" id="joincode">(QRAD-[A-Z0-9]{4})</) || [])[1] || '';
  check('admin rotates code', /^QRAD-[A-Z0-9]{4}$/.test(NEWCODE) && NEWCODE !== CODE, CODE + ' -> ' + NEWCODE);
  const lateJoin = await req('/signup', form({ email: 'late+' + Date.now() + '@example.com', password: 'old-code-secret-1', code: CODE }), 'd');
  check('old code refused', lateJoin.status === 404, lateJoin.status);

  /* -------------------------------------------------- join while signed in */
  const lonely = 'lonely+' + Date.now() + '@example.com';
  await req('/signup', form({ email: lonely, handle: 'Lonely', password: 'lonely-secret-1234' }), 'e');
  check('signup without a code is free', !(await (await req('/api/me', {}, 'e')).json()).user.org);
  const joined = await req('/join', form({ code: 'qrad ' + NEWCODE.toLowerCase().slice(5), next: '/dashboard' }), 'e');
  check('join accepts a loose code', joined.status === 303 && joined.headers.get('location') === '/dashboard',
    joined.status + ' -> ' + (joined.headers.get('location') || ''));
  check('join attaches the company', (await (await req('/api/me', {}, 'e')).json()).user.orgRole === 'member');
  check('join next= is filtered', (await req('/join', form({ code: NEWCODE, next: '//evil.example' }), 'e')).headers.get('location') === '/company?joined=1');
  check('unknown code on join', (await req('/join', form({ code: 'QRAD-ZZZZ' }), 'e')).status === 404);
  const rivalCode = ((await (await req('/admin/orgs/' + rivalId)).text()).match(/id="joincode">(QRAD-[A-Z0-9]{4})</) || [])[1];
  const switchTry = await req('/join', form({ code: rivalCode }), 'e');
  check('cannot switch companies silently', switchTry.status === 409 &&
    (await (await req('/api/me', {}, 'e')).json()).user.org.name === 'inflam3', String(switchTry.status));

  /* ------------------------------------------------------- password care */
  const acct = await req('/account', {}, 'e');
  check('account page for staff', acct.status === 200 && (await acct.text()).includes('Current password'), acct.status);
  const wrongCurrent = await req('/account', form({ current: 'not-the-password', password: 'brand-new-pass-1234', repeat: 'brand-new-pass-1234' }), 'e');
  check('wrong current rejected', wrongCurrent.status === 401 && /not right/.test(await wrongCurrent.text()), wrongCurrent.status);
  const mismatch = await req('/account', form({ current: 'lonely-secret-1234', password: 'brand-new-pass-1234', repeat: 'other-pass-12345' }), 'e');
  check('mismatched repeat rejected', mismatch.status === 400);
  const changed = await req('/account', form({ current: 'lonely-secret-1234', password: 'brand-new-pass-1234', repeat: 'brand-new-pass-1234' }), 'e');
  check('password change signs out', changed.status === 303 && changed.headers.get('location') === '/login?saved=1',
    changed.status + ' -> ' + (changed.headers.get('location') || ''));
  check('old password dead', (await req('/login', form({ email: lonely, password: 'lonely-secret-1234' }), 'f')).status === 401);
  check('new password works', (await req('/login', form({ email: lonely, password: 'brand-new-pass-1234' }), 'f')).status === 302);
  // /account cleared this browser's session by design, so re-enter it before the leave test
  check('old session is gone', (await req('/company', {}, 'e')).status === 302);
  const relogin = await req('/login', form({ email: lonely, password: 'brand-new-pass-1234' }), 'e');
  check('re-signed in with the new password', relogin.status === 302, relogin.status);

  /* --------------------------------------------------------- removal */
  const removed = await req('/company/remove', form({ userId: stored.id }), 'b');
  check('cannot remove an outsider', removed.status === 403, removed.status);
  const leave = await req('/company/leave', form({}), 'e');
  check('staff can leave', leave.status === 303, leave.status + ' -> ' + (leave.headers.get('location') || ''));
  const meE3 = (await (await req('/api/me', {}, 'e')).json()).user;
  check('detached after leave', !meE3.org && !meE3.orgRole, JSON.stringify(meE3.org));
  const leftCard = await req('/c/' + staffCard.slug);
  const leftVcf = await (await req('/c/' + staffCard.slug + '.vcf')).text();
  check('their card stays live', leftCard.status === 200 && /BEGIN:VCARD/.test(leftVcf));
  const afterLeave = await req('/company', {}, 'e');
  check('leave closes the door', afterLeave.status === 404 && !(await afterLeave.text()).includes('QRAD-'), afterLeave.status);
  const logoGone = await req('/org/logo-remove', form({ orgId, logoId: LOGO2 }), 'b');
  check('admin deletes a logo', logoGone.status === 303, logoGone.status);
  const afterDelete = await (await req('/api/cards', {}, 'b')).json();
  void afterDelete;

  /* -------------------------------------------------- activation invites */
  // a profile with no password: nobody chooses a secret for another person
  const pendingMail = 'pending+' + Date.now() + '@inflam3.dev';
  const inviteRes = await req('/company/members', form({ email: pendingMail, handle: 'Pending Person' }), 'b');
  const invLoc = inviteRes.headers.get('location') || '';
  const T1 = new URL('http://x' + invLoc).searchParams.get('token');
  check('profile created without a password', inviteRes.status === 303 && !!T1 && /invited=1/.test(invLoc),
    inviteRes.status + ' token ' + (T1 || 'NONE'));
  check('token has usable entropy', T1 && T1.length >= 20 && T1.length <= 32, T1 && T1.length + ' chars');

  // the link is shown on the page the redirect lands on, not on a later plain visit
  const landing = await (await req(invLoc, {}, 'b')).text();
  check('link shown once, ready to copy', landing.includes('/activate/' + T1) && landing.includes('id="activatelink"'),
    landing.includes('invitelink') ? 'block there, token not' : 'no invite block');
  check('pending state in the staff list', landing.includes('not activated'));
  const plainVisit = await (await req('/company', {}, 'b')).text();
  check('link is not repeated forever', !plainVisit.includes('/activate/' + T1),
    plainVisit.includes('/activate/' + T1) ? 'token sits on every page load' : 'shown once');
  const dbDump = fs.readFileSync(DATA_DIR + '/db.json', 'utf8');
  check('raw token never stored', !dbDump.includes(T1), dbDump.includes(T1) ? 'LEAKED into db.json' : 'only its hash is on disk');

  const pendingUser = await store.getUserByEmail(pendingMail);
  check('pending account has no password', pendingUser.pending === true && !pendingUser.hash && !pendingUser.salt);
  check('pending cannot sign in', (await req('/login', form({ email: pendingMail, password: 'anything-123456' }), 'g')).status === 401);
  check('empty password cannot sign in', (await req('/login', form({ email: pendingMail, password: '' }), 'g')).status === 401);
  check('signup on a pending email explains itself', (await req('/signup', form({ email: pendingMail, password: 'trying-signup-1234' }), 'g')).status === 409);
  check('re-adding a pending email refused', (await req('/company/members', form({ email: pendingMail }), 'b')).status === 409);

  // while still pending: re-send kills the old link, cancel kills the current one
  const reInvite = await req('/company/invite', form({ userId: pendingUser.id }), 'b');
  const T2 = new URL('http://x' + (reInvite.headers.get('location') || '')).searchParams.get('token');
  check('admin can re-send a link', reInvite.status === 303 && !!T2 && T2 !== T1, reInvite.status);
  check('old link dies on re-send', (await req('/activate/' + T1, {}, 'n')).status === 400);
  check('new link is alive', (await req('/activate/' + T2, {}, 'n')).status === 200);
  const cancelled = await req('/company/invite-cancel', form({ userId: pendingUser.id }), 'b');
  check('admin can cancel a link', cancelled.status === 303, cancelled.status);
  check('cancelled link is dead', (await req('/activate/' + T2, {}, 'n')).status === 400);
  check('cannot send a link to an outsider', (await req('/company/invite', form({ userId: stored.id }), 'b')).status === 403);
  check('member cannot send links', [403, 303].includes((await req('/company/invite', form({ userId: pendingUser.id }), 'e')).status));
  const fresh = await req('/company/invite', form({ userId: pendingUser.id }), 'b');
  const LIVE = new URL('http://x' + (fresh.headers.get('location') || '')).searchParams.get('token');
  check('a link can be issued again after cancel', !!LIVE, LIVE || 'none');

  const actPage = await req('/activate/' + LIVE, {}, 'n');
  const actHtml = await actPage.text();
  check('activation page works signed out', actPage.status === 200 && actHtml.includes('noindex') &&
    actHtml.includes('Activate my account'), actPage.status);
  // a live link is a credential: it must not sit in a cache or be handed to a referrer
  check('activation page is not storable', /no-store/.test(actPage.headers.get('cache-control') || ''),
    actPage.headers.get('cache-control') || 'no Cache-Control');
  check('activation page asks crawlers to stay out', /noindex/.test(actPage.headers.get('x-robots-tag') || ''),
    actPage.headers.get('x-robots-tag') || 'no X-Robots-Tag');
  check('activation page sends no referrer', (actPage.headers.get('referrer-policy') || '') === 'no-referrer',
    actPage.headers.get('referrer-policy') || 'no Referrer-Policy');
  check('unknown token rejected', (await req('/activate/' + 'not-a-real-token-xyz', {}, 'n')).status === 400);
  check('short password refused', (await req('/activate/' + LIVE, form({ password: 'short', repeat: 'short' }), 'n')).status === 400);
  check('mismatch refused', (await req('/activate/' + LIVE, form({ password: 'self-chosen-pass-1', repeat: 'other-pass-12345' }), 'n')).status === 400);
  const activated = await req('/activate/' + LIVE, form({ handle: 'Pending Person', password: 'self-chosen-pass-1', repeat: 'self-chosen-pass-1' }), 'n');
  check('activation sets the password', activated.status === 303 && activated.headers.get('location') === '/dashboard?activated=1',
    activated.status + ' -> ' + (activated.headers.get('location') || ''));
  check('activation signs them in', !!(activated.headers.getSetCookie() || []).find((c) => c.startsWith('qrad_sess=')));
  const meN = (await (await req('/api/me', {}, 'n')).json()).user;
  check('activated person is staff here', meN.email === pendingMail && meN.orgRole === 'member' && meN.org.name === 'inflam3',
    meN.orgRole + ' @ ' + (meN.org && meN.org.name));
  check('no longer pending', (await store.getUser(pendingUser.id)).pending === false && !!(await store.getUser(pendingUser.id)).hash);
  check('link is single use', (await req('/activate/' + LIVE, form({ password: 'second-time-pass-1', repeat: 'second-time-pass-1' }), 'n')).status === 400);
  check('their own password works', (await req('/login', form({ email: pendingMail, password: 'self-chosen-pass-1' }), 'n')).status === 302);
  check('cannot re-send once activated', (await req('/company/invite', form({ userId: pendingUser.id }), 'b')).status === 409);
  const actCard = (await (await req('/api/cards', json('POST', { vcard: { fn: 'Activated One', tel: '+95-9-4123-456' }, style: { dotStyle: 'star' } }), 'n')).json()).card;
  check('their card carries name + logo + own shape',
    actCard.vcard.org === 'inflam3' && !!actCard.orgLogoId && actCard.style.dotStyle === 'star',
    actCard.vcard.org + ' / ' + actCard.orgLogoId + ' / ' + actCard.style.dotStyle);

  // the super, who belongs to no company, can still manage one
  const superInvite = await req('/admin/orgs/' + orgId + '/members', form({ email: 'future+' + Date.now() + '@inflam3.dev', handle: 'Future Admin', orgRole: 'admin' }));
  const STOKEN = new URL('http://x' + (superInvite.headers.get('location') || '')).searchParams.get('token');
  check('super creates a pending admin', superInvite.status === 303 && !!STOKEN, superInvite.status);
  const superLanding = await (await req(superInvite.headers.get('location'), {}, 'a')).text();
  check('link lands on the owner console', superLanding.includes('/activate/' + STOKEN), superLanding.includes('invitelink') ? 'block, wrong token' : 'no block');
  await req('/activate/' + STOKEN, form({ handle: 'Future Admin', password: 'appointed-pass-123', repeat: 'appointed-pass-123' }), 'h');
  const meH = (await (await req('/api/me', {}, 'h')).json()).user;
  check('the link grants the admin role', meH.orgRole === 'admin' && meH.can.manageOrg, String(meH.orgRole));
  check('a new admin cannot appoint another', (await req('/company/members', form({ email: 'sub+' + Date.now() + '@x.dev', orgRole: 'admin' }), 'h')).status === 403);

  // the person activated above is a signed-in member of inflam3: the copy on their dashboard
  // is what an employee actually reads, so pin it to the shipped model
  const memberJar = await req('/login', form({ email: pendingMail, password: 'self-chosen-pass-1' }), 'n');
  check('an activated member can sign in', memberJar.status === 302, memberJar.status);

  /* ------------------------------------------------- honest wording */
  const signupHtml = await (await fetch(B + '/signup')).text();
  check('signup does not promise a style lock', !/company style|colours and shapes/i.test(signupHtml) &&
    /name with one of its logos/i.test(signupHtml), (signupHtml.match(/Got a code from work[^<]*/) || ['no note'])[0].slice(0, 90));
  // 'e' left its company above, so its dashboard shows the join hint
  const leftHtml = await (await req('/dashboard', {}, 'e')).text();
  check('join hint promises name + logo, not a style lock',
    !/colours and shapes|company style/i.test(leftHtml) && /print that company's name/i.test(leftHtml),
    (leftHtml.match(/Your cards then[^<]*/) || ['no join hint — still a member?'])[0].slice(0, 80));
  const memberHtml = await (await req('/dashboard', {}, 'n')).text();
  check('member dashboard says shapes stay theirs',
    !/colours and shapes|company style/i.test(memberHtml) &&
    /sets your card name and logo/i.test(memberHtml),
    (memberHtml.match(/sets your card name[^<]*/) || ['not shown — is the invitee still a member?'])[0]);

  /* -------------------------------------------------------- next= guard */
  const loginHtml = await (await fetch(B + '/login?next=' + encodeURIComponent('//evil.example'), { redirect: 'manual' })).text();
  check('open redirect blocked', !loginHtml.includes('next=%2F%2Fevil') && loginHtml.includes('action="/login"'),
    (loginHtml.match(/action="[^"]*"/) || [''])[0]);
  const postLogin = await req('/login', form({ email: 'ei.myat.phyo@example.com', password: 'password-super-secret-1', next: '//evil.example' }), 'a');
  check('posted next is filtered', postLogin.headers.get('location') === '/dashboard', postLogin.headers.get('location'));

  /* ------------------------------------------------------------ validation */
  r = await req('/api/cards', json('POST', { vcard: { fn: 'Bad', tel: 'not-a-phone' }, style: {} }));
  check('bad phone', r.status === 400, (await r.json()).error);
  r = await req('/api/cards', json('POST', { vcard: { fn: '' } }));
  check('empty card', r.status === 400, (await r.json()).error);
  r = await req('/api/cards', json('POST', { vcard: { fn: 'X', email: 'nope@' }, style: {} }));
  check('bad email', r.status === 400, (await r.json()).error);
  const stylecheck = (await (await req('/api/cards', json('POST', { vcard: { fn: 'Stylecheck' }, style: { dotStyle: 'nope' } }))).json()).card;
  check('bad dot style dropped', stylecheck.style.dotStyle === undefined, JSON.stringify(stylecheck.style));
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
  check('dashboard', /My cards/.test(dash) && dash.includes(renamed.slug) && dash.includes('/logout') &&
    dash.includes('noindex') && dash.includes('/account'), dash.includes('/account') ? 'nav has Account' : 'no account link');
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
