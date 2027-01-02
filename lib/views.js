'use strict';

/**
 * Server-rendered HTML for the pages that must be shareable (public cards,
 * dashboard, sign-in) — same visual language as the builder in public/.
 *
 * Every value that came from a user goes through esc(): a card's note field is
 * free text and it is rendered into a page that other people open.
 */

const CREDIT = 'This tool is created by <b>inflam3</b> for <b>Ei Myat Phyo</b>';

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (v) => String(v === null || v === undefined ? '' : v).replace(/[&<>"']/g, (c) => ENTITIES[c]);

const MARK = `
<svg class="mark" viewBox="0 0 32 32" aria-hidden="true">
  <defs><linearGradient id="mg" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="#4f7cff"/><stop offset="1" stop-color="#7c4dff"/></linearGradient></defs>
  <rect width="32" height="32" rx="8.5" fill="url(#mg)"/>
  <rect x="6" y="6" width="9" height="9" rx="2.5" fill="none" stroke="#fff" stroke-width="2.3"/>
  <rect x="9" y="9" width="3" height="3" rx="1" fill="#fff"/>
  <rect x="19" y="6" width="3" height="3" rx="1" fill="#fff"/>
  <rect x="19" y="12" width="3" height="3" rx="1" fill="#fff" opacity=".75"/>
  <rect x="6" y="19" width="3" height="3" rx="1" fill="#fff" opacity=".75"/>
  <rect x="12" y="19" width="3" height="3" rx="1" fill="#fff"/>
  <rect x="19" y="19" width="7" height="7" rx="2" fill="#fff"/>
</svg>`;

function nav(user, current) {
  const link = (href, label) =>
    `<a href="${href}"${current === href ? ' class="on"' : ''}>${esc(label)}</a>`;
  return `
  <nav class="nav">
    ${link('/', 'Builder')}
    ${link('/gallery', 'Styles')}
    ${user ? link('/dashboard', 'My cards') : link('/login', 'Sign in')}
    ${user && user.role === 'super' ? link('/admin', 'Companies') : ''}
    ${user && user.orgId ? link('/company', 'Company') : ''}
    ${user ? link('/account', 'Account') : ''}
    ${user
      ? '<form method="post" action="/logout" class="inline"><button class="btn ghost sm" type="submit">Sign out</button></form>'
      : '<a class="cta" href="/signup">Create a card</a>'}
  </nav>`;
}

function layout({ title, user = null, current = '', body, description = '', noindex = false }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
${description ? `<meta name="description" content="${esc(description)}">` : ''}
${noindex ? '<meta name="robots" content="noindex,nofollow">' : ''}
<meta name="theme-color" content="#0f172a">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='8' fill='%234f7cff'/%3E%3Crect x='6' y='6' width='9' height='9' rx='2.5' fill='none' stroke='%23fff' stroke-width='2.4'/%3E%3Crect x='9' y='9' width='3' height='3' rx='1' fill='%23fff'/%3E%3Crect x='19' y='19' width='7' height='7' rx='2' fill='%23fff'/%3E%3C/svg%3E">
<link rel="stylesheet" href="/app.css">
</head>
<body>
<header class="appbar">
  <div class="bar">
    <a class="brand" href="/">${MARK}<span class="name">qrad</span><span class="tag">vCard QR cards</span></a>
    ${nav(user, current)}
  </div>
</header>
<main class="page">
${body}
</main>
<footer class="foot">
  <div class="inner">
    <p><b>qrad</b> — styled vCard QR codes, generated on your own server.</p>
    <p class="credit">${CREDIT}</p>
  </div>
</footer>
</body>
</html>
`;
}

const initials = (name) => String(name || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

module.exports = { layout, esc, initials, CREDIT };
