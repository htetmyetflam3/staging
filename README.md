# qrad — vCard QR generator

A small Node.js backend that renders **fully styled QR codes** — **22 dot styles,
21 eye styles**, gradients, transparent backgrounds, logo overlays and **12 social profile
fields**: everything the free Android QR apps gate behind a subscription. It specializes in **vCard** payloads
(digital business cards) but can encode any text.

A live **`/gallery`** page shows every style (so you never need to screenshot an app to
compare them), and `npm run verify` decodes each style to report which ones are actually
scan-reliable.

On top of the generator there is a **dynamic card** layer: save a contact as a hosted
profile at `/c/<handle>`, sign in to edit it later, and the QR you already printed keeps
working because it points at the address, not at the data.

Companies sit above that: a **super admin** creates the company and appoints an admin, the admin
adds staff profiles, and each card then prints the company name with one of the company's logos in
the middle. Shapes and colours stay the employee's own choice. See [Companies, roles and join
codes](#companies-roles-and-join-codes).

Output is a resolution-independent **SVG** (or rasterized **PNG**), so you can
drop the QR onto your own templates in any image editor — no template system
needed.

## Quick start

```bash
npm install
npm start          # http://localhost:3000
```

Open http://localhost:3000 for the builder: type your contact details, then pick a
**dot style** from a gallery of magnified previews, an **eye style** from another gallery,
a **dot size**, and the **colours** (ink + background, optional gradient) from the colour
picker. Download, or press **Save as card** to get a shareable `/c/<handle>` link.
http://localhost:3000/gallery shows every shape on one sheet.

Nothing is required to try it — accounts and card storage work out of the box against a
local JSON file (`data/db.json`, git-ignored). See [Deploying](#deploying) for Vercel + KV.

Tiles are magnified patches of a real QR, not whole codes: a 25-module grid squeezed into a
150 px box turns every shape into mush. Dot tiles show an 8-module data patch (clear of the
finder patterns and timing rows), eye tiles show one finder pattern. All tiles use the same
payload, so the module layout is identical between them and the only thing that changes is
the shape.

## Four things to choose

There is no preset layer. A look is exactly what you ask for:

| Knob | Parameter | Values |
|---|---|---|
| Dot (module) shape | `dotStyle` | 22 shapes — see below |
| Eye (finder) shape | `eyeStyle` | 21 shapes — see below |
| Ink colour | `fg` (+ `fg2`, `gradientAngle`, `useGrad`) | any hex |
| Background | `bg` | any hex, or `transparent` |
| Ink weight | `dotScale` | `null` = measured auto per shape, or 0.8–1.7 |
| Preview zoom | `crop` | `"x,y,w"` in module units — magnified patch (tiles only) |

```bash
curl "http://localhost:3000/api/qr?fn=Jane%20Doe&tel=%2B81-90-1234-5678&email=jane@example.com&dotStyle=dots&eyeStyle=circle&fg=%230d47a1&bg=%23ffffff&size=1024&format=png" -o card.png
```

```bash
curl -X POST http://localhost:3000/api/qr -H 'Content-Type: application/json' \
  -d '{"vcard":{"fn":"Jane Doe","tel":"+81-90-1234-5678","note":"Open for freelance work."},
       "dotStyle":"heart","eyeStyle":"classy-rounded","fg":"#16213e","bg":"#ffffff",
       "format":"png","size":1024}' --output card.png
```

```bash
npm run verify   # decodes every shape + logo occlusion, rewrites lib/scan-profiles.json
npm run e2e      # 199 checks over HTTP: accounts, ownership, aliases, .vcf, QR payloads,
                 #   social profiles, crisp output, companies/roles/logos/activation links
npm run seed     # demo company + super admin + company admin + one card each (see below)
```

Everything is decoded back with jsQR in `npm run verify` — the same render path the API
serves, at 1024 px and 400 px. Shapes that a strict reader rejects stay available but are
badged `decorative` in the picker, so you know to test on a phone before printing.

## API

### `POST /api/qr` — generate a QR (JSON in, SVG/PNG out)

```bash
curl -X POST http://localhost:3000/api/qr \
  -H 'Content-Type: application/json' \
  -d '{
    "vcard": {
      "fn": "Jane Doe",
      "tel": "+81-90-1234-5678",
      "email": "jane@example.com",
      "org": "Acme Inc",
      "title": "CTO"
    },
    "dotStyle": "dots",
    "eyeStyle": "circle",
    "fg": "#0d47a1",
    "fg2": "#00acc1",
    "format": "png",
    "size": 1024
  }' --output jane.png
```

### `GET /api/qr` — same thing via query params (handy for `<img>` tags)

```
GET /api/qr?payload=hello&dotStyle=rounded&eyeStyle=leaf&fg=%23b71c1c&format=png&size=1024
GET /api/qr?fn=Jane%20Doe&tel=%2B81-90-1234-5678&email=jane%40example.com&format=svg
```

### `GET /api/vcard` — preview the vCard payload text

```
GET /api/vcard?fn=Jane%20Doe&tel=%2B81-90-1234-5678
```

### `GET /api/styles` — all options, defaults and measured tiers

## Dynamic cards

A printed QR code is a promise you cannot take back. So a card has two identities:

| Field | Role | Mutable? |
|---|---|---|
| `id` | what `/api/cards/:id` edits and deletes | never |
| `slug` | the handle in `/c/<handle>`, i.e. what the QR encodes | yes, with aliases |

Renaming a handle **does not move the printed code**: the old handle stays reserved as a
permanent alias and answers `301 -> /c/<new-handle>`, and no other card can ever claim a
handle that was used before (collisions get `-1`, `-2`, …). Edit the contact all you like —
the QR on the fridge still resolves.

### Hybrid payload

The card page renders **two** codes:

1. **Primary** — encodes `https://your-host/c/<handle>` (~29 modules, version 3). Tiny, so
   every dot and eye shape scans comfortably, and the data behind it can change forever.
   Requires the host to be up.
2. **Offline copy** — encodes the vCard itself (in a `<details>` block, `?mode=inline`).
   Works with no network and no account forever, but it is **frozen at print time**.

Take whichever fits the medium: URL code for a badge you will reprint, inline vCard for a
one-off print run you never want to depend on a server.

### Contact saves

`GET /c/<handle>.vcf` is the endpoint a phone hits. It returns the vCard with
`Content-Type: text/vcard; charset=utf-8` and `Content-Disposition: inline` — that MIME type
is what makes iOS show an *Add Contact* sheet instead of a screen of text — and it is the
exact moment counted as a save (total + per-day).

## Accounts

No dependencies, no session table:

* passwords: `crypto.scryptSync` (N=16384, r=8, p=1) with a per-user salt, compared with
  `timingSafeEqual`; unknown emails still pay a dummy hash so timing does not leak accounts
* session: HMAC-SHA256 signed token in an `HttpOnly`, `SameSite=Lax` cookie (`Secure` behind
  https), 30 days, secret from `QRAD_SECRET` or a generated `data/session.key` (0600)
* mutations are guarded by an origin check (`Sec-Fetch-Site` plus `Origin` vs `Host`), so a
  third-party page cannot POST on a signed-in user's behalf
* 8 failed sign-ins per 15 minutes per IP; 10-character minimum password
* card pages carry `<meta name="robots" content="noindex,nofollow">` and `Cache-Control: no-store` —
  a public contact page is opt-in by link, not by search

### Roles

Accounts come in two kinds — `role: 'user'` and `role: 'super'` — and a `user` who belongs to a
company also carries a per-company `orgRole` of `admin` or `member`. See
[Companies, roles and join codes](#companies-roles-and-join-codes).

A card with no company behind it is still fine: `org` and `title` remain free text, so a
personal card can say anything. The company layer only exists for accounts that joined with a
code, and it is what makes a claim like "this card belongs to inflam3" verifiable.

## Card API

```
POST   /api/cards          { vcard: {…}, style: {…} }   -> 201 { card: { id, slug, url, … } }
GET    /api/cards                                       -> { cards: […], total }
GET    /api/cards/:id        (owner only)                -> { card }
PATCH  /api/cards/:id        (owner only)                -> { card }   vcard / style / slug
DELETE /api/cards/:id        (owner only)                -> { ok: true }
GET    /api/me              -> { user } including role, orgRole, org { id, name, slug, brandLock, brand }

GET    /signup /login /logout /dashboard                  server-rendered pages
GET    /c/:handle                                         public card page (301 after a rename)
GET    /c/:handle.vcf                                     the vCard itself (+1 save)
GET    /c/:handle/qr.svg?size=520[&mode=inline][&format=png]
GET    /c/:handle/qr.png?size=1024[&mode=inline]
```

`POST`/`PATCH` validate before storing: phone and email shapes, social profile schemes,
per-field length limits, and
a **whitelist** for style (`dotStyle`, `eyeStyle`, `ecLevel`, hex colours, numeric ranges) —
an unknown key is dropped, not stored. `logoSize` is clamped to 0–0.3 on cards, which is the
window `npm run verify` measured as scan-reliable, because a card is meant to be printed.
Logos must be PNG/JPEG/WebP/GIF data URIs under 256 KB.

## Companies, roles and join codes

A company owns **two things** on a member's card: the `ORG:` line and the centre logo.
Everything else — dot shape, eye shape, colours, quiet zone, correction level, logo size —
belongs to the person. That is the whole design, and it is deliberate.

```
GET    /company                      the signed-in person's company (404 without one)
POST   /company/members              admin: create a staff profile (blank password = activation link)
POST   /company/lock                 admin: require a company logo, or stop requiring it
POST   /company/rotate               admin: new join code
POST   /company/remove               admin: take someone off the staff list
POST   /company/leave                member: detach your own account

POST   /join                         an existing account attaches with a code (?next= allowed)

GET    /admin                        super only (403 for everyone else)
POST   /admin/orgs                   super: create a company
GET    /admin/orgs/:id               super only
POST   /admin/orgs/:id/members       super: create a profile, optionally as the company admin
POST   /admin/orgs/:id/grant|demote  super: appoint or revoke an admin
POST   /admin/orgs/:id/name          super: rename the company
POST   /admin/orgs/:id|rotate|lock|remove
POST   /org/logo-add                 admin or super: add a company logo
POST   /org/logo-remove              admin or super: delete one
GET    /org/:orgId/logo/:logoId      the logo as an image (`?as=data` for the data URI)

GET    /account                      change your own password (requires the current one)
```

### Roles, and what each one cannot do

| role | how they get it | can | cannot |
|---|---|---|---|
| **super** | `QRAD_SUPER_EMAIL`, or the first account on an empty store | create companies, appoint/revoke admins, rename, everything a company admin can | edit or delete anyone's card (`403`) |
| **admin** | created or promoted by a super | manage that company's logos, add staff profiles, rotate the code, remove staff | appoint another admin, open `/admin`, touch a colleague's card |
| **member** | created by their admin, or signed up with the code | their own cards, read-only view of the company | change anything about the company |

An admin cannot promote anyone, including itself — promotion lives one level up, so a leaked
staff login cannot grow into a platform owner.

### Profiles and activation links

There is no mail transport, so a profile is created rather than emailed. The admin (or you, as
super, for the first admin) types a name and an email and **leaves the password blank**: the app
creates a `pending` account with no password and prints a one-time activation link on the console.

```
GET  /activate/:token                  signed out; shows the form, noindex, never cached
POST /activate/:token                  sets the person's own password, signs them in, dies
POST /company/invite                   re-send (kills the previous link)
POST /company/invite-cancel            revoke
```

The rules that make a link safe to paste into a chat window:

* **nothing about the link is stored client-side**: `Cache-Control: no-store`,
  `X-Robots-Tag: noindex, nofollow, noarchive` and `Referrer-Policy: no-referrer` on both activation
  responses, so a shared browser's cache, a proxy, and any referring site never hold a live URL
* **128-bit token** (`crypto.randomBytes(16)`, 22 base64url chars), stored only as its
  **SHA-256** — `db.json` never contains a live link, so a leaked store is not a list of usable
  URLs (asserted against the real file in `npm run e2e`)
* **single use**: the token is consumed *before* the password is written, so two browsers racing
  on one link cannot both set a password — the loser sees "already used"
* **7-day expiry**, and **one live link per person**: re-sending deletes the old token rather than
  leaving two working URLs in an inbox
* the row shows **not activated** until it is used; a pending account cannot sign in, not even
  with an empty password, and signing up with that email says so instead of the misleading
  "already registered, try signing in"
* `/activate/:token` is reachable signed-out, which is the whole point, so the token is the only
  credential; it reveals nothing beyond the profile it was made for
* re-send and cancel authorise on the **target's** company (`canManageOrg`), not on the caller's
  own membership — otherwise the platform owner, who belongs to no company, could not use the
  button their own console renders

The optional password field still works, for a colleague standing next to you: type a temporary
password, they sign in at `/login` and change it at **`/account`**, which asks for the current
one, requires 10+ characters, confirms the repeat, and clears the session so every open tab has
to prove it knows the new password. Neither path echoes a stored password back into a page.

The join code stays as the self-serve path: `/signup` has an optional **code** field, and
`POST /join` is the same for someone who registered first. A wrong code answers `404` and **keeps
the account** — a typo must not cost someone their password. Codes are `QRAD-` plus four of the
31 characters `23456789ABCDEFGHJKMNPQRSTUVWXYZ`: no `0 O 1 I L`, because these get read aloud and
typed on a phone, and they are chosen with `crypto.randomInt` rather than `bytes % length`, which
was biased for a value that is the only secret guarding a staff list. Rotation stops new joins and
removes nobody.

### What the logo rule actually does

`org.logos` holds up to 6 marks (label + data URI, ≤256 KB each, PNG/JPEG/WebP/GIF). A card stores
**`orgLogoId`**, not a copy of the bytes, and the QR routes resolve it at render time — so when a
company replaces a blurry mark, every live card picks it up without anyone re-saving. Serving by
id is immutable (a new upload is a new id, never an overwrite) so an already-printed card can never
silently point at different art. If a logo is deleted, cards referencing it fall back to their own
`style.logo`, or to no badge.

* **Require a company logo** (the default): staff pick from the set, and a card with no explicit
  choice gets the first logo. Uploading a personal image is a `400` with an explanation, not a
  silent overwrite.
* **Not required**: the first logo prefills a *new* card only when that person did not supply an
  image of their own, and existing cards are never restyled.

The builder reflects exactly this and nothing more: the `Company` field is prefilled and
read-only, a logo row offers the company marks, and the upload is disabled only when the company
requires its own. **The shape tiles, colour fields and every other control stay usable**, because
the server no longer touches them.

### Why the brand does not reach the style

An earlier version of this feature locked the whole style: a company could own `dotStyle`,
`eyeStyle`, `fg`, `fg2`, `bg`, `gradientAngle`, `ecLevel`, `logoSize`, `logoShape`, `logoBg`,
`transparent`, and every one of them was stamped over the member's choice on every save. It was
removed, for reasons worth recording:

* **A phone-number edit reshaped the code.** `PATCH {vcard:{tel}}` rewrote eight style fields the
  owner never mentioned, so a card could move from a scan-safe shape into a decorative tier
  (`npm run verify` grades them) without anyone choosing it.
* **It broke reprinting.** A printed sticker is ink and cannot change, but the file it came from
  could no longer be reproduced after a rebrand — a reprint was a different picture from the one
  in stock, and nothing recorded which.
* **The history was gone.** `updateOrg` merges `brand` in place, so the retired look was
  unrecoverable and there was no way to tell which brand a card had been rendered under.
* **A brand is not a design system.** The thing that makes a card verifiably *from* a company is
  its name and its mark. Colours and module shapes are how a QR is tuned to print well, and the
  person holding the printer knows that better than an admin in a settings page.

`applyBrand()` is still the single place this is decided, and it is now short: set `vcard.org`,
resolve `orgLogoId`, and refuse a personal logo when the company requires its own.

### Still not built

* **One company per account.** `POST /join` for a second code answers `409` and leaves the old
  membership intact — a mistyped or stolen code cannot quietly relocate someone's staff cards.
* **Admins never touch another person's card.** Not a company admin, and not the super admin:
  `PATCH /api/cards/:id` on someone else's card is `403` for everyone but its owner.
* **No mail transport, so the link is copied by hand.** Activation links appear once, on the
  page. There is no "we sent an email" fallback and no forgotten-password reset — a pending person
  asks their admin to re-send, and anyone who has set a password uses `/account`. Building mail
  would mean a provider, deliverability, and a reset flow that is guessable by email address.
* **No revocation of an activated session.** Removing someone from the staff list drops their
  membership, but a session cookie they already hold stays valid until it expires (30 days),
  because sessions are stateless HMAC tokens with no server-side store.
* **A card made before joining stays personal**, including its logo. It is stamped with `orgId`
  only when the company is attached at create time.
* **No brand versioning.** `updateOrg` merges the record in place, so a retired logo set or an old
  company name is not recoverable. Id-referenced logos make the *art* reproducible per card, which
  is as far as it goes.

## Deploying

The same Express app runs locally and on Vercel:

* `api/index.js` re-exports `server.js`; `vercel.json` rewrites everything to it
* `app.set('trust proxy', 1)` so redirect/cookie logic sees the real protocol
* `server.js` only calls `listen()` when run directly, so the platform owns the socket

```bash
npm install -g vercel
vercel env add QRAD_SECRET production       # any long random string
vercel env add KV_REST_API_URL production   # from the Vercel KV store
vercel env add KV_REST_API_TOKEN production
vercel --prod
```

| Variable | Meaning |
|---|---|
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | use Vercel KV instead of the local file store |
| `QRAD_SECRET` | session-signing secret (otherwise generated into `data/session.key`) |
| `QRAD_SUPER_EMAIL` | email that gets `role: 'super'` on sign-up — **set this before anyone registers**: with it unset, the first account ever created owns the platform |
| `PORT` | listen port (local only; Vercel ignores it) |

`GET /api/health` reports which storage driver is live. Without KV the file driver writes
`data/db.json`, which is fine on a persistent disk and useless on serverless — deploy
without KV and every cold start is a fresh empty database.

Storage keys are flat (`u:<id>`, `ue:<email>`, `c:<id>`, `s:<slug>`, `oc:<user-id>` for the
owner index, `o:<org-id>`, `os:<org-slug>`, `k:<join-code>`, `om:<org-id>` for members,
`n:<card-id>`, `n:<card-id>:<date>`, …) and the KV
driver talks to the REST API over `fetch`, so nothing extra is installed and scan counters use
KV's atomic `INCR` rather than read-modify-write.

`@resvg/resvg-js` is a native module: if PNG export ever fails on the platform, the SVG
routes still work everywhere and `?format=png` on `/api/qr` is the only thing that needs a
fallback — the health endpoint reports `png` support.

## Payload options

| Field | Type | Description |
|---|---|---|
| `payload` | string | Raw text to encode (URL, Wi-Fi string, plain text, …) |
| `vcard` | object | vCard fields — see below. Takes precedence over flat fields |

**vCard fields:** `fn` (full name), `n` (`{family, given, additional, prefix, suffix}`),
`nickname`, `bday`, `org` (string or `{name, unit}`), `title`, `role`,
`tel` (string or `[{value, type}]`), `email`, `url`, `adr`
(`{street, city, region, zip, country, type}`), `note`, `uid`, plus `extra`
for any other verbatim vCard lines. Output is vCard 3.0 with proper escaping
and 75-octet line folding. UTF-8 (e.g. Japanese names) is supported.


## Social profiles

Twelve services, encoded as `X-SOCIALPROFILE` — the field iOS Contacts writes and Google
Contacts imports, so they arrive on the phone as tappable profiles rather than a note full of
text. Users type a **username**; the server turns it into a canonical profile URL:

```
linkedin: "ei-myat-phyo"                       -> https://www.linkedin.com/in/ei-myat-phyo
x: "@inflam3"                                  -> https://x.com/inflam3
whatsapp: "+95 9-4123 456"                     -> https://wa.me/9594123456
github: "https://github.com/inflam3"           -> kept as pasted
```

| Service | key | prefix assumed |
|---|---|---|
| LinkedIn | `linkedin` | linkedin.com/in/ |
| X / Twitter | `x` | x.com/ (written as `TYPE=twitter`, the name contacts apps expect) |
| Instagram | `instagram` | instagram.com/ |
| Facebook | `facebook` | facebook.com/ |
| GitHub | `github` | github.com/ |
| YouTube | `youtube` | youtube.com/@ |
| TikTok | `tiktok` | tiktok.com/@ |
| Telegram | `telegram` | t.me/ |
| WhatsApp | `whatsapp` | wa.me/ (digits only) |
| Dribbble | `dribbble` | dribbble.com/ |
| Behance | `behance` | behance.net/ |
| Medium | `medium` | medium.com/@ |

The list is the registry in `lib/social.js`, also served by `GET /api/styles` as `social[]`
so a client can build the form without hardcoding it.

Because these values become `<a href>` on a public page, normalisation is also the security
boundary, and it is strict:

* only `http:` / `https:` survive — `javascript:` and `data:` are rejected with 400
* URLs with embedded credentials (`https://user:pass@host`) are rejected, not silently kept
* control characters, quotes and angle brackets cannot appear in a handle
* a value that is neither a plausible handle nor an http(s) URL is rejected with a message
  naming the service ("WhatsApp needs a full number with country code") rather than stored
  as a broken link
* an empty map is meaningful: `PATCH {vcard:{social:{}}}` clears them all

Send them as `vcard.social = {…}` (JSON) or as flat params (`?linkedin=handle&github=handle`),
which is what the builder and `/api/qr` use. Blank fields are omitted from the vCard entirely,
so they cost zero modules.

## Style options

| Option | Values | Default | Description |
|---|---|---|---|
| `dotStyle` | **22 variants** (table below) | `square` | Shape of the data modules |
| `eyeStyle` | **21 variants** (table below) | `square` | Shape of the 3 finder patterns |
| `dotScale` | number | `auto` | Module size multiplier. `auto` uses a per-shape value so thin shapes stay readable |
| `bridge` | 0–0.9 | `auto` | Connector bars drawn between touching modules; rescues pointy shapes. `0` disables |
| `fg` | CSS color | `#000000` | Foreground (module) color |
| `fg2` | CSS color | — | If set, modules use a linear gradient `fg → fg2` |
| `gradientAngle` | 0–360 | `45` | Gradient direction (0 = left→right, 90 = top→bottom) |
| `bg` | CSS color or `transparent` | `#ffffff` | Background. `transparent` removes it (finder gaps stay white for contrast) |
| `quietZone` | modules | `4` | White margin around the QR |
| `ecLevel` | `L`, `M`, `Q`, `H` | `M` | Error correction. Auto-`H` when a logo is used |
| `size` | px | `1024` | Output size (SVG width/height, PNG raster size) |
| `format` | `svg`, `png` | `svg` | Output format |
| `logo` | data URI | — | Center logo image, e.g. `data:image/png;base64,…` |
| `logoSize` | 0–0.4 | `0.22` | Logo size as a fraction of the QR body |
| `logoBg` | bool | `true` | Rounded backdrop behind the logo |
| `logoBgColor` | CSS color | `#ffffff` | Backdrop color |
| `logoPadding` | fraction | `0.02` | Backdrop padding around the logo |
| `logoShape` | `rounded`, `square`, `circle` | `rounded` | Logo clipping shape |

### 22 dot styles

`square` · `rounded` · `extra-rounded` · `squircle` · `dots` · `ring` · `diamond` ·
`hexagon` · `octagon` · `triangle` · `star` · `star4` · `heart` · `drop` · `leaf` ·
`clover` · `flower` · `cross` · `plus` · `bars` · `notch` · `classy`

### 21 eye styles

`square` · `rounded` · `extra-rounded` · `squircle` · `circle` · `dot` · `ring` ·
`diamond` · `hexagon` · `octagon` · `triangle` · `star` · `star4` · `heart` · `drop` ·
`leaf` · `clover` · `flower` · `notch` · `classy` · `classy-rounded`

Every style is drawn from a shared shape library in `lib/qr.js` (`SHAPES`), so adding
a variant is ~5 lines. `classy` / `classy-rounded` round the corner facing outward on
each finder, like the paid Android apps do.

## Seeing the styles without screenshots

```bash
npm start
# open http://localhost:3000/gallery
```

The gallery renders **live from the API** — every dot style and every eye style, each tile
click-through to a 1024 px version, with a tier badge from the decode test below. The same sheets are also committed as PNGs: `samples/gallery-dots.png` and
`samples/gallery-eyes.png` (regenerate with `npm run samples`).

## Scan reliability (measured, not guessed)

```bash
npm run verify
```

Renders each style, then decodes it with **jsQR** at full size and downscaled to 420 px
(simulating a distant print). jsQR's global threshold is deliberately harsher than the
adaptive binarizers in Android/iOS scanners, so a `safe` tier is a strong signal.
Results are written to `lib/scan-profiles.json` and served at `GET /api/styles`
(`tiers.dot` / `tiers.eye`) plus shown as badges in the gallery.

Current measurement: **18/22 dot styles** and **14/21 eye styles** are `safe`;
`ring`, `star`, `star4`, `cross` (dots) and `hexagon`, `octagon`, `triangle`, `star`,
`star4`, `heart`, `flower` (eyes) are `decorative` — strict decoders reject them because
their silhouette no longer presents the 1:1:3:1:1 module ratio a finder needs. Phones
often still read them, but test before printing.

## Shape previews (`crop`)

`crop=x,y,w` rewrites only the SVG `viewBox`, so you get a magnified patch of the same
drawing — used by the pickers and `/gallery` so shapes can be judged at a glance:

```bash
curl "http://localhost:3000/api/qr?payload=HELLO&dotStyle=heart&crop=11,11,8&size=300&format=svg" -o dot-preview.svg
curl "http://localhost:3000/api/qr?payload=HELLO&eyeStyle=flower&crop=2,2,11&size=300&format=svg" -o eye-preview.svg
```

Every shape also gets a measured **dotScale window** (`npm run verify` sweeps 0.8-1.7
against a dense card at both sizes and records which values decode), served as
`dotScaleWindows` from `/api/styles` and used by the page's Dot size control to warn in red
when you drag past what was proven to scan. Windows are lists, not ranges, because some
shapes are genuinely non-contiguous — `rounded` decodes at 1.4 and 1.6 but not 1.5.
`ring`, `star`, `star4` and `cross` have no scale in that range that decodes, which is why
they are badged decorative.

Bad or out-of-range crops fall back to the whole code. It never affects downloads: the demo
page keeps `crop` out of the download/preview requests.

Near-square shapes were pulled further apart so they are distinguishable when small:
`rounded` radius 0.20 → 0.28, `extra-rounded` 0.35 → 0.50, and `squircle` now uses a steeper
superellipse (n = 5). `npm run verify` still measures every shape safe.

## Crisp output (SVG and PNG)

PNGs are rasterised at the smallest size that is a whole number of modules (requested
1024 px on a 57-module grid renders 1026 px — 18 px per module). Fractional module widths
are what make thin shapes (heart, diamond, triangle) drop out on one size and work on
another, so the renderer snaps instead. The size you actually got is in the
`X-QR-Rendered-Size` response header; SVG is unaffected (vector).

## Scannability notes

- **Logo:** keep `logoSize` ≤ ~0.3. A logo occludes modules; error correction `H`
  (auto-selected when a logo is present) recovers up to ~30% damage. Logo at 20–32%
  all pass the decode test above with `rounded` dots + `classy-rounded` eyes.
- **Decorative tiers:** use them for screen display, not for print or low light.
  When you do, keep the payload short (smaller QR version = chunkier modules),
  render at 1200+ px, use dark-on-light colors, and raise `bridge`.
- **Contrast:** total ink matters more than shape. Light foreground on dark
  background (`fg` brighter than `bg`) inverts the code — most scanners handle it,
  but some do not.
- **Quiet zone:** keep at least 2 modules; 4 is the standard.
- **Size:** PNG at 1024 px is plenty for card printing; SVG is infinitely scalable —
  prefer SVG for print templates and rasterize at final output size.

## Project layout

```
server.js           Express API (endpoints above) + mounts the card router
lib/store.js        storage driver: local JSON file, or Vercel KV when env vars exist
lib/auth.js         scrypt passwords, signed-cookie sessions, CSRF + login throttling
lib/cards.js        card router: /api/cards, /c/:handle, .vcf, per-card QR routes
lib/orgs.js         company router: /admin, /company, logos, profiles, activation, applyBrand()
lib/social.js       12 social services: handle -> canonical profile URL, scheme allowlist
lib/views.js        server-rendered layout for card / dashboard / auth pages
public/app.css      styling for those server-rendered pages
api/index.js        Vercel entry point (re-exports server.js)
vercel.json         rewrite everything to the Node handler
lib/qr.js           QR matrix + styled SVG renderer (shape library, gradient, logo)
lib/vcard.js        vCard 3.0 builder (escaping, line folding)
lib/png.js          SVG -> PNG via resvg (optional dependency)
lib/gallery.js      /gallery page builder
lib/scan-profiles.json  measured decode tiers (npm run verify)
scripts/gallery.js  contact sheets + per-style PNGs
scripts/showcase.js samples/*.png
scripts/verify.js   decode test: every shape + logo occlusion (writes lib/scan-profiles.json)
scripts/e2e.js      card + account suite over HTTP, boots the app on its own port (npm run e2e)
public/index.html   builder page: magnified dot/eye pickers, dot-size slider, colour picker,
                    save-as-card and /?card=<id> edit mode
samples/            committed example outputs
```

Adding a shape: drop a `(cx, cy, r) => pathData` entry in `SHAPES` (lib/qr.js), add its
name to `DOT_STYLES` / `EYE_STYLES`, and (for eyes) one line in `EYE_SPEC` describing the
outer / gap / centre layers. Then `npm run samples && npm run verify`.

A QR only scans reliably when one module is a whole number of pixels. The PNG path snapped
its raster size for this reason from the start (`crispSize`); the SVG path now does the same,
so a delivered file declares a size its modules divide evenly into (e.g. `?size=900` over a
29-module code comes back as `width="928"` = 32 px per module) and reports it in
`X-QR-Rendered-Size`. This matters: at 900 px the module width would be 31.03, and whether a
strict scanner survives that depends on which data bits happen to be set — a payload-length
bug that looks like "some cards just don't scan". `npm run e2e` asserts the divisibility
invariant instead of trusting it.

PNG export needs the optional `@resvg/resvg-js` package
(`npm install @resvg/resvg-js`); SVG export works without it.

