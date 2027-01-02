'use strict';

/**
 * Companies: a super admin creates one, a company admin runs it, staff join with a code.
 *
 *   super admin  — platform owner (QRAD_SUPER_EMAIL, or the first account ever created).
 *                  Creates companies and grants the admin role to a staff member.
 *   admin        — one person per company (more allowed): rotates the join code, edits the
 *                  brand, removes members. Cannot grant admin to anyone — that stays with
 *                  the super admin, so a compromised staff account cannot grow itself.
 *   member       — signs up with the company code, edits only their own cards.
 *
 * A member's card inherits the company brand. When the company has brandLock on (default)
 * the brand fields are overwritten on every save, so 40 staff cannot drift into 40 shades of
 * the logo colour; with it off the brand is only a starting point.
 */

const express = require('express');
const store = require('./store');
const auth = require('./auth');
const { layout, esc } = require('./views');
const { renderQR, DOT_STYLES, EYE_STYLES, EC_LEVELS } = require('./qr');

const HEX = /^#[0-9a-fA-F]{3,8}$/;
const MAX_LOGO_BYTES = 256 * 1024;

/**
 * Style keys a company owns. Contact data (name, phone, socials) is never brand —
 * an admin can set what the code looks like, not who a person is.
 */
const BRAND_KEYS = ['dotStyle', 'eyeStyle', 'ecLevel', 'fg', 'fg2', 'bg', 'gradientAngle',
  'logo', 'logoSize', 'logoBg', 'logoShape', 'transparent'];

const clampNum = (v, lo, hi, dflt) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
};

/** Validate a brand the same way a card style is validated — nothing unlisted survives. */
function brandFrom(input = {}) {
  const o = {};
  if (DOT_STYLES.includes(input.dotStyle)) o.dotStyle = input.dotStyle;
  if (EYE_STYLES.includes(input.eyeStyle)) o.eyeStyle = input.eyeStyle;
  if (EC_LEVELS.includes(input.ecLevel)) o.ecLevel = input.ecLevel;
  for (const k of ['fg', 'fg2', 'logoBgColor']) if (typeof input[k] === 'string' && HEX.test(input[k])) o[k] = input[k];
  if (typeof input.bg === 'string' && (input.bg.toLowerCase() === 'transparent' || HEX.test(input.bg))) o.bg = input.bg;
  if (input.gradientAngle !== undefined && input.gradientAngle !== '') o.gradientAngle = clampNum(input.gradientAngle, 0, 360, 45);
  if (input.logoSize !== undefined && input.logoSize !== '') o.logoSize = clampNum(input.logoSize, 0, 0.3, 0.22);
  if (['rounded', 'square', 'circle'].includes(input.logoShape)) o.logoShape = input.logoShape;
  if (input.logoBg !== undefined) o.logoBg = input.logoBg === true || input.logoBg === 'true' || input.logoBg === 'on';
  if (input.transparent !== undefined) o.transparent = input.transparent === true || input.transparent === 'true' || input.transparent === 'on';
  if (typeof input.logo === 'string' && input.logo.startsWith('data:image/')) {
    if (/^data:image\/(png|jpeg|webp|gif);base64,/.test(input.logo) && Math.ceil(input.logo.length * 0.75) <= MAX_LOGO_BYTES) o.logo = input.logo;
    else throw Object.assign(new Error('Logo must be a PNG, JPEG, WebP or GIF data URI under 256 KB.'), { status: 400 });
  } else if (input.logo === null || input.logo === '') o.logo = null;
  return o;
}

/**
 * Apply a company brand to a card. `creating` matters: with the lock off, the brand is a
 * starting point at creation and nothing afterwards, so an existing card is never quietly
 * restyled behind its owner's back.
 */
function applyBrand(org, vcard = {}, style = {}, { creating = false } = {}) {
  if (!org) return { vcard, style };
  const brand = org.brand || {};
  const v = { ...vcard };
  let st = { ...style };
  if (org.brandLock) {
    if (org.name) v.org = String(org.name).slice(0, 120);
    st = { ...st, ...pick(brand, BRAND_KEYS) };
    if (st.logo === null) delete st.logo;
  } else if (creating) {
    if (!v.org && org.name) v.org = String(org.name).slice(0, 120);
    for (const k of BRAND_KEYS) if (brand[k] != null && st[k] == null) st[k] = brand[k];
  }
  return { vcard: v, style: st };
}

const pick = (obj, keys) => Object.fromEntries(keys.filter((k) => obj[k] !== undefined).map((k) => [k, obj[k]]));

/* ---------------------------------------------------------------- views */

const DOT_CROP = '11,11,8';
const EYE_CROP = '2,2,11';

function tileGrid(kind, list, current, brand) {
  const ink = HEX.test(brand.fg || '') ? brand.fg.slice(1) : '16213e';
  const crop = kind === 'dot' ? DOT_CROP : EYE_CROP;
  return `<div class="tiles">${list.map((v) => {
    const q = new URLSearchParams({ payload: 'QRAD BRAND 0123', size: '300', quietZone: '3', format: 'svg', fg: '#' + ink });
    if (kind === 'dot') { q.set('dotStyle', v); q.set('eyeStyle', brand.eyeStyle || 'rounded'); }
    else { q.set('eyeStyle', v); q.set('dotStyle', brand.dotStyle || 'rounded'); }
    q.set('crop', crop);
    return `<label class="tile${v === current ? ' on' : ''}"><input type="radio" name="${kind}Style" value="${esc(v)}"${v === current ? ' checked' : ''}>` +
      `<img loading="lazy" alt="${esc(v)}" src="/api/qr?${q.toString()}"><span>${esc(v)}</span></label>`;
  }).join('')}</div>`;
}

/** The brand rendered live, server-side, so the admin sees the code they are about to ship. */
function brandPreview(org) {
  const b = { ...(org.brand || {}), size: 300, quietZone: 4, ecLevel: (org.brand && org.brand.ecLevel) || 'Q' };
  try {
    const { svg } = renderQR(`https://example.com/c/${org.slug}-card`, b);
    return svg.replace('<svg ', '<svg class="bq" ');
  } catch (e) {
    return `<p class="msg err">Preview could not be rendered: ${esc(e.message || String(e))}</p>`;
  }
}

function orgPage({ req, org, memberView = false, note = '', error = '' }) {
  const user = req.user;
  const canManage = auth.canManageOrg(user, org.id);
  const members = org._members || [];
  const b = org.brand || {};
  const cardsOf = org._cards || [];

  const codeBox = canManage
    ? `<div class="codebox">
        <div><label>Join code — share it internally</label><p class="code" id="joincode">${esc(org.code)}</p></div>
        <form method="post" action="${memberView ? '/company/rotate' : `/admin/orgs/${org.id}/rotate`}"
              onsubmit="return confirm('Rotate the code? Anyone holding ${esc(org.code)} will not be able to join with it.')">
          <button class="btn ghost sm" type="submit">New code</button>
        </form>
      </div>
      <button class="btn ghost sm" type="button" onclick="navigator.clipboard&&this.replaceWith(Object.assign(document.createElement('span'),{textContent:'Copied'}),navigator.clipboard.writeText('${esc(org.code)}'))">Copy</button>`
    : `<p class="sub">Ask your company admin for the join code.</p>`;

  const rows = members.map((m) => `<tr>
      <td><b>${esc(m.handle || m.email)}</b><br><span class="mut">${esc(m.email)}</span></td>
      <td>${m.orgRole === 'admin' ? '<span class="tag admin">admin</span>' : '<span class="tag">member</span>'}${m.id === user.id ? ' <span class="mut">you</span>' : ''}</td>
      <td class="num">${(org._cardCounts || {})[m.id] || 0}</td>
      <td class="acts">
        ${!memberView && canManage && m.orgRole !== 'admin'
          ? `<form method="post" action="/admin/orgs/${org.id}/grant"><input type="hidden" name="userId" value="${esc(m.id)}"><button class="btn ghost sm" type="submit">Make admin</button></form>` : ''}
        ${!memberView && canManage && m.orgRole === 'admin' && user.role === 'super'
          ? `<form method="post" action="/admin/orgs/${org.id}/demote"><input type="hidden" name="userId" value="${esc(m.id)}"><button class="btn ghost sm" type="submit">Revoke admin</button></form>` : ''}
        ${canManage && m.id !== user.id
          ? `<form method="post" action="${memberView ? '/company/remove' : `/admin/orgs/${org.id}/remove`}"
              onsubmit="return confirm('Remove ${esc(m.email)} from ${esc(org.name)}? Their cards stay live as personal cards.')"><input type="hidden" name="userId" value="${esc(m.id)}"><button class="btn sm danger" type="submit">Remove</button></form>` : ''}
      </td></tr>`).join('');

  return layout({
    title: org.name, user, noindex: true,
    current: memberView ? '/company' : '/admin',
    body: `<div class="orghead">
        <h1>${esc(org.name)}</h1>
        <p class="sub">${canManage ? 'You can rotate the code, edit the brand and remove members.' : 'Read-only: only a company admin can change these.'}
          ${user.role === 'super' && !memberView ? ' · created by the platform owner' : ''}</p>
        ${note ? `<p class="msg ok">${esc(note)}</p>` : ''}
        ${error ? `<p class="msg err">${esc(error)}</p>` : ''}
      </div>

      <div class="orgcols">
        <section class="panel">
          <div class="phead"><h2>Join code</h2></div>
          ${codeBox}
          <p class="hint">Anyone who signs up with this code becomes staff of <b>${esc(org.name)}</b> and
            gets its card style. Rotating it stops new joins; it does not remove anyone.</p>
        </section>

        <section class="panel">
          <div class="phead"><h2>Brand preview</h2><span class="chip">${esc(b.dotStyle || 'square')} / ${esc(b.eyeStyle || 'square')}</span></div>
          <div class="bqwrap">${brandPreview(org)}</div>
          <p class="hint">Rendered by the same code path the builder uses — this is what staff get.</p>
          <form method="post" action="${memberView ? '/company/lock' : `/admin/orgs/${org.id}/lock`}" class="lockrow">
            <label class="check"><input type="checkbox" name="brandLock" value="on"${org.brandLock ? ' checked' : ''}> Lock the brand to staff cards</label>
            ${canManage ? '<button class="btn ghost sm" type="submit">Save</button>' : ''}
            <span class="hint">${org.brandLock ? 'On: company colours and shapes are applied on every save.' : 'Off: the brand only prefills a new card.'}</span>
          </form>
        </section>
      </div>

      <section class="panel">
        <div class="phead"><h2>Company cards</h2><span class="chip">${cardsOf.length} under ${esc(org.name)}</span></div>
        ${cardsOf.length ? `<table class="tbl"><thead><tr><th>Card</th><th>Link</th><th>Owner</th><th class="num">Scans</th></tr></thead><tbody>
          ${cardsOf.map((c) => `<tr><td><b>${esc(c.name)}</b></td>
            <td><a href="/c/${esc(c.slug)}">/c/${esc(c.slug)}</a></td>
            <td class="mut">${esc(c.owner)}</td>
            <td class="num">${c.scans}</td></tr>`).join('')}
        </tbody></table>` : '<p class="sub">Nothing yet — cards made <i>after</i> someone joins with the code appear here.</p>'}
        <p class="hint">Cards made before a person joined stay personal, and keep whatever style they chose.</p>
      </section>

      <section class="panel">
        <div class="phead"><h2>Staff</h2><span class="chip">${members.length} account${members.length === 1 ? '' : 's'}</span></div>
        ${members.length ? `<table class="tbl"><thead><tr><th>Person</th><th>Role</th><th class="num">Cards</th><th></th></tr></thead><tbody>${rows}</tbody></table>`
          : '<p class="sub">Nobody has used the code yet.</p>'}
        ${user.role !== 'super' && !canManage
          ? `<form method="post" action="/company/leave" class="leave" onsubmit="return confirm('Leave ${esc(org.name)}? Your cards stay, they just stop inheriting the brand.')"><button class="btn ghost sm" type="submit">Leave this company</button></form>` : ''}
        ${user.role === 'super' ? `<p class="hint">As platform owner you appear here only if you joined with the code; granting <b>admin</b> is done from this table.</p>` : ''}
      </section>

      <section class="panel">
        <div class="phead"><h2>Company style</h2>${canManage ? '<span class="chip">saved to the company</span>' : '<span class="chip">read-only</span>'}</div>
        ${canManage ? `<form method="post" action="${memberView ? '/company/brand' : `/admin/orgs/${org.id}/brand`}" enctype="application/x-www-form-urlencoded">
          <div class="f2">
            <div><label>Ink</label><input type="text" name="fg" value="${esc(b.fg || '#16213e')}" placeholder="#16213e"></div>
            <div><label>Gradient end (blank = flat)</label><input type="text" name="fg2" value="${esc(b.fg2 || '')}" placeholder="#00acc1"></div>
            <div><label>Background</label><input type="text" name="bg" value="${esc(b.bg || '#ffffff')}" placeholder="#ffffff or transparent"></div>
            <div><label>Gradient angle</label><input type="number" name="gradientAngle" min="0" max="360" value="${esc(b.gradientAngle ?? 45)}"></div>
            <div><label>Correction level</label><select name="ecLevel">${EC_LEVELS.map((l) => `<option value="${l}"${b.ecLevel === l ? ' selected' : ''}>${l}</option>`).join('')}</select></div>
            <div><label>Logo size</label><input type="number" name="logoSize" min="0" max="0.3" step="0.01" value="${esc(b.logoSize ?? 0.22)}"></div>
          </div>
          <p class="pickhdr2"><b>Dot style</b><span class="hint">magnified patch of a real code — tap the one staff should get</span></p>
          ${tileGrid('dot', DOT_STYLES, b.dotStyle || 'rounded', b)}
          <p class="pickhdr2"><b>Eye style</b><span class="hint">one finder pattern, zoomed</span></p>
          ${tileGrid('eye', EYE_STYLES, b.eyeStyle || 'classy-rounded', b)}
          <div><label>Company logo (optional)</label>
            ${b.logo ? `<img class="logothumb" src="${esc(b.logo)}" alt="current logo"><label class="check"><input type="checkbox" name="clearLogo" value="on"> remove the current logo</label>` : '<span class="hint">none yet</span>'}</div>
          <p class="sub">Paste a logo data URI below only if you know what that means — the builder uploads files properly, and this field is a textarea because a browser cannot POST a file into a server-rendered form without one.</p>
          <textarea name="logo" rows="2" placeholder="data:image/png;base64,…"></textarea>
          <div class="ctl" style="margin-top:14px"><button class="btn" type="submit">Save company style</button></div>
        </form>` : `<div class="f2">
          <div><label>Ink</label><input type="text" value="${esc(b.fg || '')}" disabled></div>
          <div><label>Background</label><input type="text" value="${esc(b.bg || '')}" disabled></div>
        </div>`}
      </section>`,
  });
}

/* ---------------------------------------------------------------- routes */

function router() {
  const r = express.Router();
  const ah = (fn) => (req, res, next) => { Promise.resolve(fn(req, res, next)).catch(next); };
  const { getOrg, listOrgs, createOrg, updateOrg, rotateOrgCode, listMembers, setOrgRole, leaveOrg, joinOrg, getOrgByCode, parseCode, listCards, getUser } = store;

  // Path-scoped, deliberately: a bare r.use(auth.requireUser) here would also
  // cover /signup, /login and /c/:handle, because those are mounted after this
  // router — and a sign-up page that demands a session is a dead door.
  r.use('/admin', auth.requireUserPage);
  r.use('/company', auth.requireUserPage);

  const loadOrg = ah(async (req, res, next) => {
    const id = req.params.id || (req.user && req.user.orgId);
    const org = await getOrg(id);
    if (!org) { res.status(404).send(layout({ title: 'No such company', user: req.user, body: '<div class="panel"><h1>No such company</h1><p class="sub">It may have never existed. <a href="/">Back to the builder</a></p></div>' })); return; }
    if (req.user.role !== 'super' && req.user.orgId !== org.id) {
      res.status(403).send(layout({ title: 'Not your company', user: req.user, body: '<div class="panel"><h1>Not your company</h1><p class="sub">You can only open the company your account belongs to.</p></div>' }));
      return;
    }
    req.org = org;
    next();
  });

  /** Attach members + card counts for the org page. */
  const hydrate = ah(async (req, _res, next) => {
    const org = req.org;
    const members = await listMembers(org.id);
    const counts = {};
    const cards = [];
    for (const m of members) {
      const list = await listCards(m.id);
      counts[m.id] = list.length;
      // only cards stamped with this org: anything a person made before they
      // joined stays a personal card and keeps its own look
      cards.push(...list.filter((c) => c.orgId === org.id)
        .map((c) => ({ id: c.id, slug: c.slug, scans: c.scans || 0, owner: m.handle || m.email,
        name: (c.vcard && c.vcard.fn) || c.slug })));
    }
    org._members = members;
    org._cardCounts = counts;
    org._cards = cards;
    next();
  });

  // 303, not 302: a refresh on the org page after "New code" must not re-POST
  // the rotation (or re-grant an admin) — Post/Redirect/Redirect.
  const flash = (_req, res, orgId, _note, extra = '') => res.redirect(303, `/admin/orgs/${orgId}${extra}`);

  /* ------------------------------------------------------------ super */

  r.get('/admin', ah(async (req, res, next) => {
    if (req.user.role !== 'super') return res.status(403).send(layout({
      title: 'Not for you', user: req.user,
      body: '<div class="panel"><h1>Platform owners only</h1><p class="sub">This console creates companies and grants admin rights. Your account is a staff account — <a href="/company">open your company</a> instead.</p></div>',
    }));
    try {
      const orgs = await listOrgs();
      const counts = {};
      for (const o of orgs) counts[o.id] = (await listMembers(o.id)).length;
      res.send(layout({
        title: 'Companies', user: req.user, noindex: true, current: '/admin',
        body: `<h1>Companies</h1><p class="sub">Create a company, hand its code to one staff member as admin, and that admin invites the rest.</p>
        <div class="grid2">
          <section class="panel">
            <div class="phead"><h2>New company</h2></div>
            <form method="post" action="/admin/orgs">
              <label>Company name</label><input type="text" name="name" required maxlength="120" placeholder="inflam3">
              <label>Style name (optional, used in URLs)</label><input type="text" name="slug" maxlength="40" placeholder="defaults to the name">
              <label class="check"><input type="checkbox" name="brandLock" value="on" checked> Lock the brand to staff cards</label>
              <div class="ctl" style="margin-top:14px"><button class="btn" type="submit">Create company</button></div>
              <p class="hint">A join code is generated for you — nothing else is needed to start.</p>
            </form>
          </section>
          <section class="panel">
            <div class="phead"><h2>Existing</h2><span class="chip">${orgs.length}</span></div>
            ${orgs.length ? `<table class="tbl"><thead><tr><th>Company</th><th>Code</th><th class="num">Staff</th><th>Brand</th></tr></thead><tbody>
              ${orgs.map((o) => `<tr><td><a href="/admin/orgs/${esc(o.id)}"><b>${esc(o.name)}</b></a><br><span class="mut">/c/… cards</span></td>
                <td><code>${esc(o.code)}</code></td><td class="num">${counts[o.id] || 0}</td>
                <td class="sw"><i style="background:${esc((o.brand || {}).fg || '#16213e')}"></i>${esc((o.brand || {}).dotStyle || 'square')}${o.brandLock ? '' : ' · <span class="mut">unlocked</span>'}</td></tr>`).join('')}
              </tbody></table>` : '<p class="sub">No companies yet.</p>'}
          </section>
        </div>`,
      }));
    } catch (err) { next(err); }
  }));

  r.post('/admin/orgs', auth.requireSuper, ah(async (req, res, next) => {
    try {
      const name = String(req.body.name || '').trim().slice(0, 120);
      if (!name) return res.status(400).send(layout({ title: 'Companies', user: req.user, body: '<div class="panel"><h1>A company needs a name</h1><p class="sub"><a href="/admin">Back</a></p></div>' }));
      const org = await createOrg({
        name, slug: req.body.slug, ownerId: req.user.id,
        brandLock: req.body.brandLock !== 'off', brand: { dotStyle: 'dots', eyeStyle: 'classy-rounded', fg: '#16213e', bg: '#ffffff', ecLevel: 'Q' },
      });
      res.redirect(303, `/admin/orgs/${org.id}?created=1`);
    } catch (err) { next(err); }
  }));

  r.get('/admin/orgs/:id', auth.requireSuper, loadOrg, hydrate, ah(async (req, res) => {
    res.send(orgPage({ req, org: req.org, memberView: false, note: req.query.created ? 'Company created. Send the code to the staff member you want as admin.' : '' }));
  }));

  const manage = [auth.requireSuper, loadOrg];
  r.post('/admin/orgs/:id/rotate', ...manage, ah(async (req, res) => {
    const org = await rotateOrgCode(req.org.id);
    return flash(req, res, org.id, '', '?rotated=1');
  }));
  r.post('/admin/orgs/:id/lock', ...manage, ah(async (req, res) => {
    await updateOrg(req.org.id, { brandLock: req.body.brandLock === 'on' });
    return flash(req, res, req.org.id);
  }));
  r.post('/admin/orgs/:id/brand', ...manage, ah(async (req, res) => {
    const brand = brandFrom(req.body);
    if (req.body.clearLogo === 'on') brand.logo = null;
    const org = await updateOrg(req.org.id, { brand });
    return flash(req, res, org.id, '', '?saved=1');
  }));
  r.post('/admin/orgs/:id/grant', ...manage, ah(async (req, res, next) => {
    const target = await getUser(req.body.userId);
    if (!target || target.orgId !== req.org.id) return res.status(400).send(layout({ title: 'No such staff member', user: req.user, body: '<div class="panel"><h1>Not a member</h1><p class="sub">Only someone who already joined with the code can be made admin.</p></div>' }));
    await setOrgRole(target.id, 'admin');
    return flash(req, res, req.org.id, '', '?granted=1');
  }));
  r.post('/admin/orgs/:id/demote', ...manage, ah(async (req, res, next) => {
    if (req.user.role !== 'super') return res.status(403).json({ error: 'Only the platform owner can revoke admin.' });
    const target = await getUser(req.body.userId);
    if (!target || target.orgId !== req.org.id) return next();
    await setOrgRole(target.id, 'member');
    return flash(req, res, req.org.id);
  }));
  r.post('/admin/orgs/:id/remove', ...manage, ah(async (req, res, next) => {
    const target = await getUser(req.body.userId);
    if (!target || target.orgId !== req.org.id) return res.status(403).json({ error: 'Not a member of that company.' });
    await leaveOrg(target.id);
    return flash(req, res, req.org.id);
  }));

  /* ------------------------------------------------------- company admin */

  const self = [loadOrg];
  const selfManage = [loadOrg, ah(async (req, res, next) =>
    (req.user.orgRole === 'admin' || req.user.role === 'super') ? next()
      : res.status(403).send(orgPage({ req, org: req.org, memberView: true, error: 'Only a company admin can change this.' })))];

  r.get('/company', ...self, hydrate, ah(async (req, res) => {
    const note = req.query.rotated ? 'New join code issued — the old one no longer works.'
      : req.query.saved ? 'Company style saved. Staff cards pick it up the next time they save.'
      : req.query.joined ? `You joined ${req.org.name}.` : '';
    res.send(orgPage({ req, org: req.org, memberView: true, note }));
  }));

  r.post('/company/rotate', ...selfManage, ah(async (req, res) => {
    const org = await rotateOrgCode(req.org.id);
    return res.redirect(303, `/company?rotated=1&code=${encodeURIComponent(org.code)}`);
  }));
  r.post('/company/brand', ...selfManage, ah(async (req, res) => {
    const brand = brandFrom(req.body);
    if (req.body.clearLogo === 'on') brand.logo = null;
    await updateOrg(req.org.id, { brand });
    return res.redirect(303, '/company?saved=1');
  }));
  r.post('/company/lock', ...selfManage, ah(async (req, res) => {
    await updateOrg(req.org.id, { brandLock: req.body.brandLock === 'on' });
    return res.redirect(303, '/company?saved=1');
  }));
  r.post('/company/remove', ...selfManage, ah(async (req, res) => {
    const target = await getUser(req.body.userId);
    // refuse rather than redirect-and-pretend: a stale userId here is a bug
    // (or an attempt), and a silent 303 would hide it.
    if (!target || target.orgId !== req.org.id) return res.status(403).send(orgPage({ req, org: req.org, memberView: true, error: 'That person is not on your staff list.' }));
    if (target.role === 'super') return res.status(403).send(orgPage({ req, org: req.org, memberView: true, error: 'You cannot remove the platform owner.' }));
    await leaveOrg(target.id);
    return res.redirect(303, '/company?removed=1');
  }));
  r.post('/company/leave', ah(async (req, res) => {
    if (!req.user.orgId) return res.redirect(303, '/dashboard');
    await leaveOrg(req.user.id);
    return res.redirect(303, '/dashboard?left=1');
  }));

  /* ------------------------------------------------- join with a code */

  r.post('/join', auth.requireUser, ah(async (req, res, next) => {
    try {
      const code = parseCode(req.body.code);
      if (!code) return res.status(400).send(layout({ title: 'Join a company', user: req.user, body: '<div class="panel"><h1>That code does not look right</h1><p class="sub">It should read like QRAD-7F3K. <a href="/dashboard">Back</a></p></div>' }));
      const org = await getOrgByCode(code);
      if (!org) return res.status(404).send(layout({ title: 'Join a company', user: req.user, body: '<div class="panel"><h1>No company uses that code</h1><p class="sub">It may have been rotated. Ask your admin for the current one.</p></div>' }));
      // ?next= comes from the page that held the form; safeNext restricts it to
      // same-site paths, so joining from the builder returns you to the builder.
      const back = auth.safeNext(req.body.next || req.query.next);
      if (req.user.orgId === org.id) return res.redirect(303, back || '/company?joined=1');
      await joinOrg(req.user.id, org.id);
      res.redirect(303, back || '/company?joined=1');
    } catch (err) {
      if (err.status === 409) return res.status(409).send(layout({ title: 'Join a company', user: req.user, body: `<div class="panel"><h1>Already attached</h1><p class="sub">${esc(err.message)}</p></div>` }));
      next(err);
    }
  }));

  return r;
}

module.exports = { router, brandFrom, applyBrand, BRAND_KEYS };
