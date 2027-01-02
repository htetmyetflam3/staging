'use strict';

/**
 * Companies: a super admin creates one and appoints its admin, a company admin runs it,
 * staff either get a profile created for them or join themselves with a code.
 *
 *   super admin  — platform owner (QRAD_SUPER_EMAIL, or the first account ever created).
 *                  Creates companies and creates/grants the admin role. Nothing else can.
 *   admin        — appointed by the super admin. Manages the company logo set, adds staff
 *                  profiles, rotates the join code, removes members. Cannot grant admin to
 *                  anyone, including itself, so a compromised staff account cannot grow.
 *   member       — has a profile under the company. Edits their own cards.
 *
 * WHAT A COMPANY OWNS ON A CARD — and it is deliberately only two things:
 *
 *   1. the ORG line, always the company name (that is what "this card belongs to us" means)
 *   2. the centre logo, chosen from the company's logo set
 *
 * Dot shape, eye shape, colours, quiet zone, correction level, logo size: all the employee's
 * own choice, and nothing the company can reach. An earlier version locked the entire style
 * and rewrote eight fields when someone saved a new phone number — which silently reshaped
 * codes that had already been printed, and gave an admin power they never needed. A brand is
 * a name and a mark, not a design system enforced at save time.
 *
 * `brandLock` therefore now means one narrow thing: staff must use a company logo and may not
 * upload a personal one. Unlocked, a company logo still prefills a new card, but a person may
 * put their own image in the middle.
 */

const express = require('express');
const store = require('./store');
const auth = require('./auth');
const { layout, esc } = require('./views');
const { renderQR } = require('./qr');

/* ------------------------------------------------------- the brand rule */

/**
 * Resolve what a company does to a card.
 *
 * @param org      the company, or null for a personal card
 * @param vcard    already-cleaned card data
 * @param style    already-cleaned style (shapes and colours stay exactly as given)
 * @param opts     { creating, orgLogoId } — orgLogoId is the logo the person picked
 * @returns        { vcard, style, orgLogoId, error }
 */
function applyBrand(org, vcard = {}, style = {}, { creating = false, orgLogoId = null } = {}) {
  if (!org) return { vcard, style, orgLogoId: null };
  const logos = store.orgLogos(org);

  // the ORG line is the company. A staff card that says another company is not a
  // slightly-off brand, it is a false claim, so this one is unconditional.
  const v = { ...vcard, org: String(org.name).slice(0, 120) };

  let logoId = orgLogoId || null;
  if (logoId && !store.findLogo(org, logoId)) {
    return { vcard, style, orgLogoId: null, error: 'That logo is not one of your company logos.' };
  }
  if (!logoId && logos.length) {
    // Locked: the company mark is not a suggestion, so it is chosen even if the person
    // did not pick one. Unlocked: only a starting point, and only when they did not
    // supply an image of their own — otherwise "optional" would still delete their logo.
    if (org.brandLock) logoId = logos[0].id;
    else if (creating && !style.logo) logoId = logos[0].id;
  }
  if (org.brandLock && style.logo && !orgLogoId && logos.length) {
    return { vcard, style, orgLogoId: null,
      error: 'Your company requires one of its own logos. Pick one from the logo row, or clear the logo — a personal upload is not accepted here.' };
  }

  const st = { ...style };
  if (logoId) delete st.logo;             // the company serves the mark; the card references it
  if (org.brandLock && !logos.length) delete st.logo;   // no company logos yet → no badge at all

  return { vcard: v, style: st, orgLogoId: logoId };
}

/**
 * The card's centre logo, resolved at render time so a rebrand reaches live cards, while
 * style (shapes/colours) stays whatever the owner chose. null = no logo.
 */
function cardLogo(card, org) {
  if (!card || !card.orgLogoId) return (card && card.style && card.style.logo) || null;
  const logo = org ? store.findLogo(org, card.orgLogoId) : null;
  return logo ? logo.dataUri : ((card.style && card.style.logo) || null);
}

/* ---------------------------------------------------------------- views */

const MAX_LOGO_LABEL = 40;

function logoStrip(org, selectedId, canManage) {
  const logos = store.orgLogos(org);
  if (!logos.length) {
    return `<p class="sub">No logos yet. ${canManage ? 'Add one below — staff cards can then use it as the centre badge.' : 'Ask your admin to add one.'}</p>`;
  }
  return `<div class="logos">${logos.map((l) => `<div class="logocell${l.id === selectedId ? ' on' : ''}">
      <img src="/org/${esc(org.id)}/logo/${esc(l.id)}" alt="${esc(l.label)}">
      <span>${esc(l.label)}</span><em>${Math.max(1, Math.round(l.bytes / 1024))} KB</em>
      ${canManage ? `<form method="post" action="/org/logo-remove" onsubmit="return confirm('Delete ${esc(l.label)}? Cards using it lose their centre badge.')">
        <input type="hidden" name="orgId" value="${esc(org.id)}"><input type="hidden" name="logoId" value="${esc(l.id)}">
        <button class="btn sm danger" type="submit">Delete</button></form>` : ''}
    </div>`).join('')}</div>`;
}

/**
 * One example code, so the admin can see a logo at badge size before handing it out.
 * Rendered with neutral defaults on purpose: staff choose their own shapes, so there is
 * no such thing as "the company look" to preview beyond the mark itself.
 */
function logoPreview(org, logo) {
  if (!logo) return '<p class="sub">Nothing to preview yet.</p>';
  try {
    const { svg } = renderQR(`https://example.com/c/${org.slug}-card`, {
      size: 260, quietZone: 4, ecLevel: 'H', dotStyle: 'rounded', eyeStyle: 'classy-rounded',
      fg: '#16213e', bg: '#ffffff', logo: logo.dataUri, logoSize: 0.22, logoShape: 'circle', logoBg: true,
    });
    return `<div class="bqwrap">${svg.replace('<svg ', '<svg class="bq" ')}</div>
      <p class="hint">${esc(logo.label)} at the default badge size (22%) with the default shapes — staff pick their own.</p>`;
  } catch (e) {
    return `<p class="msg err">Preview could not be rendered: ${esc(e.message || String(e))}</p>`;
  }
}

function orgPage({ req, org, memberView = false, note = '', error = '', invite = null }) {
  const user = req.user;
  const canManage = auth.canManageOrg(user, org.id);
  const isSuper = user.role === 'super';
  const members = org._members || [];
  const logos = store.orgLogos(org);
  const cardsOf = org._cards || [];
  const mine = logos.find((l) => l.id === (user._cardLogoId || null));

  const codeBox = canManage || isSuper
    ? `<div class="codebox">
        <div><label>Join code — share it internally</label><p class="code" id="joincode">${esc(org.code)}</p></div>
        <form method="post" action="${memberView ? '/company/rotate' : `/admin/orgs/${org.id}/rotate`}"
              onsubmit="return confirm('Rotate the code? Anyone holding ${esc(org.code)} will not be able to join with it.')">
          <button class="btn ghost sm" type="submit">New code</button>
        </form>
      </div>`
    : `<p class="sub">Ask your company admin for the join code, or ask them to create your profile.</p>`;

  const rows = members.map((m) => `<tr>
      <td><b>${esc(m.handle || m.email)}</b><br><span class="mut">${esc(m.email)}</span></td>
      <td>${m.orgRole === 'admin' ? '<span class="tag admin">admin</span>' : '<span class="tag">staff</span>'}${m.pending ? ' <span class="tag pending">not activated</span>' : ''}${m.id === user.id ? ' <span class="mut">you</span>' : ''}</td>
      <td class="num">${(org._cardCounts || {})[m.id] || 0}</td>
      <td class="acts">
        ${canManage && m.pending
          ? `<form method="post" action="/company/invite"><input type="hidden" name="userId" value="${esc(m.id)}"><button class="btn ghost sm" type="submit">Send a new link</button></form>
             <form method="post" action="/company/invite-cancel"><input type="hidden" name="userId" value="${esc(m.id)}"><button class="btn ghost sm" type="submit">Cancel link</button></form>` : ''}
        ${!memberView && isSuper && m.orgRole !== 'admin'
          ? `<form method="post" action="/admin/orgs/${org.id}/grant"><input type="hidden" name="userId" value="${esc(m.id)}"><button class="btn ghost sm" type="submit">Make admin</button></form>` : ''}
        ${!memberView && isSuper && m.orgRole === 'admin'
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
        <p class="sub">${canManage ? 'You set the company logos, add staff and rotate the code. Shapes and colours stay each person\'s own choice.' : 'Read-only: only a company admin can change these.'}
          ${isSuper && !memberView ? ' · you are the platform owner' : ''}</p>
        ${note ? `<p class="msg ok">${esc(note)}</p>` : ''}
        ${error ? `<p class="msg err">${esc(error)}</p>` : ''}
        ${invite ? `<div class="invitelink">
          <p><b>Activation link for ${esc(invite.email)}</b> — one use, expires in 7 days.</p>
          <input type="text" id="activatelink" readonly value="${esc(invite.url)}" onclick="this.select()">
          <div class="ctl" style="justify-content:flex-start;margin-top:8px">
            <button class="btn ghost sm" type="button" onclick="var f=this.previousElementSibling||document.getElementById('activatelink');navigator.clipboard?navigator.clipboard.writeText(f.value).then(()=>this.textContent='Copied \u2713'):f.select()">Copy link</button>
            <span class="mut">Paste it into your own chat or email — this app sends nothing.</span>
          </div>
          <p class="hint">The staff list shows them as <b>not activated</b> until they use it. Sending a new link kills this one.</p>
        </div>` : ''}
      </div>

      <div class="orgcols">
        <section class="panel">
          <div class="phead"><h2>Company name</h2><span class="chip">on every staff card</span></div>
          <p class="orgname-big">${esc(org.name)}</p>
          <p class="hint">This is what a staff member's card prints as <code>ORG:</code>, and it is the only text the company can put on someone's card. Contact details, socials and styling stay theirs.</p>
          ${isSuper ? `<form method="post" action="/admin/orgs/${org.id}/name" class="rename">
            <label>Rename the company</label>
            <input type="text" name="name" maxlength="120" value="${esc(org.name)}">
            <button class="btn ghost sm" type="submit">Save name</button>
            <p class="hint">Live staff cards take the new name on their next save. Handles and printed URLs are unaffected.</p>
          </form>` : ''}
        </section>

        <section class="panel">
          <div class="phead"><h2>Join code</h2></div>
          ${codeBox}
          <p class="hint">Anyone who signs up with this code becomes staff of <b>${esc(org.name)}</b>.
            Rotating it stops new joins; it does not remove anyone.</p>
          <form method="post" action="${memberView ? '/company/lock' : `/admin/orgs/${org.id}/lock`}" class="lockrow">
            <label class="check"><input type="checkbox" name="brandLock" value="on"${org.brandLock ? ' checked' : ''}> Require a company logo</label>
            ${canManage || isSuper ? '<button class="btn ghost sm" type="submit">Save</button>' : ''}
            <p class="hint">${org.brandLock ? 'On: staff pick from the logos below and cannot upload their own.' : 'Off: a company logo prefills a new card, and staff may use their own image instead.'}</p>
          </form>
        </section>
      </div>

      <section class="panel">
        <div class="phead"><h2>Logos</h2><span class="chip">${logos.length} of ${store.MAX_LOGOS}</span></div>
        ${logoStrip(org, mine && mine.id, canManage || isSuper)}
        ${logos.length ? logoPreview(org, logos[0]) : ''}
        ${canManage || isSuper ? `<form method="post" action="/org/logo-add" enctype="application/x-www-form-urlencoded" class="logofrm">
          <input type="hidden" name="orgId" value="${esc(org.id)}">
          <div class="f2">
            <div><label>Name for this logo</label><input type="text" name="label" maxlength="${MAX_LOGO_LABEL}" placeholder="Main mark, icon only, white version…"></div>
            <div><label>Pick a file</label><input type="file" name="file" id="orgLogoFile" accept="image/png,image/jpeg,image/webp,image/gif"></div>
          </div>
          <textarea name="dataUri" rows="2" placeholder="…or paste a data:image/png;base64, URI" id="orgLogoData"></textarea>
          <div class="ctl" style="margin-top:12px"><button class="btn" type="submit">Add logo</button></div>
          <p class="hint">PNG, JPEG, WebP or GIF, up to 256 KB. The file picker just fills the data URI for you — nothing is uploaded until you press Add. The <b>first</b> logo in the list is the one staff get by default.</p>
        </form>` : '<p class="hint">Only a company admin or the platform owner can change the logo set.</p>'}
      </section>

      <section class="panel">
        <div class="phead"><h2>Company cards</h2><span class="chip">${cardsOf.length} under ${esc(org.name)}</span></div>
        ${cardsOf.length ? `<table class="tbl"><thead><tr><th>Card</th><th>Link</th><th>Owner</th><th>Logo</th><th class="num">Scans</th></tr></thead><tbody>
          ${cardsOf.map((c) => `<tr><td><b>${esc(c.name)}</b></td>
            <td><a href="/c/${esc(c.slug)}">/c/${esc(c.slug)}</a></td>
            <td class="mut">${esc(c.owner)}</td>
            <td class="mut">${c.logoLabel ? esc(c.logoLabel) : '<span class="none">personal / none</span>'}</td>
            <td class="num">${c.scans}</td></tr>`).join('')}
        </tbody></table>` : '<p class="sub">Nothing yet — cards made by staff <i>after</i> they are on this company appear here.</p>'}
        <p class="hint">A card made before someone joined the company stays personal, including its logo choice.</p>
      </section>

      <section class="panel">
        <div class="phead"><h2>Staff</h2><span class="chip">${members.length} account${members.length === 1 ? '' : 's'}</span></div>
        ${members.length ? `<table class="tbl"><thead><tr><th>Person</th><th>Role</th><th class="num">Cards</th><th></th></tr></thead><tbody>${rows}</tbody></table>`
          : '<p class="sub">No staff yet.</p>'}
        ${canManage || isSuper ? `<form method="post" action="${memberView ? '/company/members' : `/admin/orgs/${org.id}/members`}" class="addstaff">
          <div class="phead"><h3>Add a staff profile</h3><span class="chip">no password needed — they get a one-time link</span></div>
          <div class="f2">
            <div><label>Name</label><input type="text" name="handle" maxlength="80" placeholder="Aye Aye"></div>
            <div><label>Work email</label><input type="email" name="email" required maxlength="160" placeholder="name@company.com"></div>
            <div><label>Temporary password <span class="mut">optional</span></label><input type="text" name="password" minlength="10" maxlength="200" autocomplete="off" placeholder="leave blank for an activation link"></div>
            ${isSuper ? '<div><label>Role</label><select name="orgRole"><option value="member">staff</option><option value="admin">company admin</option></select></div>' : ''}
          </div>
          <div class="ctl" style="margin-top:12px"><button class="btn" type="submit">Create profile</button></div>
          <p class="hint">Leave the password blank and they get a single-use link that lasts seven days — nobody types a secret for anyone else. Fill it in only if you would rather hand over a password, in which case ten characters and tell them to change it at <a href="/account">/account</a>.${isSuper ? ' Choosing <b>company admin</b> here is how an admin gets appointed — a company admin cannot promote anyone.' : ''}</p>
        </form>` : ''}
        ${user.role !== 'super' && !canManage
          ? `<form method="post" action="/company/leave" class="leave" onsubmit="return confirm('Leave ${esc(org.name)}? Your cards stay, they just stop showing the company name and logo.')"><button class="btn ghost sm" type="submit">Leave this company</button></form>` : ''}
      </section>`,
  });
}

/* ---------------------------------------------------------------- routes */

function router() {
  const r = express.Router();
  const ah = (fn) => (req, res, next) => { Promise.resolve(fn(req, res, next)).catch(next); };
  const { getOrg, listOrgs, createOrg, updateOrg, rotateOrgCode, listMembers, setOrgRole, leaveOrg, joinOrg,
    getOrgByCode, parseCode, listCards, getUser, createUser, getUserByEmail, addLogo, removeLogo, findLogo,
    createInvite, getInvite, revokeInvite, consumeInvite } = store;

  // Path-scoped, deliberately: a bare r.use(auth.requireUser) here would also
  // cover /signup, /login and /c/:handle, because those are mounted after this
  // router — and a sign-up page that demands a session is a dead door.
  r.use('/admin', auth.requireUserPage);
  r.use('/company', auth.requireUserPage);
  r.use('/org', auth.requireUserPage);

  const loadOrg = ah(async (req, res, next) => {
    const id = req.params.id || req.body.orgId || (req.user && req.user.orgId);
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
    const logos = store.orgLogos(org);
    const label = (id) => (logos.find((l) => l.id === id) || {}).label || null;
    const members = await listMembers(org.id);
    const counts = {};
    const cards = [];
    for (const m of members) {
      const list = await listCards(m.id);
      counts[m.id] = list.length;
      // only cards stamped with this org: anything a person made before they
      // joined stays a personal card and keeps its own logo
      cards.push(...list.filter((c) => c.orgId === org.id)
        .map((c) => ({ id: c.id, slug: c.slug, scans: c.scans || 0, owner: m.handle || m.email,
          name: (c.vcard && c.vcard.fn) || c.slug, logoLabel: label(c.orgLogoId) })));
    }
    org._members = members;
    org._cardCounts = counts;
    org._cards = cards;
    next();
  });

  // 303, not 302: a refresh on the org page after "New code" must not re-POST
  // the rotation (or re-grant an admin) — Post/Redirect/Redirect.
  const flash = (_req, res, orgId, _note, extra = '') => res.redirect(303, `/admin/orgs/${orgId}${extra}`);

  /**
   * Create a person under a company. Shared by /company/members (admin adds staff) and
   * /admin/orgs/:id/members (super adds an admin). No email is sent — this app has no mail
   * transport, so the password is handed over out of band by whoever typed it.
   */
  const createProfile = ah(async (req, res, next) => {
    try {
      const email = String(req.body.email || '').trim().toLowerCase();
      const password = String(req.body.password || '');
      const handle = String(req.body.handle || '').trim().slice(0, 80);
      const wantAdmin = req.body.orgRole === 'admin' && req.user.role === 'super';
      const page = (error) => orgPage({ req, org: req.org, memberView: !wantAdmin, error });
      if (!auth.validEmail(email)) return res.status(400).send(page('That email address does not look right.'));
      // No password is the normal path: the person picks their own behind a single-use
      // link. A typed password still works (shared kiosk accounts, or a colleague
      // standing next to you) and is then changeable at /account.
      if (password && !auth.validPassword(password)) return res.status(400).send(page('If you set a password it needs at least 10 characters — or leave it blank to send an activation link instead.'));
      const existing = await getUserByEmail(email);
      if (existing) {
        if (existing.pending) return res.status(409).send(page(`That person already has a pending profile. Re-send their link from the staff list, or remove them first.`));
        return res.status(409).send(page('That email already has an account. Add them with the join code instead, or make them admin from the staff list.'));
      }
      const creds = password ? auth.hashPassword(password) : { salt: null, hash: null };
      const user = await createUser({ email, handle, salt: creds.salt, hash: creds.hash, role: 'user', pending: !password });
      await joinOrg(user.id, req.org.id);
      await setOrgRole(user.id, wantAdmin ? 'admin' : 'member');
      if (!password) {
        const invite = await createInvite({ userId: user.id, orgId: req.org.id, email, role: wantAdmin ? 'admin' : 'member', createdBy: req.user.id });
        // The link goes in the URL of the redirect so it lands in the page once, in a
        // field meant to be copied — and a refresh re-reads it from the query, which is
        // fine: the token is single-use, so seeing it twice changes nothing about safety.
        const dest = wantAdmin ? `/admin/orgs/${req.org.id}` : '/company';
        return res.redirect(303, `${dest}?invited=1&to=${encodeURIComponent(email)}&token=${encodeURIComponent(invite.token)}`);
      }
      if (wantAdmin) return flash(req, res, req.org.id, '', '?added=1');
      return res.redirect(303, '/company?added=1');
    } catch (err) { next(err); }
  });

  /* ------------------------------------------------------------ super */

  r.get('/admin', ah(async (req, res, next) => {
    if (req.user.role !== 'super') return res.status(403).send(layout({
      title: 'Not for you', user: req.user,
      body: '<div class="panel"><h1>Platform owners only</h1><p class="sub">This console creates companies and appoints their admins. Your account is a staff account — <a href="/company">open your company</a> instead.</p></div>',
    }));
    try {
      const orgs = await listOrgs();
      const counts = {};
      for (const o of orgs) counts[o.id] = (await listMembers(o.id)).length;
      res.send(layout({
        title: 'Companies', user: req.user, noindex: true, current: '/admin',
        body: `<h1>Companies</h1><p class="sub">Create a company, then appoint one person as its admin. The admin adds the rest of the staff.</p>
        <div class="grid2">
          <section class="panel">
            <div class="phead"><h2>New company</h2></div>
            <form method="post" action="/admin/orgs">
              <label>Company name</label><input type="text" name="name" required maxlength="120" placeholder="inflam3">
              <label>Style name (optional, used in URLs)</label><input type="text" name="slug" maxlength="40" placeholder="defaults to the name">
              <label class="check"><input type="checkbox" name="brandLock" value="on" checked> Require staff to use a company logo</label>
              <div class="ctl" style="margin-top:14px"><button class="btn" type="submit">Create company</button></div>
              <p class="hint">A join code is generated for you. Add the company's logos next, then appoint an admin.</p>
            </form>
          </section>
          <section class="panel">
            <div class="phead"><h2>Existing</h2><span class="chip">${orgs.length}</span></div>
            ${orgs.length ? `<table class="tbl"><thead><tr><th>Company</th><th>Code</th><th class="num">Staff</th><th>Logos</th></tr></thead><tbody>
              ${orgs.map((o) => { const ls = store.orgLogos(o); return `<tr><td><a href="/admin/orgs/${esc(o.id)}"><b>${esc(o.name)}</b></a></td>
                <td><code>${esc(o.code)}</code></td><td class="num">${counts[o.id] || 0}</td>
                <td class="sw">${ls.length ? ls.slice(0, 3).map((l) => `<img src="/org/${esc(o.id)}/logo/${esc(l.id)}" alt="${esc(l.label)}" title="${esc(l.label)}">`).join('') : '<span class="none">none</span>'}${o.brandLock ? '' : ' · <span class="mut">optional</span>'}</td></tr>`; }).join('')}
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
      const org = await createOrg({ name, slug: req.body.slug, ownerId: req.user.id, brandLock: req.body.brandLock !== 'off' });
      res.redirect(303, `/admin/orgs/${org.id}?created=1`);
    } catch (err) { next(err); }
  }));

  r.get('/admin/orgs/:id', auth.requireSuper, loadOrg, hydrate, ah(async (req, res) => {
    res.send(orgPage({ req, org: req.org, memberView: false, invite: inviteFrom(req),
      note: req.query.created ? 'Company created. Add its logos, then appoint an admin from the staff form below.'
        : req.query.rotated ? 'New join code issued — the old one no longer works.'
        : req.query.saved ? 'Saved.'
        : req.query.added ? 'Admin appointed. They can run the company now; you stay the owner.'
        : req.query.invited ? 'Admin created with no password. Send them the link below — they choose their own password.' : '' }));
  }));

  const manage = [auth.requireSuper, loadOrg];
  r.post('/admin/orgs/:id/rotate', ...manage, ah(async (req, res) => {
    const org = await rotateOrgCode(req.org.id);
    return flash(req, res, org.id, '', '?rotated=1');
  }));
  r.post('/admin/orgs/:id/lock', ...manage, ah(async (req, res) => {
    await updateOrg(req.org.id, { brandLock: req.body.brandLock === 'on' });
    return flash(req, res, req.org.id, '', '?saved=1');
  }));
  r.post('/admin/orgs/:id/name', ...manage, ah(async (req, res, next) => {
    const name = String(req.body.name || '').trim().slice(0, 120);
    if (!name) return res.status(400).send(orgPage({ req, org: req.org, error: 'A company needs a name.' }));
    await updateOrg(req.org.id, { name });
    return flash(req, res, req.org.id, '', '?saved=1');
  }));
  r.post('/admin/orgs/:id/members', ...manage, createProfile);
  r.post('/admin/orgs/:id/grant', ...manage, ah(async (req, res, next) => {
    const target = await getUser(req.body.userId);
    if (!target || target.orgId !== req.org.id) return res.status(400).send(layout({ title: 'No such staff member', user: req.user, body: '<div class="panel"><h1>Not a member</h1><p class="sub">Only someone who already joined this company can be made admin.</p></div>' }));
    await setOrgRole(target.id, 'admin');
    return flash(req, res, req.org.id, '', '?granted=1');
  }));
  r.post('/admin/orgs/:id/demote', ...manage, ah(async (req, res, next) => {
    const target = await getUser(req.body.userId);
    if (!target || target.orgId !== req.org.id) return next();
    await setOrgRole(target.id, 'member');
    return flash(req, res, req.org.id, '', '?saved=1');
  }));
  r.post('/admin/orgs/:id/remove', ...manage, ah(async (req, res, next) => {
    const target = await getUser(req.body.userId);
    if (!target || target.orgId !== req.org.id) return res.status(403).json({ error: 'Not a member of that company.' });
    await leaveOrg(target.id);
    return flash(req, res, req.org.id, '', '?saved=1');
  }));

  /* --------------------------------------------------------- logos */

  const logoManage = [loadOrg, ah(async (req, res, next) =>
    auth.canManageOrg(req.user, req.org.id) ? next()
      : res.status(403).send(orgPage({ req, org: req.org, memberView: !req.user.orgId, error: 'Only a company admin can change the logos.' })))];

  r.post('/org/logo-add', ...logoManage, ah(async (req, res, next) => {
    try {
      let uri = String(req.body.dataUri || '').trim();
      // the form's file input is read client-side into the textarea; a raw multipart
      // upload would need a body parser, which this app does not carry
      if (!uri) return res.redirect(303, `${back(req)}?logoerr=${encodeURIComponent('Paste a logo file first — the picker fills the field above.')}`);
      const logo = await addLogo(req.org.id, { label: req.body.label, dataUri: uri });
      void logo;
      return res.redirect(303, `${back(req)}?logo=added`);
    } catch (err) {
      if (err.status === 400) return res.redirect(303, `${back(req)}?logoerr=${encodeURIComponent(err.message)}`);
      next(err);
    }
  }));

  r.post('/org/logo-remove', ...logoManage, ah(async (req, res, next) => {
    const logos = await removeLogo(req.org.id, req.body.logoId);
    if (!logos) return next();
    return res.redirect(303, `${back(req)}?logo=removed`);
  }));

  /** Where a logo form should send you back to. */
  const back = (req) => (req.user.role === 'super' && !req.user.orgId ? `/admin/orgs/${req.org.id}`
    : req.user.role === 'super' ? `/admin/orgs/${req.org.id}` : '/company');

  /**
   * A company logo, as an image. Immutable because the id changes whenever the bytes
   * would: re-uploading is add + delete, never overwrite, so a card that is already
   * printed can never silently point at different art.
   */
  r.get('/org/:orgId/logo/:logoId', auth.requireUser, ah(async (req, res, next) => {
    try {
      const org = await getOrg(req.params.orgId);
      if (!org) return res.status(404).json({ error: 'No such company.' });
      if (req.user.role !== 'super' && req.user.orgId !== org.id) return res.status(403).json({ error: 'Not your company.' });
      const logo = findLogo(org, req.params.logoId);
      if (!logo) return res.status(404).json({ error: 'No such logo.' });
      // ?as=data hands the whole data URI to the builder, which needs the bytes inline to
      // draw a preview — /api/qr lives before the session layer and cannot resolve a logo id.
      if (req.query.as === 'data') {
        res.set('Cache-Control', 'private, max-age=86400');
        return res.type('text/plain; charset=utf-8').send(logo.dataUri);
      }
      res.set('Cache-Control', 'public, max-age=31536000, immutable');
      res.type(logo.dataUri.slice(5, logo.dataUri.indexOf(';')));
      res.send(Buffer.from(logo.dataUri.slice(logo.dataUri.indexOf(',') + 1), 'base64'));
    } catch (err) { next(err); }
  }));

  /* ------------------------------------------------------- company admin */

  const self = [loadOrg];
  const selfManage = [loadOrg, ah(async (req, res, next) =>
    (req.user.orgRole === 'admin' || req.user.role === 'super') ? next()
      : res.status(403).send(orgPage({ req, org: req.org, memberView: true, error: 'Only a company admin can change this.' })))];

  /** Rebuild the activation URL from the redirect query; the token is single-use, so
   *  a refresh re-showing the same dead link is harmless, and the alternative —
   *  stashing it server-side — would mean a session table this app does not have. */
  const inviteFrom = (req) => (req.query.invited && req.query.token
    ? { email: String(req.query.to || 'them').slice(0, 160), token: String(req.query.token).slice(0, 64),
        url: `/activate/${encodeURIComponent(String(req.query.token).slice(0, 64))}` }
    : null);

  r.get('/company', ...self, hydrate, ah(async (req, res) => {
    const note = req.query.rotated ? 'New join code issued — the old one no longer works.'
      : req.query.added ? 'Staff profile created. Give them the password you typed and ask them to change it at /account.'
      : req.query.removed ? 'They are off the staff list. Their cards stay live as personal cards.'
      : req.query.saved ? 'Company settings saved.'
      : req.query.joined ? `You joined ${req.org.name}.`
      : req.query.invited ? 'Profile created without a password — send them the link below.' : '';
    res.send(orgPage({ req, org: req.org, memberView: true, note,
      invite: inviteFrom(req) || (req.query.invited ? { email: String(req.query.to || '').slice(0, 160), url: '/activate/…' } : null),
      error: req.query.logoerr ? String(req.query.logoerr).slice(0, 200) : '' }));
  }));

  r.post('/company/rotate', ...selfManage, ah(async (req, res) => {
    const org = await rotateOrgCode(req.org.id);
    void org;
    return res.redirect(303, '/company?rotated=1');
  }));
  r.post('/company/lock', ...selfManage, ah(async (req, res) => {
    await updateOrg(req.org.id, { brandLock: req.body.brandLock === 'on' });
    return res.redirect(303, '/company?saved=1');
  }));
  r.post('/company/members', ...selfManage, ah(async (req, res, next) => {
    if (req.body.orgRole === 'admin') return res.status(403).send(orgPage({ req, org: req.org, memberView: true, error: 'Only the platform owner can appoint a company admin.' }));
    return createProfile(req, res, next);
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

  /* ------------------------------------------------------ activation */

  /**
   * The page behind a single-use link. It is reachable without a session — that is the
   * point — so the token is the only credential, and the response must not leak anything
   * beyond the profile it belongs to.
   */
  // A live activation URL is a bearer credential, so nothing about these pages may be
  // kept: not by a browser cache on a shared machine, not by a proxy, not in the history
  // of a referring site. noindex alone is not enough — it stops indexing, not storing.
  const anonTokenPage = (res) => {
    res.setHeader('Cache-Control', 'no-store, max-age=0');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    res.setHeader('Referrer-Policy', 'no-referrer');
  };

  const activationPage = ({ title, heading, body, error = '' }) => layout({
    title, user: null, noindex: true,
    body: `<div class="panel form">
      <h1>${esc(title)}</h1>
      ${error ? `<p class="msg err">${esc(error)}</p>` : ''}
      <p class="sub">${esc(heading)}</p>
      ${body}
    </div>`,
  });

  const badInvite = (res, why) => res.status(400).send(activationPage({
    title: 'That link will not work',
    heading: why,
    body: '<p class="sub">Ask your company admin to send you a new one from the staff list. Nothing about your details is shown here, by the way — the link was the only thing that knew them.</p>',
  }));

  r.get('/activate/:token', ah(async (req, res, next) => {
    try {
      anonTokenPage(res);
      const invite = await getInvite(req.params.token);
      if (!invite) return badInvite(res, 'It has already been used, or it expired. Links last seven days.');
      const user = await getUser(invite.userId);
      if (!user) return badInvite(res, 'The profile this link was for no longer exists.');
      const org = await getOrg(invite.orgId);
      res.send(activationPage({
        title: 'Set your password',
        heading: `This activates ${user.email}${org ? ` at ${org.name}` : ''}.`,
        body: `<form method="post" action="/activate/${encodeURIComponent(req.params.token)}">
          <label>Your name</label><input type="text" name="handle" maxlength="80" value="${esc(user.handle || '')}" autocomplete="name">
          <label>Password <span class="mut">— at least 10 characters</span></label>
          <input type="password" name="password" minlength="10" maxlength="200" required autocomplete="new-password">
          <label>Repeat it</label><input type="password" name="repeat" required autocomplete="new-password">
          <div class="ctl" style="justify-content:flex-start;margin-top:18px"><button class="btn" type="submit">Activate my account</button></div>
          <p class="hint">You will be signed in straight away. This link then stops working forever, and no password was ever sent by email, because there is no email here.</p>
        </form>`,
      }));
    } catch (err) { next(err); }
  }));

  r.post('/activate/:token', ah(async (req, res, next) => {
    try {
      anonTokenPage(res);
      const invite = await getInvite(req.params.token);
      if (!invite) return badInvite(res, 'It has already been used, or it expired. Ask your admin for a new link.');
      const fresh = String(req.body.password || '');
      const repeat = String(req.body.repeat || '');
      if (!auth.validPassword(fresh)) return res.status(400).send(activationPage({
        title: 'Set your password', heading: 'That password is too short.', error: 'Pick at least 10 characters.',
        body: '',
      }));
      if (fresh !== repeat) return res.status(400).send(activationPage({
        title: 'Set your password', heading: '', error: 'The two passwords do not match.', body: '',
      }));
      // consume FIRST: two browsers racing on one link must not both set a password,
      // and the loser should see "already used" rather than silently overwrite
      const spent = await consumeInvite(req.params.token);
      if (!spent) return badInvite(res, 'It has already been used.');
      const { salt, hash } = auth.hashPassword(fresh);
      await store.updateUser(spent.userId, {
        salt, hash, pending: false,
        handle: String(req.body.handle || '').trim().slice(0, 80),
      });
      await setOrgRole(spent.userId, spent.role || 'member');
      auth.setSession(res, req, spent.userId);
      res.redirect(303, '/dashboard?activated=1');
    } catch (err) { next(err); }
  }));

  /**
   * Re-send / cancel an activation link. Both take orgId from the *target*, not from the
   * caller's own membership: the platform owner sits on /admin/orgs/:id looking at a company
   * they do not belong to, and a route keyed on req.user.orgId would deny them the very
   * action the page offers. Authorisation still runs through canManageOrg on that org, so a
   * stranger passing someone else's userId gets a 403, and a member gets one too.
   */
  const inviteTarget = ah(async (req, res, next) => {
    const target = await getUser(req.body.userId);
    if (!target || !target.orgId) return res.status(403).json({ error: 'Not on a staff list.' });
    const org = await getOrg(target.orgId);
    if (!org) return res.status(403).json({ error: 'No such company.' });
    if (!auth.canManageOrg(req.user, org.id)) return res.status(403).json({ error: 'Only a company admin can do that.' });
    req.inviteTarget = target;
    req.inviteOrg = org;
    // where to bounce back to: the owner's console for a super, the company page otherwise
    req.inviteBack = req.user.role === 'super' && req.user.orgId !== org.id ? `/admin/orgs/${org.id}` : '/company';
    next();
  });

  r.post('/company/invite', inviteTarget, ah(async (req, res, next) => {
    try {
      const target = req.inviteTarget;
      if (!target.pending) {
        return res.status(409).send(orgPage({ req, org: req.inviteOrg, memberView: req.inviteBack === '/company',
          error: 'That person already set a password. There is no reset link to send — they use /account, and only they know it.' }));
      }
      const invite = await createInvite({ userId: target.id, orgId: req.inviteOrg.id, email: target.email,
        role: target.orgRole, createdBy: req.user.id });
      return res.redirect(303, `${req.inviteBack}?invited=1&to=${encodeURIComponent(target.email)}&token=${encodeURIComponent(invite.token)}`);
    } catch (err) { next(err); }
  }));

  r.post('/company/invite-cancel', inviteTarget, ah(async (req, res) => {
    await revokeInvite(req.inviteTarget.id);
    return res.redirect(303, `${req.inviteBack}?saved=1`);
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
      const dest = auth.safeNext(req.body.next || req.query.next);
      if (req.user.orgId === org.id) return res.redirect(303, dest || '/company?joined=1');
      await joinOrg(req.user.id, org.id);
      res.redirect(303, dest || '/company?joined=1');
    } catch (err) {
      if (err.status === 409) return res.status(409).send(layout({ title: 'Join a company', user: req.user, body: `<div class="panel"><h1>Already attached</h1><p class="sub">${esc(err.message)}</p></div>` }));
      next(err);
    }
  }));

  return r;
}

module.exports = { router, applyBrand, cardLogo, logoPreview };
