/* Seed a demo you can click through: a company, two logos, a super admin, a company admin,
   a staff member and their cards.   Usage: node scripts/seed.js
   Idempotent — re-running only fills in what is missing, and never rotates the code.

   Run it BEFORE `npm start`, not during: the file store reads data/db.json once at boot. */
const store = require('../lib/store');
const auth = require('../lib/auth');
const { applyBrand } = require('../lib/orgs');

const SUPER = process.env.QRAD_DEMO_SUPER || 'demo@qrad.app';
const ADMIN = process.env.QRAD_DEMO_ADMIN || 'staff@qrad.app';
const STAFF = process.env.QRAD_DEMO_STAFF || 'amina@qrad.app';
const PENDING = process.env.QRAD_DEMO_PENDING || 'newcomer@qrad.app';
const PASS = process.env.QRAD_DEMO_PASS || 'demo-card-1234';

/* Two real 2×2 / 4×4 PNGs so the logo row and the badge preview have something to show. */
const LOGOS = [
  ['Main mark', 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFUlEQVR42mP8z8AwxYCBgWEqAwMDHwMDAxMA//8AAVcA/Q=='],
  ['Icon only', 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAAKklEQVR42mP8z8BQz0AEYBxVSF+FAP5FDvcfRYWgAAAAAElFTkSuQmCC'],
];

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

async function card(owner, org, fn, title, social, logoId) {
  const mine = await store.listCards(owner.id);
  if (mine.some((c) => c.vcard && c.vcard.fn === fn)) return console.log('  card exists:', fn);
  const vcard = {
    fn, title, org: org.name, tel: '+95-9-4123-456',
    email: fn.split(' ')[0].toLowerCase() + '@qrad.app', url: 'https://qrad.app',
    note: 'Demo card seeded by scripts/seed.js', social,
  };
  // each person picks their own look; the company only supplies name + mark
  const style = { dotStyle: title === 'Founder' ? 'dots' : 'heart', eyeStyle: 'classy-rounded', fg: '#16213e', bg: '#ffffff' };
  const applied = applyBrand(org, vcard, style, { creating: true, orgLogoId: logoId || null });
  const made = await store.createCard({
    ownerId: owner.id, orgId: org.id, orgLogoId: applied.orgLogoId,
    slug: store.slugify(fn), vcard: applied.vcard, style: applied.style,
  });
  console.log('  card →', '/c/' + made.slug, '(' + fn + ' · ' + made.style.dotStyle + '/' + made.style.eyeStyle +
    ' · logo ' + (made.orgLogoId ? (store.findLogo(org, made.orgLogoId) || {}).label : 'own') + ')');
}

async function main() {
  console.log('seeding', store.DATA_DIR);
  const superUser = await account(SUPER, 'inflam3');
  let joinedSuper = false;
  if (superUser.role !== 'super') {
    console.log('  note:', SUPER, 'is a plain user — whoever registers first on an empty store owns the platform, or set QRAD_SUPER_EMAIL');
  }

  let org = await findOrg('inflam3');
  if (!org) {
    org = await store.createOrg({ name: 'inflam3', slug: 'inflam3', ownerId: superUser.id, brandLock: true });
    console.log('  created company', org.name, '→ join code', org.code);
  } else {
    console.log('  company exists:', org.name, '→ join code', org.code, '· logo required:', org.brandLock ? 'yes' : 'no');
  }

  for (const [label, dataUri] of LOGOS) {
    if (store.orgLogos(org).some((l) => l.label === label)) continue;
    try {
      await store.addLogo(org.id, { label, dataUri });
      console.log('  logo added:', label);
    } catch (e) { console.log('  logo skipped:', label, '—', e.message); }
  }
  org = await store.getOrg(org.id);

  const admin = await account(ADMIN, 'Line Manager');
  if (admin.orgId !== org.id) await store.joinOrg(admin.id, org.id);
  if ((await store.getUser(admin.id)).orgRole !== 'admin') {
    await store.setOrgRole(admin.id, 'admin');
    console.log('  appointed', ADMIN, '→ company admin (only a super can do this)');
  }

  // the demo owner is also a person of the company, so their card shows up in the
  // console like anyone else's. the app itself cannot make this mistake: POST /api/cards
  // takes orgId from the session, never from the caller.
  if (superUser.orgId !== org.id) { await store.joinOrg(superUser.id, org.id); joinedSuper = true; }
  if (joinedSuper || (await store.getUser(superUser.id)).orgRole !== 'member') {
    await store.setOrgRole(superUser.id, 'member');
    console.log('  joined', SUPER, 'to ' + org.name, 'as staff (you are also its owner)');
  }

  // one profile left un-activated, so the console shows the pending state and the
  // activation link is there to actually click in the preview
  const pending = await store.getUserByEmail(PENDING);
  if (!pending) {
    const { salt, hash } = { salt: null, hash: null };
    const created = await store.createUser({ email: PENDING, handle: 'Newcomer', salt, hash, role: 'user', pending: true });
    await store.joinOrg(created.id, org.id);
    await store.setOrgRole(created.id, 'member');
    const invite = await store.createInvite({ userId: created.id, orgId: org.id, email: PENDING, role: 'member', createdBy: superUser.id });
    console.log('  pending profile', PENDING, '→ /activate/' + invite.token);
  } else {
    console.log('  pending profile exists:', PENDING, pending.pending ? '(not activated)' : '(activated)');
  }

  const staff = await account(STAFF, 'Amina');
  if (staff.orgId !== org.id) await store.joinOrg(staff.id, org.id);
  if ((await store.getUser(staff.id)).orgRole !== 'member') await store.setOrgRole(staff.id, 'member');

  await card(superUser, org, 'Ei Myat Phyo', 'Founder', { linkedin: 'ei-myat-phyo', github: 'inflam3', x: 'eimyat' }, null);
  const firstLogo = store.orgLogos(org)[0];
  await card(admin, org, 'Aye Aye', 'Support', { github: 'inflam3' }, firstLogo && firstLogo.id);
  const secondLogo = store.orgLogos(org)[1];
  await card(staff, org, 'Noe Noe', 'Sales', {}, secondLogo && secondLogo.id);

  console.log('\n  super admin  : ' + SUPER + ' / ' + PASS + '  →  /admin       (create companies, appoint admins)');
  console.log('  company admin: ' + ADMIN + ' / ' + PASS + '  →  /company     (logos, staff, join code)');
  console.log('  staff        : ' + STAFF + ' / ' + PASS + '  →  /company     (read-only)');
  console.log('  not yet activated: ' + PENDING + ' — open its /activate/… link (printed above) and set a password');
  console.log('  join code    : ' + org.code + '   (optional at /signup)');
  console.log('\n  restart the server after seeding — data/db.json is read once at boot.');
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
