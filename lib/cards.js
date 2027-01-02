'use strict';

/**
 * Accounts, saved cards and the public per-contact pages.
 *
 * The QR on a card page encodes the card URL (not the contact data), so editing a
 * card later changes what every already-printed code resolves to — that is the
 * "dynamic" part. A second, offline QR carrying the raw vCard is shown beside it,
 * because a printed code that points at a dead host is worthless.
 *
 *   GET  /signup /login /logout(post) /dashboard
 *   GET|POST        /api/cards
 *   GET|PATCH|DELETE /api/cards/:id
 *   GET  /c/:handle            public card page
 *   GET  /c/:handle.vcf        text/vcard (this is what a phone saves; counted)
 *   GET  /c/:handle/qr.svg|png QR, ?mode=inline for the offline copy
 */

const express = require('express');
const { renderQR, DOT_STYLES, EYE_STYLES, EC_LEVELS } = require('./qr');
const { buildVCard } = require('./vcard');
const { SERVICES, normalizeAll, display } = require('./social');
const { svgToPng, crispSize, crispSvg, hasPngSupport } = require('./png');
const { layout, esc, initials } = require('./views');
const auth = require('./auth');
const store = require('./store');
const { router: orgsRouter, applyBrand, cardLogo } = require('./orgs');

const MAX_LOGO_BYTES = 256 * 1024;
const HEX = /^#[0-9a-fA-F]{3,8}$/;

const VCARD_LIMITS = {
  fn: 120, n: 120, nickname: 80, bday: 40, org: 120, title: 100, role: 100,
  tel: 60, email: 160, url: 300, adr: 240, tz: 60, geo: 60, impp: 120, uid: 120, note: 600,
};

const clampNum = (v, lo, hi, dflt) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
};

function cleanVCard(input = {}) {
  const out = {};
  for (const [k, max] of Object.entries(VCARD_LIMITS)) {
    const v = input[k];
    if (typeof v === 'string' && v.trim()) out[k] = v.replace(/[\r\n]+/g, ' ').trim().slice(0, max);
  }
  // social is validated service-by-service into canonical URLs. An empty object
  // is meaningful (it clears them), so it is kept rather than dropped.
  if (input.social !== undefined) out.social = normalizeAll(input.social) || {};
  if (!out.fn && !out.tel && !out.email) throw Object.assign(new Error('Add at least a name, phone or email.'), { status: 400 });
  if (out.tel && !/^[+\d][\d\s().+-]{4,}$/.test(out.tel)) throw Object.assign(new Error('Phone number looks invalid.'), { status: 400 });
  if (out.email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(out.email)) throw Object.assign(new Error('Email looks invalid.'), { status: 400 });
  return out;
}

/** Style options are whitelisted: a card doc is stored, so it must not smuggle junk. */
function cleanStyle(input = {}) {
  const o = {};
  if (DOT_STYLES.includes(input.dotStyle)) o.dotStyle = input.dotStyle;
  if (EYE_STYLES.includes(input.eyeStyle)) o.eyeStyle = input.eyeStyle;
  if (EC_LEVELS.includes(input.ecLevel)) o.ecLevel = input.ecLevel;
  for (const k of ['fg', 'fg2', 'logoBgColor']) if (typeof input[k] === 'string' && HEX.test(input[k])) o[k] = input[k];
  if (typeof input.bg === 'string' && (input.bg.toLowerCase() === 'transparent' || HEX.test(input.bg))) o.bg = input.bg;
  if (input.gradientAngle !== undefined) o.gradientAngle = clampNum(input.gradientAngle, 0, 360, 45);
  if (input.quietZone !== undefined) o.quietZone = clampNum(input.quietZone, 0, 8, 4);
  if (input.dotScale !== undefined && input.dotScale !== null && input.dotScale !== '') o.dotScale = clampNum(input.dotScale, 0.6, 1.8, 1);
  if (input.bridge !== undefined && input.bridge !== null && input.bridge !== '') o.bridge = clampNum(input.bridge, 0, 0.9, 0);
  // /api/styles tells builders to keep logoSize <= 0.3; a card is meant to be
  // printed, so the stored value is clamped to that window instead of 0.4.
  if (input.logoSize !== undefined) o.logoSize = clampNum(input.logoSize, 0, 0.3, 0.22);
  if (['rounded', 'square', 'circle'].includes(input.logoShape)) o.logoShape = input.logoShape;
  if (input.logoBg !== undefined) o.logoBg = input.logoBg === true || input.logoBg === 'true';
  if (typeof input.logo === 'string' && input.logo) {
    if (!/^data:image\/(png|jpeg|webp|gif);base64,/.test(input.logo)) {
      throw Object.assign(new Error('Logo must be a PNG, JPEG, WebP or GIF data URI.'), { status: 400 });
    }
    if (Math.ceil(input.logo.length * 0.75) > MAX_LOGO_BYTES) {
      throw Object.assign(new Error(`Logo must be under ${Math.round(MAX_LOGO_BYTES / 1024)} KB.`), { status: 400 });
    }
    o.logo = input.logo;
  } else if (input.logo === null) o.logo = null;
  return o;
}

const publicUrl = (req, handle) => {
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  const proto = String(req.headers['x-forwarded-proto'] || (req.secure ? 'https' : 'http')).split(',')[0].trim();
  return `${proto}://${host}/c/${encodeURIComponent(handle)}`;
};

function router() {
  const r = express.Router();
  /** Route handlers are async; an unwrapped rejection would take the process down. */
  const ah = (fn) => (req, res, next) => { Promise.resolve(fn(req, res, next)).catch(next); };
  const { getCard, getCardByHandle, createCard, updateCard, deleteCard, listCards, bumpScans, scans, slugify } = store;

  r.use(auth.session(store));
  r.use(auth.guard);
  r.use(orgsRouter());

  /* ------------------------------------------------------------ accounts */

  const SIGNUP_FIELDS = [
    { label: 'Email', name: 'email', type: 'email', required: true, autocomplete: 'email' },
    { label: 'Name (optional)', name: 'handle', type: 'text', autocomplete: 'name' },
    { label: 'Password (10+ characters)', name: 'password', type: 'password', required: true, autocomplete: 'new-password' },
    { label: 'Company join code (optional)', name: 'code', type: 'text', autocomplete: 'off', placeholder: 'QRAD-7F3K' },
  ];
  const LOGIN_FIELDS = [
    { label: 'Email', name: 'email', type: 'email', required: true, autocomplete: 'email' },
    { label: 'Password', name: 'password', type: 'password', required: true, autocomplete: 'current-password' },
  ];

  const formPage = ({ title, action, fields, user, note = '', error = '', nextParam = '' }) => layout({
    title, user, current: action,
    fields: fields || (action === '/login' ? LOGIN_FIELDS : SIGNUP_FIELDS),
    body: `<div class="panel form">
      <h1>${esc(title)}</h1>
      <p class="sub">${esc(note || '')}</p>
      ${error ? `<p class="msg err">${esc(error)}</p>` : ''}
      <form method="post" action="${action}${action === '/login' && nextParam ? '?next=' + encodeURIComponent(nextParam) : ''}">
        ${(fields || (action === '/login' ? LOGIN_FIELDS : SIGNUP_FIELDS)).map((f) => `<label>${esc(f.label)}</label><input type="${f.type}" name="${f.name}" ${f.required ? 'required' : ''} autocomplete="${f.autocomplete || 'off'}"${f.placeholder ? ` placeholder="${esc(f.placeholder)}"` : ''}>`).join('')}
        <div class="ctl" style="justify-content:flex-start;margin-top:18px">
          <button class="btn" type="submit">${esc(title)}</button>
          <a class="btn ghost" href="${action === '/login' ? '/signup' : '/login'}">${action === '/login' ? 'Create an account' : 'Sign in'}</a>
        </div>
      </form>
    </div>`,
  });

  r.get('/signup', (req, res) => res.send(formPage({
    title: 'Sign up', action: '/signup', user: req.user,
    note: 'An account owns your cards and their edit links. Got a code from work? Put it here and your cards print that company\'s name with one of its logos — the shapes and colours stay yours.',
  })));

  r.get('/login', (req, res) => res.send(formPage({
    title: 'Sign in', action: '/login', user: req.user,
    note: req.query.saved ? 'Password changed — sign in with the new one.' : 'Sessions last 30 days in this browser.',
    nextParam: auth.safeNext(req.query.next) || '',
  })));

  r.post('/signup', ah(async (req, res, next) => {
    try {
      const email = String(req.body.email || '').trim();
      const password = String(req.body.password || '');
      if (!auth.validEmail(email)) return res.status(400).send(formPage({ title: 'Sign up', action: '/signup', note: '', error: 'That email address does not look right.' }));
      if (!auth.validPassword(password)) return res.status(400).send(formPage({ title: 'Sign up', action: '/signup', note: '', error: 'Pick a password of at least 10 characters.' }));
      const { salt, hash } = auth.hashPassword(password);
      // first account ever created owns the platform (see QRAD_SUPER_EMAIL)
      const role = await auth.nextUserRole(store, email);
      const user = await store.createUser({ email, handle: String(req.body.handle || '').slice(0, 80), salt, hash, role });
      auth.setSession(res, req, user.id);

      const code = String(req.body.code || '').trim();
      if (!code) return res.redirect('/dashboard');
      const org = await store.getOrgByCode(code);
      if (!org) {
        // The account exists now; sending them back to "sign up" would be a lie.
        return res.status(404).send(layout({
          title: 'Account created', user: { ...user, role },
          body: `<div class="panel form"><h1>Your account is ready</h1>
            <p class="msg err">That join code is not in use — it may have been rotated. Your account works, it is just not attached to a company yet.</p>
            <form method="post" action="/join"><label>Try another code</label>
              <input type="text" name="code" placeholder="QRAD-7F3K" autocomplete="off">
              <div class="ctl" style="margin-top:12px"><button class="btn" type="submit">Join company</button>
              <a class="btn ghost" href="/dashboard">Skip for now</a></div></form></div>`,
        }));
      }
      await store.joinOrg(user.id, org.id);
      res.redirect('/company?joined=1');
    } catch (err) {
      if (err.status === 409) {
        // A pending profile cannot sign in — it has no password — so the usual
        // "try signing in" advice would be a dead end. Signup already discloses that the
        // email exists, so naming the pending state here leaks nothing new.
        const clash = await store.getUserByEmail(String(req.body.email || '').trim().toLowerCase());
        return res.status(409).send(formPage({ title: 'Sign up', action: '/signup', note: '',
          error: clash && clash.pending
            ? 'A profile already exists for that email but has not been activated. Use the link your admin sent — if it has expired, ask them to send a new one from the staff list.'
            : 'That email is already registered. Try signing in.' }));
      }
      next(err);
    }
  }));

  r.post('/login', ah(async (req, res, next) => {
    const ip = req.ip;
    try {
      const nextParam = auth.safeNext(req.body.next || req.query.next) || '';
      if (!auth.allowLogin(ip)) return res.status(429).send(formPage({ title: 'Sign in', action: '/login', note: '', error: 'Too many failed attempts — wait a few minutes.', nextParam }));
      const email = String(req.body.email || '').trim();
      const user = await store.getUserByEmail(email);
      // Verify against a dummy hash when the account is missing, so a wrong email
      // and a wrong password take the same time.
      const ok = user ? auth.verifyPassword(String(req.body.password || ''), user.salt, user.hash)
                      : auth.verifyPassword(String(req.body.password || ''), 'AAAAAAAAAAAAAAAAAAAAAAAA', 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA');
      auth.noteLoginResult(ip, ok);
      if (!ok) return res.status(401).send(formPage({ title: 'Sign in', action: '/login', note: '', error: 'Email or password is wrong.', nextParam }));
      auth.setSession(res, req, user.id);
      // ?next= is filtered through safeNext, so it can only ever be a path on this app
      res.redirect(auth.safeNext(req.body.next || req.query.next) || '/dashboard');
    } catch (err) { next(err); }
  }));

  r.post('/logout', (req, res) => { auth.clearSession(res, req); res.redirect('/'); });

  /* ------------------------------------------------------------- account */

  /**
   * Sign-in details for the signed-in person. This exists because a company admin can
   * create a staff profile with a temporary password — without a way to change it, that
   * password would be shared knowledge forever, which is not an account, it is a login.
   */
  const accountPage = ({ user, note = '', error = '' }) => layout({
    title: 'Account', user, noindex: true,
    body: `<div class="panel form">
      <h1>Account</h1>
      <p class="sub">Signed in as <b>${esc(user.email)}</b>. Your email is the sign-in name and cannot be changed here.</p>
      ${note ? `<p class="msg ok">${esc(note)}</p>` : ''}
      ${error ? `<p class="msg err">${esc(error)}</p>` : ''}
      <form method="post" action="/account">
        <label>Display name</label><input type="text" name="handle" maxlength="80" value="${esc(user.handle || '')}" autocomplete="name">
        <label>Current password</label><input type="password" name="current" required autocomplete="current-password">
        <label>New password <span class="mut">— at least 10 characters</span></label>
        <input type="password" name="password" minlength="10" maxlength="200" required autocomplete="new-password">
        <label>Repeat the new password</label><input type="password" name="repeat" required autocomplete="new-password">
        <div class="ctl" style="justify-content:flex-start;margin-top:18px"><button class="btn" type="submit">Save</button></div>
        <p class="hint">Changing the password signs this browser out, so you can prove the new one works.</p>
      </form>
    </div>`,
  });

  r.get('/account', auth.requireUserPage, ah(async (req, res) => {
    res.send(accountPage({ user: req.user, note: req.query.saved ? 'Password changed. Sign in again with the new one.' : '' }));
  }));

  r.post('/account', auth.requireUser, ah(async (req, res, next) => {
    try {
      const user = await store.getUser(req.user.id);
      const current = String(req.body.current || '');
      const fresh = String(req.body.password || '');
      const repeat = String(req.body.repeat || '');
      if (!user || !auth.verifyPassword(current, user.salt, user.hash)) {
        return res.status(401).send(accountPage({ user: req.user, error: 'That current password is not right.' }));
      }
      if (!auth.validPassword(fresh)) return res.status(400).send(accountPage({ user: req.user, error: 'The new password needs at least 10 characters.' }));
      if (fresh !== repeat) return res.status(400).send(accountPage({ user: req.user, error: 'The two new passwords do not match.' }));
      const { salt, hash } = auth.hashPassword(fresh);
      await store.updateUser(user.id, { salt, hash, handle: String(req.body.handle || '').trim().slice(0, 80) });
      // clear the session on purpose: a password change is exactly the moment you
      // want every open tab to prove it knows the new one
      auth.clearSession(res, req);
      res.redirect(303, '/login?saved=1');
    } catch (err) { next(err); }
  }));

  /* ----------------------------------------------------------- dashboard */

  r.get('/dashboard', ah(async (req, res, next) => {
    if (!req.user) return res.redirect('/login');
    try {
      const cards = await listCards(req.user.id);
      const org = req.user.orgId ? await store.getOrg(req.user.orgId) : null;
      const welcome = req.query.activated
        ? '<p class="msg ok">Your account is active. Your card will show ' +
          (org ? esc(org.name) + ' and one of its logos' : 'your own details') + ' — everything else is yours to style.</p>'
        : req.query.left ? '<p class="msg ok">You left that company. Your cards are now personal ones.</p>' : '';
      const companyLine = org
        ? `<div class="who-row"><span class="tag${req.user.orgRole === 'admin' ? ' admin' : ''}">${esc(org.name)} · ${req.user.orgRole === 'admin' ? 'admin' : 'staff'}</span>
             <a class="btn ghost sm" href="/company">Company settings</a>
             ${org.brandLock && (org.logos || []).length
               ? `<span class="mut">${esc(org.name)} sets your card name and logo; shapes and colours are yours.</span>`
               : (org.logos || []).length ? `<span class="mut">Pick a company logo, or use your own.</span>` : ''}</div>`
        : `<div class="who-row panel join"><form method="post" action="/join">
             <label>Joining a company?</label><input type="text" name="code" placeholder="QRAD-7F3K" autocomplete="off">
             <button class="btn sm" type="submit">Use code</button>
             <span class="mut">Your cards then print that company's name and use its logo. Shapes and colours stay yours.</span></form></div>`;
      const body = cards.length
        ? `<div class="cards">${(await Promise.all(cards.map(async (c) => {
            const url = publicUrl(req, c.slug);
            const n = (await scans(c.id)) || 0;
            return `<div class="mincard">
              <h3>${esc((c.vcard && c.vcard.fn) || c.slug)}</h3>
              <p class="url">${esc(url)}</p>
              <div class="stats"><span class="stat"><b>${n}</b> contact saves</span>
                <span class="stat">${esc((c.style && c.style.dotStyle) || 'square')} / ${esc((c.style && c.style.eyeStyle) || 'square')}</span></div>
              <div class="acts">
                <a class="btn sm" href="/c/${esc(c.slug)}">Open card</a>
                <a class="btn ghost sm" href="/?card=${esc(c.id)}">Edit card</a>
                <form method="post" action="/c/${esc(c.slug)}/delete" onsubmit="return confirm('Delete this card? Printed codes will stop working.')">
                  <button class="btn sm danger" type="submit">Delete</button>
                </form>
              </div></div>`;
          }))).join('')}</div>`
        : '<div class="panel"><h2>No cards yet</h2><p class="sub">Build a card on the <a href="/">builder</a> and press <b>Save as card</b> to get a shareable link.</p></div>';

      res.send(layout({
        title: 'My cards', user: req.user, current: '/dashboard', noindex: true,
        body: `<h1>My cards</h1>${welcome}<p class="sub">Signed in as ${esc(req.user.email)} · ${cards.length} card${cards.length === 1 ? '' : 's'}. Edit the card and every printed code follows it.</p>
        ${companyLine}${body}`,
      }));
    } catch (err) { next(err); }
  }));

  /* ---------------------------------------------------------- card JSON */

  // The builder page asks who is signed in so it can show the right controls.
  /** The stored doc plus the URLs and counters an owner-facing client needs. */
  const shape = async (req, card) => {
    const url = publicUrl(req, card.slug);
    return {
      ...card,
      url,
      vcfUrl: `${url}.vcf`,
      qrUrl: `${url}/qr.svg`,
      offlineQrUrl: `${url}/qr.svg?mode=inline`,
      scans: (await scans(card.id)) || 0,
      pngSupported: hasPngSupport(),
    };
  };

  r.get('/api/me', ah(async (req, res, next) => {
    if (!req.user) return res.json({ user: null });
    try {
      const org = req.user.orgId ? await store.getOrg(req.user.orgId) : null;
      res.json({
        user: {
          email: req.user.email, handle: req.user.handle, role: req.user.role || 'user',
          orgRole: req.user.orgRole || null,
          // the builder needs the logo list to offer it as a choice; it does NOT get a
          // style, because the company no longer owns shapes or colours. Logos are served
          // as images by id rather than inlined here, so this stays a few hundred bytes.
          org: org ? {
            id: org.id, name: org.name, slug: org.slug,
            requireLogo: !!(org.brandLock && store.orgLogos(org).length),
            logos: store.orgLogos(org).map((l) => ({ id: l.id, label: l.label, url: `/org/${org.id}/logo/${l.id}`, bytes: l.bytes })),
          } : null,
          can: { manageOrg: auth.canManageOrg(req.user, req.user.orgId), platform: req.user.role === 'super' },
        },
      });
    } catch (err) { next(err); }
  }));

  r.get('/api/cards/:id', auth.requireUser, ah(async (req, res, next) => {
    try {
      const card = await store.getCard(req.params.id);
      // 404 rather than 403: do not confirm that someone else's id exists.
      if (!card || card.ownerId !== req.user.id) return res.status(404).json({ error: 'Card not found.' });
      res.json({ card: await shape(req, card) });
    } catch (err) { next(err); }
  }));

  r.get('/api/cards', auth.requireUser, ah(async (req, res, next) => {
    const cards = await listCards(req.user.id);
    res.json({ cards: await Promise.all(cards.map((c) => shape(req, c))), total: cards.length });
  }));

  r.post('/api/cards', auth.requireUser, ah(async (req, res, next) => {
    try {
      let vcard = cleanVCard(req.body.vcard || {});
      let style = cleanStyle(req.body.style || req.body || {});
      const org = req.user.orgId ? await store.getOrg(req.user.orgId) : null;
      const applied = applyBrand(org, vcard, style, { creating: true, orgLogoId: req.body.orgLogoId });
      if (applied.error) throw Object.assign(new Error(applied.error), { status: 400 });
      ({ vcard, style } = applied);
      const card = await createCard({
        ownerId: req.user.id,
        orgId: org ? org.id : null,
        // which company logo sits in the middle, resolved at render time so a fixed
        // mark reaches existing cards; null when the card carries its own upload
        orgLogoId: applied.orgLogoId,
        slug: req.body.slug ? slugify(req.body.slug) : slugify(vcard.fn || 'card'),
        vcard, style,
      });
      res.status(201).json({ card: await shape(req, card) });
    } catch (err) { next(err); }
  }));

  r.patch('/api/cards/:id', auth.requireUser, ah(async (req, res, next) => {
    try {
      const existing = await getCard(req.params.id);
      if (!existing) return res.status(404).json({ error: 'No such card.' });
      if (existing.ownerId !== req.user.id) return res.status(403).json({ error: 'Not your card.' });
      let style = cleanStyle(req.body.style || req.body || {});
      let vcard = req.body.vcard ? cleanVCard({ ...(existing.vcard || {}), ...req.body.vcard }) : null;
      // Validate the *merged* document: a patch that clears one field (say the
      // social map) must not fail for want of a name the card already has.
      // A locked company brand is then stamped over the result, so staff cannot
      // save their own colours no matter which route they take.
      // The company owns the ORG line and the mark; the person owns everything else.
      // `creating: false` on purpose: a patch must not conjure a logo the owner never
      // chose, it may only honour one they picked now or earlier.
      let orgLogoId = existing.orgLogoId || null;
      if (req.user.orgId) {
        const org = await store.getOrg(req.user.orgId);
        if (org) {
          const applied = applyBrand(org, vcard || existing.vcard || {}, style, {
            creating: false,
            orgLogoId: req.body.orgLogoId !== undefined ? req.body.orgLogoId : orgLogoId,
          });
          if (applied.error) throw Object.assign(new Error(applied.error), { status: 400 });
          style = applied.style;
          orgLogoId = applied.orgLogoId;
          if (vcard) vcard = applied.vcard;
        }
      } else if (req.body.orgLogoId !== undefined) {
        orgLogoId = null;   // a personal card has no company logo to reference
      }
      const patch = { style, orgLogoId };
      if (vcard) patch.vcard = vcard;
      if (req.body.slug) patch.slug = slugify(req.body.slug);
      res.json({ card: await shape(req, await updateCard(existing.id, patch)) });
    } catch (err) { next(err); }
  }));

  r.delete('/api/cards/:id', auth.requireUser, ah(async (req, res, next) => {
    try {
      const existing = await getCard(req.params.id);
      if (!existing) return res.status(404).json({ error: 'No such card.' });
      if (existing.ownerId !== req.user.id) return res.status(403).json({ error: 'Not your card.' });
      await deleteCard(existing.id);
      res.json({ ok: true });
    } catch (err) { next(err); }
  }));

  /* ------------------------------------------------------- public pages */

  /** Social links become ordinary rows — the values are already validated URLs. */
  const socialRows = (social) => {
    if (!social) return [];
    return SERVICES
      .filter((svc) => social[svc.key])
      .map((svc) => [svc.label, social[svc.key], display(social[svc.key]), 'me noopener noreferrer']);
  };

  const load = async (handle) => (await getCardByHandle(handle)) || (await getCard(handle));

  async function renderQr(req, res, card, mode, format, size) {
    const vcf = buildVCard(card.vcard);
    const payload = mode === 'inline' ? vcf : publicUrl(req, card.slug);
    // A card that references a company logo resolves it here, at render time, so a
    // clearer mark reaches every live card without anyone re-saving. card.style.logo is
    // still honoured for personal cards — the company mark simply wins.
    const org = card.orgLogoId && card.orgId ? await store.getOrg(card.orgId) : null;
    const logo = cardLogo(card, org);
    const { svg } = renderQR(payload, {
      ...card.style, logo, size,
      ecLevel: card.style.ecLevel || (logo ? 'H' : 'Q'),
      quietZone: card.style.quietZone ?? 4,
    });
    if (format === 'png') {
      if (!hasPngSupport()) return res.status(415).json({ error: 'PNG needs @resvg/resvg-js; use /qr.svg (works everywhere, scales forever).' });
      res.set('X-QR-Rendered-Size', String(crispSize(svg, size)));
      return res.type('image/png').send(svgToPng(svg, size));
    }
    res.set('X-QR-Rendered-Size', String(crispSize(svg, size)));
    res.type('image/svg+xml').send(crispSvg(svg, size));
  }

  r.get('/c/:handle/qr.svg', ah(async (req, res, next) => {
    try {
      const card = await load(req.params.handle);
      if (!card) return res.status(404).type('svg').send('<svg xmlns="http://www.w3.org/2000/svg"/>');
      const fmt = req.query.format === 'png' ? 'png' : 'svg';
      await renderQr(req, res, card, req.query.mode, fmt, clampNum(req.query.size, 128, fmt === 'png' ? 2400 : 1600, fmt === 'png' ? 1024 : 520));
    } catch (err) { next(err); }
  }));

  r.get('/c/:handle/qr.png', ah(async (req, res, next) => {
    try {
      const card = await load(req.params.handle);
      if (!card) return res.status(404).json({ error: 'No such card.' });
      await renderQr(req, res, card, req.query.mode, 'png', clampNum(req.query.size, 128, 2400, 1024));
    } catch (err) { next(err); }
  }));

  // The endpoint a phone actually hits. Correct MIME type is what turns a scan
  // into an "Add Contact" sheet instead of a screen full of text.
  r.get('/c/:handle.vcf', ah(async (req, res, next) => {
    try {
      const card = await load(req.params.handle);
      if (!card) return res.status(404).type('text/plain').send('No such card');
      await bumpScans(card.id);
      res.set('Content-Disposition', `inline; filename="${card.slug}.vcf"`);
      res.set('Cache-Control', 'no-store');
      res.type('text/vcard; charset=utf-8').send(buildVCard(card.vcard));
    } catch (err) { next(err); }
  }));

  r.post('/c/:handle/delete', auth.requireUser, ah(async (req, res, next) => {
    try {
      const card = await load(req.params.handle);
      if (!card) return res.status(404).send('No such card');
      if (card.ownerId !== req.user.id) return res.status(403).send('Not your card');
      await deleteCard(card.id);
      res.redirect('/dashboard');
    } catch (err) { next(err); }
  }));

  r.get('/c/:handle', ah(async (req, res, next) => {
    try {
      const card = await load(req.params.handle);
      // A renamed card is still reachable through the handle that was printed:
      // send the browser to the current one instead of serving a second copy.
      if (card && req.params.handle !== card.slug) {
        const qi = req.originalUrl.indexOf('?');
        return res.redirect(301, `/c/${card.slug}${qi === -1 ? '' : req.originalUrl.slice(qi)}`);
      }
      if (!card) {
        return res.status(404).send(layout({
          title: 'Card not found', user: req.user,
          body: '<div class="panel"><h1>No card here</h1><p class="sub">This handle was never saved, or the card was deleted. <a href="/">Build a new one</a>.</p></div>',
        }));
      }
      const v = card.vcard || {};
      const url = publicUrl(req, card.slug);
      const n = (await scans(card.id)) || 0;
      const mine = req.user && req.user.id === card.ownerId;
      const rows = [
        v.tel && ['Phone', `tel:${v.tel.replace(/[^\d+]/g, '')}`, v.tel],
        v.email && ['Email', `mailto:${v.email}`, v.email],
        v.org && ['Company', null, v.org],
        v.title && ['Title', null, v.title],
        v.url && ['Website', /^https?:/.test(v.url) ? v.url : `https://${v.url}`, v.url.replace(/^https?:\/\//, '')],
        ...socialRows(v.social),
        v.bday && ['Birthday', null, v.bday],
        v.adr && ['Address', null, v.adr],
      ].filter(Boolean);

      res.set('Cache-Control', 'no-store');
      res.send(layout({
        title: `${v.fn || card.slug} — contact card`,
        user: req.user, noindex: true,
        description: v.fn ? `${v.fn}${v.org ? ' at ' + v.org : ''} — contact card` : 'Contact card',
        body: `<div class="cardwrap">
  <div class="panel">
    <div class="idcard">
      <div class="avatar">${esc(initials(v.fn))}</div>
      <div><h1>${esc(v.fn || card.slug)}</h1>
        <p class="role">${esc([v.title, v.org].filter(Boolean).join(' · '))}</p></div>
    </div>
    ${rows.length ? `<div class="rows">${rows.map(([k, href, txt, rel]) =>
      href ? `<a href="${esc(href)}"${rel ? ` rel="${rel}"` : ''}><span class="k">${esc(k)}</span><span>${esc(txt)}</span></a>`
           : `<div class="plain"><span class="k">${esc(k)}</span><span>${esc(txt)}</span></div>`).join('')}</div>` : ''}
    ${v.note ? `<p class="note">${esc(v.note)}</p>` : ''}
    ${mine ? `<div class="ctl" style="justify-content:flex-start"><a class="btn ghost sm" href="/dashboard">Manage this card</a></div>` : ''}
    ${n ? `<div class="stats"><span class="stat"><b>${n}</b> contact saves from this link</span></div>` : ''}
  </div>

  <aside class="panel qrpanel">
    <h2>Scan to save</h2>
    <img src="/c/${esc(card.slug)}/qr.svg?size=520" alt="QR code for ${esc(v.fn || card.slug)}">
    <div class="ctl">
      <a class="btn sm" href="/c/${esc(card.slug)}.vcf">Save contact</a>
      <a class="btn ghost sm" href="/c/${esc(card.slug)}/qr.svg" download="${esc(card.slug)}.svg">SVG</a>
      ${hasPngSupport() ? `<a class="btn ghost sm" href="/c/${esc(card.slug)}/qr.png?size=1024" download="${esc(card.slug)}.png">PNG</a>` : ''}
    </div>
    <p class="foot-note">This code points at <b>${esc(url)}</b> — change the card any time and printed codes follow it.</p>
    <details>
      <summary>Offline copy (encodes the contact itself)</summary>
      <img src="/c/${esc(card.slug)}/qr.svg?mode=inline&amp;size=360" alt="Offline vCard QR" style="margin-top:8px">
      <p class="foot-note">No server needed, but frozen: it holds today’s details, not future edits.</p>
    </details>
  </aside>
</div>`,
      }));
    } catch (err) { next(err); }
  }));

  return r;
}

module.exports = { router, cleanVCard, cleanStyle };
