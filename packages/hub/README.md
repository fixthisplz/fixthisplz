# @fixthisplz/hub

The [FixThisPlz](https://github.com/fixthisplz/fixthisplz) hub: the self-hosted server that receives the widget's reports, and the dashboard to triage and fix them. One Node process serves the HTTP API and the dashboard, with its data in one SQLite file.

> **V1, version 0.1.0, released.** The hub runs as the Docker image `ghcr.io/fixthisplz/hub` or from source. It is not published to npm: its native SQLite module and Node 24 make the image and the source the supported installs. The design is in [`docs/specs/2026-11-24-v1-hub-design.md`](../../docs/specs/2026-11-24-v1-hub-design.md).

What it holds: the first-run setup; signing in with a password, an e-mailed link and [two-factor](#two-factor); the profile (name, language, password, two-factor, sessions, [API keys](#api-keys), notifications); projects with their allowed addresses, public keys, per-project rights and widget settings; the team (invitations, roles and access); the public endpoint the widget sends reports to; the tracker (inbox, reports list, board, report page with status, priority, assignee, notes with mentions and history, bulk actions, search, CSV export, each project's statuses and priorities, [good-practice tips](#tips)); the notifications (a job queue, the bell, e-mails, per-project webhooks with their delivery log); the settings (Team, General, E-mail, Webhooks, Jobs, Privacy, Security, Audit and Backups for admins, Preferences for everyone); the audit of sensitive actions, encryption at rest, retention, reporter export and erasure, backups, the health checks and `/status`; the widget served from the hub; the [management API](#the-management-api) with its reference page `/api/docs`; the dashboard and e-mails in [English and French](#languages).

## Run it with Docker

```sh
docker run -d --name fixthisplz --stop-timeout 30 -p 3000:3000 -v fixthisplz:/data \
  -e FIXTHISPLZ_SECRET="$(openssl rand -base64 32)" -e FIXTHISPLZ_URL=http://localhost:3000 \
  ghcr.io/fixthisplz/hub:0.1.0
docker logs fixthisplz     # the setup code (see First run)
```

The image is built for `linux/amd64` and `linux/arm64`; check its provenance with `gh attestation verify oci://ghcr.io/fixthisplz/hub:0.1.0 --repo fixthisplz/fixthisplz`.

To run unreleased changes, or as a contributor, build the image from the repository root (the workspace is its context), then run `fixthisplz-hub` instead of `ghcr.io/fixthisplz/hub:0.1.0`:

```sh
docker build -f packages/hub/Dockerfile -t fixthisplz-hub .
```

Keep the secret: the hub refuses to start with another one (see [Encryption at rest](#encryption-at-rest)); with Docker or Compose secrets, give `FIXTHISPLZ_SECRET_FILE` instead. The image holds the hub's production files only (`pnpm deploy`, then `scripts/prune-deploy.mjs` drops the optional peers pnpm links from the workspace) and runs Node 24 on Alpine as the unprivileged `node` user under `dumb-init`, keeps everything it writes in the `/data` volume (so it also runs with `--read-only`), listens on 3000 and checks itself with `HEALTHCHECK` on `/health/ready`. `docker stop` sends `SIGTERM`: the hub stops taking requests, lets the jobs in flight finish (up to 10 seconds), then closes the database; `--stop-timeout 30` leaves it the time to do so. The CI builds the image and runs [`scripts/docker-smoke.sh`](../../scripts/docker-smoke.sh) on it: ready on an empty read-only volume, setup code logged, widget served, not root, a clean stop within the grace, and the size under its budget.

### Compose and Caddy

[`compose.yaml`](compose.yaml) runs the hub behind [Caddy](https://caddyserver.com), which gets and renews the HTTPS certificate: point your domain at the server, write `.env` beside it with `FIXTHISPLZ_SECRET` and `FIXTHISPLZ_URL=https://<your domain>`, copy [`Caddyfile.example`](Caddyfile.example) to `Caddyfile` with your domain, then `docker compose up -d` in `packages/hub` and read the setup code with `docker compose logs hub`. The hub is then reached through Caddy only, with `FIXTHISPLZ_TRUST_PROXY=true` so the rate limits see the visitors' addresses, and `stop_grace_period: 30s`.

## Configuration

The hub reads its settings from environment variables once at start-up and refuses to start, listing every problem, when one is invalid.

| Variable | Default | Meaning |
|---|---|---|
| `FIXTHISPLZ_SECRET` | none, required | At least 32 random bytes in base64 (`openssl rand -base64 32`). The session and CSRF keys, and the keys of everything stored sealed (see [Encryption at rest](#encryption-at-rest)), are derived from it. The hub refuses to start with a secret that does not open what it sealed |
| `FIXTHISPLZ_SECRET_FILE` | none | A file holding the secret, for Docker and Compose secrets; give it or `FIXTHISPLZ_SECRET`, not both. Surrounding white space is ignored |
| `FIXTHISPLZ_SECRET_PREVIOUS` | none | The secret being replaced, during a [rotation](#changing-the-secret) |
| `FIXTHISPLZ_FORGET_SEALED_DATA` | `false` | Only [when the secret is lost](#if-the-secret-is-lost): start once with a new secret and forget what the old one sealed. A warning is logged while it is on |
| `FIXTHISPLZ_URL` | none, required | Public base URL of the hub, as the browser sees it (`https://bugs.example.com`). Writes from a browser must come from this origin |
| `FIXTHISPLZ_DATA_DIR` | `/data` | Folder of `fixthisplz.db`, its `backups/` and the reports' `screenshots/` |
| `PORT` | `3000` | Listening port |
| `SMTP_URL` | none | `smtps://user:pass@host:465` (TLS) or `smtp://…` (STARTTLS when the server offers it). It wins over a mail server set in *Settings → E-mail*. Without either, e-mails are off: invitations only show their link to copy, and nothing is queued for e-mail (see [Notifications](#notifications)) |
| `SMTP_FROM` | `FixThisPlz <no-reply@host>` | Sender of the e-mails of `SMTP_URL`, `host` being `FIXTHISPLZ_URL`'s |
| `FIXTHISPLZ_TRUST_PROXY` | `false` | Read the client address from `X-Forwarded-For` (behind a reverse proxy) |
| `FIXTHISPLZ_ALLOW_LOCAL_WEBHOOKS` | `false` | Accept webhook URLs on `http` and on private or loopback addresses, for development and the end-to-end tests' receiver. The hub logs a warning at start while it is on; never set it on a hub open to the internet |
| `FIXTHISPLZ_RESET_TWO_FACTOR` | none | An account's e-mail: at start, turns that account's [two-factor](#two-factor) off and ends its sessions, for the last admin who lost both the phone and the recovery codes. Audited by "System"; an unknown address only logs a warning. A warning is logged at every start while it is set: remove it afterwards |

Everything else (the hub name, the queue's values, each project's statuses and webhooks) is set in the dashboard and stored in the database.

## First run

When no account exists, the hub prints a **setup code** once in its log, as a JSON line:

```json
{"time":"…","level":"info","message":"no account yet: open the hub and enter this setup code","setupCode":"…"}
```

Every page then leads to `/setup`, where this code creates the first admin. There is no public sign-up afterwards. Restarting the hub before the setup draws a new code.

## Projects, rights and the team

A **project** is one site or app: a name, a colour from a small palette, a public key, and the addresses allowed to send reports. It can be archived (and unarchived) before it is deleted; an archived project receives no report and its reports stay readable. Deleting it deletes its addresses, access rows and reports from the database.

**Rights** (spec §6.3):

- An **admin** has every right, on every project and on the team.
- A **member** has rights in three areas, each `none`, `read` or `write` (read and write): `reports`, `settings` (the project, its key, its addresses and its members) and `notifications`. They get either **every project**, with one set of rights that also covers projects created later, or **chosen projects**, with one set of rights each; the other projects are invisible to them. It is one or the other, never both, and an empty choice never means every project.
- `can(actor, projectId, area, level)` in `src/server/access.ts` is the only place a right is decided. Routes call it, and list queries filter on the projects it allows (`visibleProjects()`).
- A missing right answers `404 hub_not_found` for a project the caller cannot see at all, and `403 hub_forbidden` for one they see but may not change, so ids do not leak.
- Creating and deleting projects is for admins; renaming, recolouring, archiving, the addresses and replacing the key need `settings: write`; reading a project needs any right on it, and its key needs `settings: read`.

**Public keys** have the form `pk_…` and are public: they sit in the site's pages, in the widget's `endpoint` URL that the project's Widget page shows with the snippet. Replacing a key keeps the old one working for **24 hours** by default, so the site can be updated without losing reports, or stops it at once when it leaked; an archived project's keys open nothing. Allowed addresses are origins, stored as `scheme://host[:port]`: http or https only, without path, query, fragment or wildcard, each once. The public report endpoint checks them (below).

**Invitations**: an admin invites an e-mail with a role and, for a member, the access. With SMTP, the hub e-mails the link, and the dashboard says so ("Sent to …") and still shows the link once to copy, in case the e-mail is lost; without SMTP, it only shows the link, for the admin to pass on. A link is valid 7 days; only a hash of its token is stored. A pending invitation can be resent, which makes a new link and invalidates the old one, or cancelled. The invited person opens the link, sets their name and password, and is signed in.

**Removing someone** deletes their account: their sessions, password and access go at once, and the invitations they still had open are cancelled. What refers to them stays, without them: an invitation they sent shows no author. Their e-mail can be invited again. An admin cannot delete their own account, and the last admin cannot be demoted, so the hub always keeps one. Roles and access can be changed later from the team page. In the invitation and access forms, chosen projects are picked from a searchable list (type part of a name, arrows, Enter), shown as pills that remove them, each with its rights in a section that folds away; the team page asks before deleting an account and says what the deletion does. An invitation whose author was deleted shows "—" as its author.

## Signing in

People sign in with their e-mail and password (at least 12 characters), or, while e-mail is on, with a link e-mailed from the sign-in page (see [E-mail](#e-mail)). Sessions last 7 days, renewed as they are used, in an `HttpOnly`, `Secure`, `SameSite=Lax` cookie; *Profile → Sessions* lists them and ends the others. 5 failed sign-ins per address or per account in 15 minutes lock signing in for 15 minutes.

### Two-factor

Anyone can turn on two-factor in *Profile → Two-factor*, with an authenticator app (6-digit codes every 30 seconds): the password, then a QR code (or the key to type, in groups of four, or an `otpauth://` link on a phone), then a code to confirm, then a set of **recovery codes** to copy or download before going on. Turning it on or off, or making new recovery codes, ends the person's other sessions; turning it off and new codes need the password, and turning it off sends an e-mail while e-mail is on.

Once it is on, a right password or an opened sign-in link both lead to a second step: a code from the app, or *Use a recovery code instead*. A recovery code works once, and the page says how many are left. Too many wrong codes lock the second step for a while (`429 hub_sign_in_locked`, its `Retry-After` giving the seconds left, which the page shows in minutes); a success resets the count. After a recovery code, the page says how many are left before going on.

*Settings → Security* (admins) holds the values: the failed codes before the lock (5), how long it lasts (15 minutes), the time to type the code after the password (10 minutes) and the recovery codes per set (10), each applied on the next attempt (see [Adjustable values](#adjustable-values)). There, **Required for admins** (off by default, turned on only by an admin who uses two-factor) holds every admin without it on a full-screen setup page until they turn it on: until then their requests, API keys included, answer `403 hub_two_factor_required`.

When someone loses their phone, an admin turns their two-factor off from the team page (*Turn off two-factor*, never on their own account); it ends their sessions and e-mails them. When the last admin loses both the phone and the recovery codes, start the hub once with `FIXTHISPLZ_RESET_TWO_FACTOR=<their e-mail>`, then remove the variable. During a [secret rotation](#changing-the-secret), codes fail until the rotation job has moved the two-factor keys to the new secret, at start; the [forget mode](#if-the-secret-is-lost) turns two-factor off for the accounts whose keys it cannot open.

## Languages

The dashboard and the e-mails are in English and French. The dashboard's language is the person's choice (*Profile → Account*: Automatic, English or Français; saving reloads the page), else the browser's when it asks for one of the two, else the hub's default language (*Settings → General*, set by the setup page's language). Pages before signing in follow the browser, then the default. A person's e-mails use their choice, else the default (never the browser); invitations and the Slack, Discord and Teams messages use the default. The generic JSON webhook's payload is the same whatever the language. The API's descriptions and the reference page's endpoint texts stay in English.

## Connect a site

1. **Create a project** (admins): Projects → New project, with a name and a colour. One project per site or app.
2. **Add the site's address** in the project's *Allowed addresses* topic, as the browser shows it: `https://www.example.com`, with the port when there is one (`http://localhost:5173`). Until one is added, the widget's reports are refused. Add each address the site is served from (production, staging, local).
3. **Copy the snippet** from the project's *Widget* topic: with npm, with a `<script type="module">` that loads the widget from jsDelivr at a pinned version, or with one that loads it from the hub itself (see [The widget from the hub](#the-widget-from-the-hub)). All three call `FixThisPlz.init({ endpoint, settingsUrl })` with both filled in.
4. The **endpoint** is `<FIXTHISPLZ_URL>/api/v1/projects/<public key>/reports`, and the **settings URL** `<FIXTHISPLZ_URL>/api/v1/projects/<public key>/widget-settings`, where the widget reads the project's masking, display and appearance settings. The Widget topic shows the public key (`pk_…`), which can be copied or replaced there (see the public keys above).
5. **Sensitive data**, in the Widget topic: *Mask sensitive data* is on by default, with a suggested list of URL parameter names (`token`, `key`, `secret`, `password`, `session`, `auth`, `code`, `email`). In every URL a report carries (the page, network requests, links…), the value of a query parameter whose name **contains** a listed name becomes `…` (`token` also masks `access_token`, `key` masks `api_key`; it also catches `keyword`: remove a name to keep such values readable); the other values stay readable, so `?mode=hub` shows as is; a readable value that carries its own query (`?next=/reset?token=…`, `redirect_uri=`, `state=`) has its listed values masked too. E-mail addresses, `Bearer` tokens, JWTs and long tokens in texts are masked too. Add or remove names (at most 50, each 1 to 64 characters without spaces or `& = # ?`), or restore the suggested list. Unchecked, **nothing** is masked, by the widget or by the hub. A change reaches the sites within about a minute, without redeploying them: the widget reads the setting when the page loads (the answer is cached a minute), and the hub applies it again to every report it receives. A site served from the hub's own origin (the hub behind the same domain) reads it too, once that origin is among the project's allowed addresses: the browser sends no `Origin` on that request, so the hub relies on `Sec-Fetch-Site: same-origin`.
6. **Appearance and display**, in the Widget topic: when the button shows and how it looks. Each change is saved at once, and a preview shows the button and the report dialog.
   - **Button display**: *Always shown* (the default); *Hidden*, where reports open only from the review link; or *Shown after the review link*, where the button stays hidden until someone opens the review link, then shows in that person's browser for a number of days (30 by default, 1 to 365).
   - **Review links**: one per allowed address, ready to copy, such as `https://www.example.com/?fixthisplz`. Adding `?fixthisplz` or `#fixthisplz` to the address of any page of the site opens a report on that page, even with the button hidden; send it to the people who test the site. The name `fixthisplz` can be changed (1 to 32 characters: `a-z`, `0-9` and `-`).
   - **Appearance**: the button's position, label, icon (from a built-in set), size and colour, the accent colour, the dialog theme (the visitor's system, light or dark) and the corner radius, each with its default and bounds. The text on a colour is black or white, whichever reads better.
   - Sites see a change within about a minute, since the widget's answer is cached that long. Only snippets that set `settingsUrl` follow these settings, as the hub's snippets do. Options set in the page's code win over the hub: a site whose `init()` sets `button.position`, for example, keeps that position, and its own CSS on `fixthisplz-widget` overrides the hub's colours. See the widget's [Hub settings](../widget/README.md#hub-settings).

Reports then land in the inbox. The example page in [`examples/basic`](../../examples/basic) can send to a hub project: see its README's *Hub mode*.

### The widget from the hub

The hub serves the widget's CDN build, the version it was built with, so a site needs no outside CDN: `<FIXTHISPLZ_URL>/widget.js` redirects to `/widget/index.js`, which imports its chunks from beside it. Any site may load these files (`Access-Control-Allow-Origin: *`, `Cross-Origin-Resource-Policy: cross-origin`, no cookie read); `index.js` and the redirect are revalidated each time, so a hub update reaches the sites at once, and the chunks, named by their content, are cached for good. A site with a Content-Security-Policy needs the hub's origin in `script-src` (for the widget) and in `connect-src` (for the reports and the settings).

## The public endpoint

`POST <FIXTHISPLZ_URL>/api/v1/projects/<public key>/reports` speaks the submission protocol v1 of [`@fixthisplz/schema`](../schema) unchanged: a widget pointed at another protocol v1 endpoint (such as the example's) only changes its `endpoint`.

It **accepts** `multipart/form-data` of at most 6 MiB with these fields:

| Field | |
|---|---|
| `description` | Required, not blank, at most 5,000 characters; line breaks kept, control characters dropped |
| `context` | Required: JSON of at most 64 KiB, valid against `report.schema.json` |
| `reporter_email` | Optional, a valid address of at most 254 characters |
| `screenshot` | Optional: a JPEG (recognised from its bytes, not its name) of at most 5 MiB and 40 million pixels |
| `website` | The honeypot: when filled, the answer is `201 {"id":0,"number":""}` and nothing is stored |
| `captcha_token` | Ignored: the hub uses no captcha in V1 |

A stored report answers `201 {"id": 4512, "number": "#12"}`: reports are numbered per project.

It **refuses**, always with `{ code, message }` and a code from the schema's `errorCodes`:

| Status | Code | When |
|---|---|---|
| 404 | `fixthisplz_disabled` | Unknown key, archived project, or a replaced key past its 24 hours |
| 403 | `fixthisplz_not_allowed` | The `Origin` is missing or not one of the project's allowed addresses |
| 413 | `fixthisplz_too_large` | The request (by `Content-Length`, then by counting the bytes that arrive, before parsing) or the screenshot is too large |
| 422 | `fixthisplz_invalid`, `fixthisplz_invalid_context`, `fixthisplz_bad_type` | Not multipart, a missing or invalid field, an invalid context, a screenshot that is not a JPEG or has too many pixels |
| 429 | `fixthisplz_rate_limited` | More than 10 requests a minute from one client address (every request counts), or 100 stored reports an hour for the project |
| 500 | `fixthisplz_store_failed`, `fixthisplz_save_failed` | The screenshot or the report could not be written; nothing is left behind |

Messages are in English or French from `Accept-Language`; the widget shows a 422's message to the reporter.

CORS (the `POST` and its `OPTIONS` preflight) is granted to the project's allowed addresses only, without credentials, with `Vary: Origin`; refusals carry no CORS header, except `fixthisplz_disabled` from one of the key's project's own allowed addresses (an archived project, a replaced key past its grace), so the widget can tell the reporter that reporting is switched off. The endpoint reads no cookie, and the dashboard's session, CSRF and `Origin` guard do not apply to it. The rate limits are kept in memory, so they start again when the hub restarts. An IPv6 client counts by its /64, which it usually holds whole, and an IPv4-mapped address as its IPv4 address. Behind a reverse proxy, set `FIXTHISPLZ_TRUST_PROXY=true` so the client address is the last `X-Forwarded-For` entry; otherwise every report seems to come from the proxy.

### Widget settings

`GET <FIXTHISPLZ_URL>/api/v1/projects/<public key>/widget-settings` answers `200 {"masking":{"enabled":true,"keys":["token",…]},"display":{"mode":"hidden"},"appearance":{"buttonColor":"#0A7D33"}}` (`WidgetSettings` of `report.schema.json`; `display` and `appearance` hold only the values that differ from the defaults, and are left out when none does) to one of the project's allowed addresses: a simple `GET` without credentials or preflight, with `Access-Control-Allow-Origin` for that address, `Vary: Origin` and `Cache-Control: public, max-age=60`. It refuses like the `POST`, with `no-store`: `403 fixthisplz_not_allowed` (no CORS), `404 fixthisplz_disabled` (CORS only for the project's own addresses), and `429 fixthisplz_rate_limited` above 60 requests a minute from one client address. It reads no cookie. When the widget cannot read it (an error, a refusal, 3 seconds without an answer), it applies its own options.

## The management API

Everything the dashboard does goes through the management API under `/api/v1`, which scripts and tools use too. Its OpenAPI document is served at `/api/v1/openapi.json`, and **`/api/docs`** is its reference page, open to anyone: the routes by section, who may call each one, their fields and error codes, and examples in curl, PHP, JavaScript and Python with a key read from `FIXTHISPLZ_KEY`.

### API keys

A script calls the API with a personal key, made in *Profile → API keys*: a name, read-only or not, an expiry (30 days, 90 days, 1 year, a date or never, within the longest lifetime of *Settings → Security*), and the password. The key (`sk_…`) is shown once, with a curl line to try it; the hub keeps only its hash.

```sh
curl -H "Authorization: Bearer $FIXTHISPLZ_KEY" https://bugs.example.com/api/v1/reports
```

- A key has **the rights of its owner**, read again on every request: when the owner loses a project, the key does too, and a deleted owner's keys are deleted. A **read-only** key answers `403 hub_key_read_only` to anything but `GET` and `HEAD`.
- With an `Authorization: Bearer sk_…` header, cookies are ignored (any other `Authorization` header, such as a fencing proxy's HTTP Basic, leaves the session cookie to decide) and the `Origin` and CSRF checks do not apply. A wrong, expired or revoked key answers `401 hub_unauthenticated`.
- Some routes take a session only and answer `403 hub_key_not_allowed` to a key: setup, signing in and out, the e-mailed links, the password, sessions, two-factor and the keys themselves, so a leaked key cannot make keys. The reference page marks them.
- Limits from *Settings → Security*: keys per person (10), requests a minute per key (120, then `429 hub_rate_limited`), and invalid keys per client address in a window (20 in 15 minutes) before every key from that address is refused for the rest of it.
- A key's list row shows its name, `sk_` and 8 characters, read-only or not, created, expires and last used (written at most once a minute). The owner revokes it in *Profile → API keys*, an admin any key in *Settings → Security*. While e-mail is on, a new key e-mails its owner; creating and revoking are audited, and every audited change made with a key names the key.

## Privacy

- **Masking**: the hub applies the project's masking setting again to every report it receives, before storing it (the page URL and the context: page facts, element, console and network entries), so a request made by hand cannot skip the widget's masking. What the widget already masked with the same setting comes through unchanged.
- **Reporter e-mails** are stored only sealed (see below), next to a keyed hash (HMAC-SHA-256 of the trimmed, lower-cased address, another derived key) to find a reporter's reports later without decrypting them. They are shown to the people who read the project's reports.
- **Screenshots** are sealed files in `<data dir>/screenshots/<id>.sealed`, never served as public files: `GET /api/v1/reports/{id}/screenshot.jpg` sends one only to a signed-in user with `reports: read` on its project, with `Cache-Control: private, no-store` and `nosniff`. Deleting a project removes its reports' screenshot files with it.
- **Client addresses** are used for the rate limits in memory only: never written to the database, the disk or the log.
- **Notifications** carry no reporter data: team e-mails call the reporter "a visitor", and webhooks send neither the reporter's e-mail, nor the screenshot, nor the context. Webhook URLs and signing secrets are stored encrypted, and a job keeps only non-secret fields once it is finished.
- **Deleted data does not linger**: the database is opened with `secure_delete` on (with FTS5's own `secure-delete` option on the search index), so deleted text is overwritten rather than left in free pages, and the WAL is checkpointed after a retention run or an erasure.
- **Files**: the hub creates its files (the database, screenshots, backups, the erasure ledger) with umask `077`, readable by its own user only, in Docker or not.
- **Breached passwords**: *Settings → Security → Breached passwords* (admins, off by default) refuses a new password that appeared in a known data breach, at the setup, when accepting an invitation, changing a password or resetting it. It calls an outside service, [Have I Been Pwned](https://haveibeenpwned.com/API/v3#PwnedPasswords)'s range API, with k-anonymity: only the first 5 hex characters of the password's SHA-1 are sent (with `Add-Padding: true`), and the answer is compared in the hub; the password and its full hash are never sent, logged or stored. If the service fails or does not answer within the timeout set there (3 s by default, 1-10 s), the password is accepted and the log says `breached-password check failed`.
- **The log** never holds e-mails (not even the one typed at a failed sign-in, which names the account by its id when it exists), descriptions, contexts or addresses; a report that could not be stored is logged with its project, its error code and the error's cause, without the report's content.

### Encryption at rest

Sealed with AES-256-GCM, each with a key of its own derived from the secret (HKDF): reporter e-mails, the tokens of queued e-mails, the mail server's password, webhook URLs and signing secrets, and screenshots (a binary `FTP1` header, the IV, the ciphertext and its tag). Screenshots stored before this version (`<id>.jpg`) are sealed by a one-off job of the queue (*Maintenance · Screenshot sealing*); they are served meanwhile. Not sealed, so search and lists work: descriptions, page URLs, contexts and the team's e-mail addresses; put the data folder on an encrypted volume for those.

The database keeps a **key check**, a constant sealed with the secret. At every start the hub opens it, and refuses to start when it does not open, with a message naming the three ways out below. A hub upgraded from an earlier version writes it at its first start, once a sealed value opens with the secret; values an earlier secret had sealed (a secret changed before this version) are then forgotten as the forget mode does, and the audit says so.

#### Changing the secret

1. Stop the hub. Put the current secret in `FIXTHISPLZ_SECRET_PREVIOUS` and a new one (`openssl rand -base64 32`) in `FIXTHISPLZ_SECRET`, then start it.
2. Sealed values open with either secret; new ones are sealed with the new one. A job of the queue (*Maintenance · Secret rotation*) seals every stored value again with the new secret, 500 of each kind at a time, then audits "Rotated the secret" and logs `secret rotated, remove FIXTHISPLZ_SECRET_PREVIOUS`.
3. Remove `FIXTHISPLZ_SECRET_PREVIOUS` and restart. Everyone signs in again: sessions end with the old secret.

#### If the secret is lost

Start once with a new `FIXTHISPLZ_SECRET` and `FIXTHISPLZ_FORGET_SEALED_DATA=true`. What the old secret sealed is forgotten: reporter e-mails and their hashes, sealed screenshots (the report says why they are gone), the mail server's password (enter it again in *Settings → E-mail*), queued e-mails with a token (dead, "Secret changed"), and webhook URLs: each webhook is disabled with a new signing secret and shows "URL lost: enter it again". The audit records it with the counts. Then remove the variable: while it is set the hub logs a warning (with a secret that matches, it changes nothing).

### Retention

The daily maintenance, at the maintenance hour, applies the retention values of *Settings → Privacy*; *Apply now* there runs it at once (*Maintenance · Retention* in the queue), and the page says what the next run would remove. Counted from the day a report is done (reports that are not done are never deleted):

- **Done reports** (months): the report goes with its history, notes, mentions, notifications, search entry, screenshot file and the queue's copies of it (waiting e-mails and fan-outs whose event names it, webhook deliveries carrying it, their log included). A waiting event that names it among other reports goes whole.
- **Screenshots of done reports** (days): the file goes; the report says "Screenshot removed (retention)".
- **Reporter e-mails of done reports** (days, 90 by default): the e-mail and its hash go; the report says "E-mail removed (retention)".
- **Closed invitations** (days after acceptance, cancellation or expiry): the row goes, with the address it held.
- **Audit entries** (days).

Every run also deletes expired sessions and sign-in links, temporary files older than an hour and screenshot files whose report is gone (after a restore). Rows go 500 at a time; a step that fails is logged and the others still run. The run is audited by System ("Applied the retention") with what it removed.

### Reporter requests

*Settings → Privacy → Reporter requests* (admins) answers a reporter who asks what the hub holds about them, or to erase it. The address is sent only in request bodies, never in an address, the log or the audit (which records the counts and the report ids).

- **Find** lists the reports the address left, in every project (by its hash, whatever its case or spaces), and below them the reports whose description mentions it, to tick one by one.
- **Export** downloads a ZIP: `reports.json` (per report the project, number, dates, description, page, status and its history; for the address's own reports also the context as stored, the e-mail, and `screenshots/<project id>-<number>.jpg`) and the screenshots. A ticked report by someone else keeps their e-mail, context and screenshot out. *Include team notes* adds the notes, their authors and mentions shown as "Team member"; the team's names and e-mails are never in it.
- **Erase…** deletes the reports as the retention does, or anonymises them: the number, status, priority, assignee, history and notes stay; the e-mail, screenshot, description ("Erased at the reporter's request"), context (reduced to the minimal valid one) and page address (reduced to its origin) go, and the report shows a banner. Both modes remove the queue's copies. The number of reports is typed to confirm.
- **The erasure ledger**, `<data dir>/erasures.jsonl`, keeps one line per erasure (its time, mode and report ids; no address), written to the disk before the answer. At every start the hub applies it again to reports created before each line, so restoring an older backup over the database does not bring erased data back: restore the database file only, never an older copy of this file.

### Audit

*Settings → Audit* (admins) lists who did what, newest first, 50 at a time: sign-ins (successful, failed or locked out, only for an existing account), password and session changes, two-factor (turned on or off, reset, new recovery codes), API keys (created, revoked), the team's invitations, roles and access, projects (created, deleted, archived, key replaced, addresses, masking), webhooks (named by their URL hint), settings changes (each value from and to; the mail server's password only as "changed"), job retries and cancels, deleted reports and CSV exports, reporter searches, exports and erasures (counts and report ids, never the address) and retention runs. Each entry keeps the name of its author and of its project as they were, so it still reads once they are deleted ("former member"); the hub's own work is "System", and a change made with an API key names the key (never the key itself). It is filtered by kind, person, project and dates. An entry never holds a password, token, URL, secret, typed e-mail or description, and is never changed; only its retention (*Settings → Privacy*) removes it. Entries are written in the transaction of the change they record (`recordAudit()`), so a change that fails leaves none.

## The inbox and the reports list

The dashboard's **Inbox** lists the reports to triage (statuses `new` and `seen`) of every project where the user has `reports: read`, newest first, with the count of new ones in the rail; both are read again every minute and when the window gets the focus back. Filters: one project, and *To triage*, *New* or *Seen*, kept in the address. Rows show the excerpt, number, status, priority, project, page, age and whether a screenshot is attached; Up, Down, Home and End move through them, Enter opens one, *Show more* loads the next 50.

The open report sits beside the list on a wide screen, alone with a back link on a narrow one. It shows the description as typed, the reporter's e-mail, the screenshot (full size on click, or with its *Open full size* button; the widget burns the highlight and the annotations into it), the page, element, browser, viewport, language, the console and failed requests, the raw context, the status as a track, the priority and the history. Opening a `new` report marks it `seen` with a `POST`, so prefetching or reading the API changes nothing. With `reports: write`, the status track's steps and the priority can be changed, each change recorded in the history.

The **Reports** screen lists every report the user can read, whatever its status, so a triaged one is found again: filters by project, statuses (several), priority and the days received, newest, oldest or highest priority first, all kept in the address, with the same rows, keys and open report beside the list. The board, bulk actions, assignees, notes and search work as spec §9 says.

Behind them, `GET /api/v1/reports` lists the reports a user can read, filtered by project, statuses, priorities, the inbox and dates, newest, oldest or highest priority first, 50 a page with a cursor; `GET`, `PATCH /api/v1/reports/{id}`, `POST /api/v1/reports/{id}/seen`, its activity and its screenshot do the rest. A report is answered `404` to whoever cannot read its project's reports, and `403` to a reader who tries to change it. Each project has its own statuses and priorities, the WordPress plugin's to start with, which an admin changes in the project's *Statuses and priorities* topic.

### Tips

Short good-practice notes sit where they apply: in the inbox with new reports (triage first), on a report without an owner (one owner per bug), by the priority field, when *Duplicate* is chosen, by an empty note composer, in a project's allowed addresses, statuses and notifications, in *Settings → Privacy* and in *Profile → API keys*. Each has *Hide this tip*. *Settings → Preferences* has *Show the tips* and *Show the hidden tips again*, for each person; an admin hides them for everyone with *Show tips to everyone* in *Settings → General*.

## Notifications

A change that notifies (a new report, a status change, an assignment, a note that mentions someone) queues one **event** in the same transaction, so a refused change sends nothing. The queue's worker then works out, as rights stand at that moment, the in-hub notifications, e-mails and webhook deliveries it gives: the notifications are written at once, each e-mail and delivery is a job of its own. Changes the hub makes by itself (a deleted status moving its reports, an unassignment because rights changed) and New → Seen notify nobody.

### The queue

Jobs live in the database and are run by a worker inside the hub's process, so they survive a restart without another service. A job is claimed with a 2-minute lease: one cut off by a crash or a stop runs again once its lease ends. Delivery is therefore **at least once**: a crash between a send and its record sends again, so receivers drop duplicates by the event id.

A failed attempt is tried again after the next retry delay; after the last attempt the job is dead, and shown as failed. A permanent failure is dead at once: an SMTP 5xx answer, an HTTP 4xx other than 408 and 429, a webhook URL that now resolves to a private address. `Retry-After` on 429 and 503 is followed, up to the longest retry delay. On `SIGTERM` or `SIGINT` the hub stops taking jobs and waits up to 10 seconds for those in flight.

### The bell

The bell at the top of the rail (in the top bar on narrow screens) shows each person's unread notifications. A click opens a panel of the newest ones (full screen on a phone): opening one goes to its report (to the list for a bulk change) and marks it read; *Mark all as read* and *See all* (`/notifications`, with an Unread filter) are there too. The inbox keeps its meaning: reports to triage.

| Notification | To |
|---|---|
| New report | The people who read the project's reports and want new reports in the hub for it (by default: everyone) |
| Assigned | The new assignee, unless they assigned themselves ("Ada assigned you #12 · Shop"; one for a bulk assignment) |
| Mentioned | Each person a note mentions, except its author |
| Status changed | The assignee of a report whose status changed, unless they changed it (one per assignee for a bulk change) |

They work without a mail server. The same rights apply as for e-mail, and when they are read again: a notification of a project whose reports the person no longer reads is left out, and one whose report or note was deleted is gone. An open dashboard asks for the unread count every refresh interval of *Settings → General* (30 seconds by default); notifications are kept for that page's retention (90 days by default, or forever), then deleted by the daily maintenance.

### E-mail

With a mail server (`SMTP_URL`, or the one set in *Settings → E-mail*), the hub e-mails:

| E-mail | To |
|---|---|
| New report | The people who read the project's reports and follow its new reports (by default: the admins) |
| Assigned | The new assignee, unless they assigned themselves; a bulk assignment sends one e-mail listing the reports |
| Mentioned | Each person a note mentions, except its author, while they still read the project's reports; an edited note e-mails only the people it newly mentions |
| Status changed | The assignee of a report whose status changed, unless they changed it, if they turned it on (off by default); a bulk change sends one e-mail listing their reports |
| Invitation, password changed, API key created, two-factor turned off | The person concerned |
| Password reset, sign-in link | The person who asked, from *Forgot your password?* and *E-mail me a sign-in link* on the sign-in page |

Who receives a team e-mail is checked again when it is sent: someone who lost the right, was unassigned or whose mention was deleted gets nothing. Team e-mails have a plain and an HTML part, the hub name in their subject (`[Acme bugs] New report #12 · Shop`), the description cut at the e-mail excerpt length, a link to the report, and `List-Unsubscribe` to *Profile → Notifications*, where each person chooses, in the hub and by e-mail, new reports, assignments, mentions and status changes of their reports, and new reports per project. The reporter is always "a visitor": their e-mail address never appears. The SMTP password never reaches the log or the dashboard.

*Settings → E-mail* (admins) shows whether e-mail is on and sets the mail server: host, port, security (none, STARTTLS, TLS), user, password (stored encrypted, never shown again, only replaced or removed) and sender. A save applies at once, without a restart; with `SMTP_URL` set, the screen is read-only and says so. *Send a test* e-mails the admin at once. Removing the server turns e-mail off: e-mails still waiting fail with "E-mail is off", and can be retried from *Settings → Jobs*.

While e-mail is on, the sign-in page offers *Forgot your password?* and *E-mail me a sign-in link*. Both answer "If an account uses this address, we sent it a link" whatever the address, and send nothing for an unknown one; at most 3 links per address and 10 requests per client address in 15 minutes (beyond that, `429 hub_rate_limited`). A link works once, for the lifetime set in *Settings → E-mail* (30 minutes by default; a change applies to the links already sent), and its page uses it only when its button is clicked, so a mail scanner opening it does not use it up. A new password ends every session of the account and sends "password changed".

### Webhooks

A project's *Notifications* topic (with any notifications right and `reports: read`, since webhooks carry the reports; hidden entirely without them, and changing needs `notifications: write`) lists its webhooks, up to the per-project maximum. Each has a URL, a format, the events it sends and an on/off switch:

- **Formats**: generic JSON, signed; Slack, Discord or Microsoft Teams (their incoming webhook URLs). A bulk action sends one event per report in generic JSON and one summary message in the chat formats.
- **Events**: `report.created`, `report.status_changed` (not New → Seen), `report.assigned` (not an unassignment); *Send a test* sends `test` at once and shows the receiver's answer.
- **URLs**: `https` only, without a user or password, and every address the host resolves to must be public, checked when it is saved and again on the address actually connected to. Redirects are not followed; any answer other than 2xx is a failure; the receiver has the webhook timeout to answer. URLs are stored encrypted, as chat URLs are secrets themselves, and lists show only a hint (`hooks.slack.com/…/a1b2`).
- **Payload**: the hub's name and URL, the project, the report (id, number, link, page, status with `isDone` and `isResolved`, priority, assignee), the change, the actor's name and the description cut at the webhook excerpt length. **No reporter data**: no e-mail, no screenshot, no context.

A generic JSON delivery looks like this:

```http
POST /hook HTTP/1.1
Content-Type: application/json
X-FixThisPlz-Event: report.created
X-FixThisPlz-Delivery: 42
X-FixThisPlz-Webhook-Version: 1
X-FixThisPlz-Signature: sha256=5d0c…

{"version":1,"id":"evt_…","event":"report.created","timestamp":"2026-11-26T10:00:00.000Z",
 "hub":{"name":"Acme bugs","url":"https://bugs.example.com"},"project":{"id":3,"name":"Shop"},
 "report":{"id":4512,"number":12,"url":"https://bugs.example.com/reports/4512","pageUrl":"https://shop.example.com/cart",
  "excerpt":"The Buy now button does nothing.","status":{"key":"new","label":"New","isDone":false,"isResolved":false},
  "priority":{"key":"normal","label":"Normal"},"assignee":null},
 "change":null,"actor":null}
```

`X-FixThisPlz-Signature` is the HMAC-SHA256 of the raw body with the webhook's signing secret, shown once when the webhook is added, then revealed or replaced from its dialog. A receiver checks it on the bytes it received, before parsing them:

```js
import { createHmac, timingSafeEqual } from "node:crypto";

/** Whether a body came from the hub: its signature header matches the webhook's secret. */
export function isFromHub(rawBody, signatureHeader, secret) {
	const expected = Buffer.from(`sha256=${createHmac("sha256", secret).update(rawBody).digest("hex")}`);
	const received = Buffer.from(signatureHeader ?? "");
	return received.length === expected.length && timingSafeEqual(received, expected);
}
```

Then it drops an `id` it has already handled (delivery is at least once) and can refuse an old `timestamp`, to stop replays. Fields may be added within version 1; removing or renaming one makes version 2.

Each webhook has its **delivery log**: every delivery, newest first, with its event, state (waiting, retrying, delivered, failed, skipped), the receiver's status code and time, its attempts, the next try, and the error or the start of the answer. A finished delivery can be redelivered: the same event id, with a new timestamp and signature. A delivery whose webhook was turned off in the meantime is skipped; deleting a webhook deletes its log.

### Adjustable values

*Settings* (admins) holds every value the queue works with, by section: *E-mail* (e-mails per minute, description in e-mails, e-mailed links' lifetime), *Webhooks* (webhooks per project, description, timeout, delivery log) and *Jobs* (attempts, retry delays, jobs at the same time, finished jobs kept, the maintenance hour); *Privacy* holds the retention values, *Security* the two-factor and API key values, *Backups* the daily backup's, and *General* the hub name, the bell's values, the default language and the tips. Each value is a row with its bounds and default ("1-20 · default 6"); a change applies at once, without a restart, and the API refuses one outside its bounds (`400 hub_invalid_request`).

| Value | Default | Bounds |
|---|---|---|
| Attempts before giving up | 6 | 1–20 |
| Retry delays | 1 min, 5 min, 30 min, 2 h, 12 h | Each 10 s–48 h, one after each failed attempt but the last |
| Jobs at the same time | 4 | 1–16 |
| Finished jobs kept | 30 days | 1–365 days, or forever |
| E-mails per minute, hub-wide | 60 | 1–1000; the others wait without using an attempt |
| Description in e-mails | 300 characters | 0–1000 (0 leaves it out) |
| E-mailed links valid for | 30 min | 5–1440 min |
| Webhooks per project | 5 | 1–50; lowering it keeps the existing ones |
| Description in webhooks | 140 characters | 0–500 (0 leaves it out) |
| Webhook timeout | 5 s | 1–30 s |
| Deliveries kept per webhook | 100 | 10–1000, or all |
| Delivery log kept | 30 days | 1–365 days, or forever |
| Maintenance hour | 3 (03:00 UTC) | 0–23, UTC |
| Done reports kept, counted from done | Forever | 1–120 months, or forever |
| Screenshots of done reports kept | As long as the report | 1–3650 days, or as long as the report |
| Reporter e-mails of done reports kept | 90 days | 1–3650 days, or forever |
| Closed invitations kept (accepted, cancelled or expired) | 30 days | 1–365 days, or forever |
| Audit entries kept | 365 days | 30–3650 days, or forever |
| Daily backup | On | On or off |
| Daily backups kept | 7 | 1–90, or all |
| Before-migration copies kept | 3 | 1–20, or all |
| Low disk space warning below | 1024 MB | 100–102400 MB |
| Bell refresh interval | 30 s | 10–600 s |
| Notifications kept | 90 days | 1–365 days, or forever |
| Default language | The setup page's language, else English | English or French |
| Show tips to everyone | On | On or off |
| Breached-password check | Off | On or off |
| Breached-password check waits for the service | 3 s | 1–10 s; then the password is accepted |
| Two-factor required for admins | Off | On or off; on only by an admin who uses it |
| Failed codes before the second step locks | 5 | 3–20, per account |
| Second step locked for | 15 min | 1–1440 min |
| Time to type the code after the password | 10 min | 2–30 min |
| Recovery codes per set | 10 | 5–20; applies to the next set made |
| API keys per person | 10 | 1–100; lowering it keeps the existing ones |
| Longest API key lifetime | 365 days | 1–3650 days, or no limit; applies to new keys |
| Requests per minute per API key | 120 | 10–6000 |
| Invalid API keys per client address | 20 | 5–1000, within the window below |
| Window of the invalid API keys | 15 min | 1–1440 min |

*Settings → Jobs* (admins) shows the queue as it is: a counter per state (pending, running, retry scheduled, dead) that filters the list, a filter by kind (e-mail, webhook, event, maintenance), each job with a summary that never holds an address, a URL, a token or a description ("E-mail · Assigned → Ada"), its attempts, last error and next attempt; *Retry now* on a dead job (a fresh count of attempts) or a retry scheduled (at once), *Cancel* on a pending one or a retry scheduled (dead, "Cancelled", still retryable; never the daily maintenance); the daily maintenance apart, with its next run. Dead jobs keep their encrypted payload until they are deleted, so they can be sent again.

Finished jobs and old deliveries are deleted by the daily maintenance, after the retention (above) and before the daily backup ([Backups and restore](#backups-and-restore)), at the maintenance hour (03:00 UTC by default); moving the hour moves the next run at once; waiting and retrying deliveries are never deleted. *Settings → General* holds the hub name (1 to 60 characters, "FixThisPlz" by default), shown at the top of the rail and used in e-mail subjects and webhook payloads; the public pages keep "FixThisPlz".

## Backups and restore

The daily maintenance ends with a backup of the database, `backups/fixthisplz-<date>.db` in the data folder: SQLite's online backup, page by page, so the public endpoint is not blocked, written to a temporary file, checked with `PRAGMA quick_check`, set to `0600`, then renamed. It is skipped, and recorded as failed ("Not enough disk space"), when the disk's free space is under twice the database's size. *Settings → Backups* (admins) shows the last result and when, the next run, the free disk space, and the files with *Download* and *Delete* (both audited); *Back up now* writes `fixthisplz-<date>-<time>-manual.db` at once (one backup at a time: `409 hub_backup_running` meanwhile). The newest daily backups and before-migration copies are kept by their counts (7 and 3 by default, see [Adjustable values](#adjustable-values)); manual backups are kept until an admin deletes them. Turning the daily backup off stops the daily files, not the pruning, nor the copies made before a migration.

A backup holds the database only: screenshots are files named by their report, never changed, so copy the whole data folder (`fixthisplz.db`'s backups, `screenshots/` and `erasures.jsonl`) off the server regularly; a backup that stays on the same disk does not survive the disk.

To **restore**: stop the hub, copy the backup over `fixthisplz.db` and remove `fixthisplz.db-wal` and `fixthisplz.db-shm`, start the hub with the same secret. The erasure ledger is applied again at start, so an erasure made after the backup still holds; a report whose screenshot file is gone says "Screenshot no longer available", and the next daily maintenance removes the screenshot files whose report the backup does not have. Keep `erasures.jsonl` as it is: never restore an older copy of it.

A low disk space (under *Low disk space warning below*) or a failed last backup puts a warning dot on *Settings* in the rail and on *Backups*, for admins; there is no bell notification.

## Health

- `GET /health/live`: `200 {"status":"ok"}` while the process answers, never cached. For a container's liveness.
- `GET /health/ready`: `200 {"status":"ok","checks":{…}}` when the database answers, every migration is applied, the data folder and `screenshots/` are writable and the hub is not stopping; else `503 {"status":"unavailable","checks":{…}}`, each check `ok` or `failed`, never a path, a version or a count. On `SIGTERM` the hub answers 503 at once, then stops. For a load balancer and the image's `HEALTHCHECK`.
- `GET /api/v1/status` (admins): the soft signals, which never make the hub not ready, since a single instance has nowhere else to go: the version, the free disk space and whether it is under the warning, the dead jobs and how long the oldest due job has waited, the last backup's result and the next one, a secret rotation in progress.

## Development

Requirements: Node 24 and pnpm, with `pnpm install` run at the repository root.

The server is built with tsup, then run from `dist/server/main.js`; there is no watch mode for it yet. The build copies the widget's CDN build, so build the widget first (`pnpm --filter "@fixthisplz/hub..." build` at the root builds the hub with its workspace dependencies). From `packages/hub`:

```sh
pnpm build          # tsup builds the server into dist/server, vite build the dashboard into dist/ui, then the widget's CDN build is copied into dist/widget
FIXTHISPLZ_SECRET="$(openssl rand -base64 32)" \
FIXTHISPLZ_URL=http://localhost:5173 \
FIXTHISPLZ_DATA_DIR=./data \
pnpm start          # node dist/server/main.js, on PORT (3000)
```

Copy the setup code from the log. Then, in a second terminal, start the dashboard with hot reload:

```sh
pnpm exec vite      # http://localhost:5173, proxies /api to http://localhost:3000
```

`FIXTHISPLZ_URL` is the Vite address here because the browser talks to Vite, which forwards `/api` to the hub with the page's `Origin`; the session cookie stays same-origin. To use the built dashboard instead, set `FIXTHISPLZ_URL=http://localhost:3000` and open the hub directly: it serves `dist/ui` itself. `data/` is ignored by git; delete it to start again from the setup.

The dashboard's fonts, Bricolage Grotesque and Inter (SIL Open Font License), come from the `@fontsource-variable` packages: `src/ui/styles.css` declares their Latin subset and Vite bundles the files into `dist/ui/assets`, as the CSP allows fonts from the hub only.

After a change to the Drizzle schema in `src/server/db/schema/`, `pnpm db:generate` writes the migration into `migrations/`. The hub applies pending migrations at start-up, after copying the database file to `backups/before-migration-<time>.db`.

The OpenAPI document of every route is served at `/api/v1/openapi.json` and read on `/api/docs` (see [The management API](#the-management-api)); the health checks are described in [Health](#health).

## Tests

```sh
pnpm test           # in packages/hub: Vitest, the hub's tests only
pnpm typecheck
pnpm build && pnpm e2e   # Playwright, in Chromium and Firefox, against the built hub
```

At the repository root, `pnpm test`, `pnpm typecheck`, `pnpm lint` and `pnpm check:catalogue` cover every package. Route tests call `createApp()` with `app.request()` on a temporary SQLite file, without a network; the helpers are in `test/helpers.ts` and listed in the [catalogue](CATALOGUE.md#test-helpers). Jobs run on a fake clock (`runJobs()`), e-mails go to a memory mailer, and webhooks to a receiver on `127.0.0.1`; no test asks real DNS or a real mail server.

The end-to-end tests in `e2e/` start `dist/server/main.js` on port 4391 with a temporary data folder and `FIXTHISPLZ_ALLOW_LOCAL_WEBHOOKS=true` (`e2e/global-setup.ts`), and serve the production build of [`examples/basic`](../../examples/basic) on port 4392 as the site reports come from. A setup project creates the admin once with the setup code it logs and seeds what every screen shows. The journeys run in Chromium and Firefox (`--project=chromium --project=firefox`): a report sent with the widget from the example page, triaged, moved on the board by keyboard and delivered to a signed webhook on a local receiver (`journey.spec.ts`); a member who sees only their chosen project (`member.spec.ts`); API keys and two-factor sign-in (`keys-2fa.spec.ts`); the dashboard in French (`language.spec.ts`); the Appearance and display section saving its changes (`widget-display.spec.ts`), and those changes reaching the example page: the button hidden, the review link, then the button revealed in the hub's look and kept after a reload (`display-journey.spec.ts`). The layout checks run in Chromium (`--project=layout`): every screen at 390, 768 and 1280 px in English and French without sideways scrolling (`responsive.spec.ts`), axe on every screen in both themes and down to 320 px (`a11y.spec.ts`), and the keyboard paths (`keyboard.spec.ts`); see [`docs/accessibility.md`](../../docs/accessibility.md). Install the browsers once with `pnpm exec playwright install chromium firefox`. At the repository root, `pnpm e2e` builds every package, then runs the example's and the hub's end-to-end tests.

## Layout

```
packages/hub/
├── src/
│   ├── index.ts             # names checked by check:catalogue; not importable (no exports field)
│   ├── server/
│   │   ├── main.ts          # reads the config, opens and migrates the database, logs the setup code, starts the worker, serves
│   │   ├── folders.ts       # the migrations, dashboard and widget folders, found from main
│   │   ├── app.ts           # createApp(deps): every route, testable with app.request()
│   │   ├── config.ts        # environment variables, validated with Zod
│   │   ├── crypto.ts        # key derivation, constant-time comparison, keyrings (AES-256-GCM, rotation)
│   │   ├── log.ts           # structured JSON log
│   │   ├── access.ts        # can(), the only place project rights are decided
│   │   ├── projects.ts      # projects, origins and public keys
│   │   ├── team.ts          # the team: roles and access, removing people
│   │   ├── reports.ts       # the tracker's rules: lists, status and priority changes, history
│   │   ├── reporter-email.ts  # the reporter e-mail's encryption and keyed hash
│   │   ├── settings.ts      # hub settings: defaults, bounds, read and write
│   │   ├── audit.ts         # the audit: recordAudit() in the change's transaction, listAudit()
│   │   ├── notification-prefs.ts  # who wants which notification, in the hub and by e-mail
│   │   ├── screenshots.ts   # sealed screenshot files: write, read, remove
│   │   ├── security.ts      # key check, refusal to start, the rotation's reseal, the forget mode
│   │   ├── retention.ts     # the retention of Settings → Privacy and the daily clean-up
│   │   ├── privacy.ts       # reporter requests: search, export, erasure, the erasure ledger
│   │   ├── zip.ts           # a store-only ZIP writer, for the reporter's export
│   │   ├── backups.ts       # the daily and manual backups, their pruning, list, download and delete
│   │   ├── status.ts        # the soft signals of GET /status
│   │   ├── ingest/          # protocol v1: body limit, field checks, rate limits, messages, storage
│   │   ├── auth/            # Better Auth instance, first-run setup, sign-in lockout, invitations
│   │   ├── db/              # database opening and migrations, Drizzle schema
│   │   ├── jobs/            # the job queue, its worker, the daily maintenance
│   │   ├── notify/          # events, fan-out, the bell's notifications, mailer and e-mails, webhooks and their delivery log
│   │   ├── http/            # Hono middleware: session, CSRF and Origin guard, security headers, errors, dashboard, widget
│   │   └── routes/          # thin Hono handlers, one file per resource, declared with @hono/zod-openapi
│   ├── shared/              # Zod schemas, error codes and constants used by the server and the dashboard
│   └── ui/                  # the React dashboard, built by Vite into dist/ui
├── migrations/              # Drizzle Kit migrations, applied at start-up
├── test/                    # Vitest tests; test/ui for the dashboard's pure logic
├── e2e/                     # Playwright tests against the built hub (playwright.config.ts)
├── Dockerfile               # the image, built from the repository root (.dockerignore there)
├── scripts/                 # prune-deploy.mjs, run by the Dockerfile
├── compose.yaml             # the hub behind Caddy (Caddyfile.example)
└── CATALOGUE.md             # every reusable element
```

**Business rules do not import Hono.** Route handlers only translate HTTP into calls to plain functions (`access.ts`, `projects.ts`, `team.ts`, `reports.ts`, `auth/`, `db/`, `ingest/`, `jobs/`, `notify/`, `settings.ts`), so the rules are testable alone and the framework stays replaceable. Every HTTP route is declared with `@hono/zod-openapi`, so it is validated and appears in the OpenAPI document.

Before adding a helper, component or token, read the [catalogue](CATALOGUE.md); add what you make reusable to it in the same commit.

## License

[MIT](../../LICENSE)
