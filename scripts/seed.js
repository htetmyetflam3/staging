/* Seed a demo you can click through: a company, its brand, a super admin, a company
   admin, and one card each.  Usage: node scripts/seed.js
   Idempotent — re-running only fills in what is missing, and never rotates the code. */
const store = require('../lib/store');
const auth = require('../lib/auth');
const { applyBrand, brandFrom } = require('../lib/orgs');

const SUPER = process.env.QRAD_DEMO_SUPER || 'demo@qrad.app';
const STAFF = process.env.QRAD_DEMO_STAFF || 'staff@qrad.app';
const PASS = process.env.QRAD_DEMO_PASS || 'demo-card-1234';

// brandFrom() is the same whitelist the HTTP routes use, so a typo here is dropped
// instead of storing a brand the renderer would have to guess about.
const BRAND = brandFrom({
  dotStyle: 'bars', eyeStyle: 'leaf', ecLevel: 'Q',
  fg: '#0d47a1', fg2: '#00acc1', bg: '#ffffff', gradientAngle: 90,
  logoSize: 0.26, logoShape: 'circle', logoBg: true, quietZone: 3,
});

async function account(email, handle) {
  const existing = await store.getUserByEmail(email);
  if (existing) return existing;
  // countUsers() is 0 only for the very first account, which is how a fresh store
  // gets an owner without needing QRAD_SUPER_EMAIL set in advance.
  const first = (await store.countUsers()) === 0;
  const { salt, hash } = auth.hashPassword(PASS);
  const user = await store.createUser({ email, handle, salt, hash, role: first ? 'super' : 'user' });
  console.log('  created', email, '→ role', user.role);
  return user;
}

async function findOrg(slug) {
  for (const o of await store.listOrgs()) if (o.slug === slug) return o;
  return null;
}

async function card(owner, org, fn, title, social) {
  const mine = await store.listCards(owner.id);
  if (mine.some((c) => c.vcard && c.vcard.fn === fn)) return console.log('  card exists:', fn);
  const vcard = {
    fn, title, org: org.name, tel: '+95-9-4123-456',
    email: fn.split(' ')[0].toLowerCase() + '@qrad.app', url: 'https://qrad.app',
    note: 'Demo card seeded by scripts/seed.js', social,
  };
  // same path the HTTP API uses, so the seeded card is what a staff member would get
  const applied = applyBrand(org, vcard, { ...org.brand }, { creating: true });
  const made = await store.createCard({
    ownerId: owner.id, orgId: org.id,
    slug: store.slugify(fn), vcard: applied.vcard, style: applied.style,
  });
  console.log('  card →', '/c/' + made.slug, '(' + fn + ', style ' + made.style.dotStyle + '/' + made.style.eyeStyle + ')');
}

async function main() {
  console.log('seeding', store.DATA_DIR);
  const superUser = await account(SUPER, 'inflam3');
  if (superUser.role !== 'super') console.log('  note:', SUPER, 'is a plain user — set QRAD_SUPER_EMAIL before the first sign-up to own the platform');

  let org = await findOrg('inflam3');
  if (!org) {
    org = await store.createOrg({ name: 'inflam3', slug: 'inflam3', ownerId: superUser.id, brand: BRAND, brandLock: true });
    console.log('  created company', org.name, '→ join code', org.code);
  } else {
    console.log('  company exists:', org.name, '→ join code', org.code, '· lock', org.brandLock ? 'on' : 'off');
  }

  const staff = await account(STAFF, 'Staff Member');
  if (staff.orgId !== org.id) await store.joinOrg(staff.id, org.id);
  const reloaded = await store.getUser(staff.id);
  if (reloaded.orgRole !== 'admin') {
    await store.setOrgRole(staff.id, 'admin');
    console.log('  promoted', STAFF, '→ company admin');
  }

  await card(superUser, org, 'Ei Myat Phyo', 'Founder', { linkedin: 'ei-myat-phyo', github: 'inflam3', x: 'eimyat' });
  await card(staff, org, 'Aye Aye', 'Support', { github: 'inflam3' });

  console.log('\n  super admin  : ' + SUPER + ' / ' + PASS + '  →  /admin');
  console.log('  company admin: ' + STAFF + ' / ' + PASS + '  →  /company');
  console.log('  join code    : ' + org.code + '   (enter it at /signup to join as staff)');
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
