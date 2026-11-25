# @fixthisplz/hub

The [FixThisPlz](https://github.com/fixthisplz/fixthisplz) hub: the self-hosted server that receives the widget's reports, and the dashboard to triage and fix them. One Node process serves the HTTP API and the dashboard, with its data in one SQLite file.

> **In progress (V1), not published.** What exists today is the base: configuration, database and migrations, the first-run setup, signing in and out, the profile (name, password, sessions), the projects API (projects, allowed origins, public keys, per-project rights), the team API (invitations shown as a link to copy until e-mail arrives, roles and access, removing people), the public endpoint that receives the widget's reports, the reports API, the health checks, the OpenAPI document, and the dashboard's shell, profile with a sidebar of topics (account, password, sessions), projects screen with one page per project and a sidebar of topics (general: name, colour, archive, deletion; widget: key and snippet; allowed addresses; members and their rights), team page (people, roles and access, pending invitations), invitation page, and the inbox: the reports to triage across the projects the user reads, filtered by project and status, beside the open report on a wide screen, with the count of new reports in the rail, the reports list (every report the user reads, filtered by project, status, priority and date, in the chosen order), and the report itself: description, reporter, screenshot (full size on click), page, element, browser, console and network entries, raw context, the status as a track, the priority and the history; opening a new report marks it seen. The board and notifications come next; the design is in [`docs/specs/2026-11-24-v1-hub-design.md`](../../docs/specs/2026-11-24-v1-hub-design.md).

## Configuration

The hub reads its settings from environment variables once at start-up and refuses to start, listing every problem, when one is invalid.

| Variable | Default | Meaning |
|---|---|---|
| `FIXTHISPLZ_SECRET` | none, required | At least 32 random bytes in base64 (`openssl rand -base64 32`). The session and CSRF keys, and the keys that encrypt and hash reporter e-mails, are derived from it; changing it signs everyone out and makes the stored e-mails unreadable: their reports still open, saying an e-mail was left but can no longer be read |
| `FIXTHISPLZ_URL` | none, required | Public base URL of the hub, as the browser sees it (`https://bugs.example.com`). Writes from a browser must come from this origin |
| `FIXTHISPLZ_DATA_DIR` | `/data` | Folder of `fixthisplz.db`, its `backups/` and the reports' `screenshots/` |
| `PORT` | `3000` | Listening port |
| `SMTP_URL` | none | `smtp://` or `smtps://` URL; read and validated, e-mails are not sent yet |
| `SMTP_FROM` | `FixThisPlz <no-reply@host>` | Sender of the future e-mails |
| `FIXTHISPLZ_TRUST_PROXY` | `false` | Read the client address from `X-Forwarded-For` (behind a reverse proxy) |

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

**Invitations**: an admin invites an e-mail with a role and, for a member, the access. Until the hub sends e-mails (step 5), the invitation answers its link once, for the admin to copy and pass on. A link is valid 7 days; only a hash of its token is stored. A pending invitation can be resent, which makes a new link and invalidates the old one, or cancelled. The invited person opens the link, sets their name and password, and is signed in.

**Removing someone** deletes their account: their sessions, password and access go at once, and the invitations they still had open are cancelled. What refers to them stays, without them: an invitation they sent shows no author. Their e-mail can be invited again. An admin cannot delete their own account, and the last admin cannot be demoted, so the hub always keeps one. Roles and access can be changed later from the team page. In the invitation and access forms, chosen projects are picked from a searchable list (type part of a name, arrows, Enter), shown as pills that remove them, each with its rights in a section that folds away; the team page asks before deleting an account and says what the deletion does. An invitation whose author was deleted shows "—" as its author.

## Connect a site

1. **Create a project** (admins): Projects → New project, with a name and a colour. One project per site or app.
2. **Add the site's address** in the project's *Allowed addresses* topic, as the browser shows it: `https://www.example.com`, with the port when there is one (`http://localhost:5173`). Until one is added, the widget's reports are refused. Add each address the site is served from (production, staging, local).
3. **Copy the snippet** from the project's *Widget* topic, with npm or with a `<script type="module">` that loads the widget from jsDelivr at a pinned version. Both call `FixThisPlz.init({ endpoint, settingsUrl })` with both filled in.
4. The **endpoint** is `<FIXTHISPLZ_URL>/api/v1/projects/<public key>/reports`, and the **settings URL** `<FIXTHISPLZ_URL>/api/v1/projects/<public key>/widget-settings`, where the widget reads the project's masking setting. The Widget topic shows the public key (`pk_…`), which can be copied or replaced there (see the public keys above).
5. **Sensitive data**, in the Widget topic: *Mask sensitive data* is on by default, with a suggested list of URL parameter names (`token`, `key`, `secret`, `password`, `session`, `auth`, `code`, `email`). In every URL a report carries (the page, network requests, links…), the value of a query parameter whose name **contains** a listed name becomes `…` (`token` also masks `access_token`, `key` masks `api_key`; it also catches `keyword`: remove a name to keep such values readable); the other values stay readable, so `?mode=hub` shows as is; a readable value that carries its own query (`?next=/reset?token=…`, `redirect_uri=`, `state=`) has its listed values masked too. E-mail addresses, `Bearer` tokens, JWTs and long tokens in texts are masked too. Add or remove names (at most 50, each 1 to 64 characters without spaces or `& = # ?`), or restore the suggested list. Unchecked, **nothing** is masked, by the widget or by the hub. A change reaches the sites within about a minute, without redeploying them: the widget reads the setting each time a report starts (the answer is cached a minute), and the hub applies it again to every report it receives. A site served from the hub's own origin (the hub behind the same domain) reads it too, once that origin is among the project's allowed addresses: the browser sends no `Origin` on that request, so the hub relies on `Sec-Fetch-Site: same-origin`.

Reports then land in the inbox. The example page in [`examples/basic`](../../examples/basic) can send to a hub project: see its README's *Hub mode*.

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

`GET <FIXTHISPLZ_URL>/api/v1/projects/<public key>/widget-settings` answers `200 {"masking":{"enabled":true,"keys":["token",…]}}` (`WidgetSettings` of `report.schema.json`) to one of the project's allowed addresses: a simple `GET` without credentials or preflight, with `Access-Control-Allow-Origin` for that address, `Vary: Origin` and `Cache-Control: public, max-age=60`. It refuses like the `POST`, with `no-store`: `403 fixthisplz_not_allowed` (no CORS), `404 fixthisplz_disabled` (CORS only for the project's own addresses), and `429 fixthisplz_rate_limited` above 60 requests a minute from one client address. It reads no cookie. When the widget cannot read it (an error, a refusal, 3 seconds without an answer), it applies its own `masking` option.

## Privacy

- **Masking**: the hub applies the project's masking setting again to every report it receives, before storing it (the page URL and the context: page facts, element, console and network entries), so a request made by hand cannot skip the widget's masking. What the widget already masked with the same setting comes through unchanged.
- **Reporter e-mails** are stored only encrypted (AES-256-GCM, with a key derived from `FIXTHISPLZ_SECRET`), next to a keyed hash (HMAC-SHA-256 of the trimmed, lower-cased address, another derived key) to find a reporter's reports later without decrypting them. They are shown to the people who read the project's reports.
- **Screenshots** are files in `<data dir>/screenshots/<id>.jpg`, never served as public files: `GET /api/v1/reports/{id}/screenshot.jpg` sends one only to a signed-in user with `reports: read` on its project, with `Cache-Control: private, no-store` and `nosniff`. Deleting a project removes its reports' screenshot files with it.
- **Client addresses** are used for the rate limits in memory only: never written to the database, the disk or the log.
- **The log** never holds e-mails, descriptions, contexts or addresses; a report that could not be stored is logged with its project, its error code and the error's cause, without the report's content.

## The inbox and the reports list

The dashboard's **Inbox** lists the reports to triage (statuses `new` and `seen`) of every project where the user has `reports: read`, newest first, with the count of new ones in the rail; both are read again every minute and when the window gets the focus back. Filters: one project, and *To triage*, *New* or *Seen*, kept in the address. Rows show the excerpt, number, status, priority, project, page, age and whether a screenshot is attached; Up, Down, Home and End move through them, Enter opens one, *Show more* loads the next 50.

The open report sits beside the list on a wide screen, alone with a back link on a narrow one. It shows the description as typed, the reporter's e-mail, the screenshot (full size on click, or with its *Open full size* button; the widget burns the highlight and the annotations into it), the page, element, browser, viewport, language, the console and failed requests, the raw context, the status as a track, the priority and the history. Opening a `new` report marks it `seen` with a `POST`, so prefetching or reading the API changes nothing. With `reports: write`, the status track's steps and the priority can be changed, each change recorded in the history.

The **Reports** screen lists every report the user can read, whatever its status, so a triaged one is found again: filters by project, statuses (several), priority and the days received, newest, oldest or highest priority first, all kept in the address, with the same rows, keys and open report beside the list. Search, bulk actions and the assignee come with the tracker.

Behind them, `GET /api/v1/reports` lists the reports a user can read, filtered by project, statuses, priorities, the inbox and dates, newest, oldest or highest priority first, 50 a page with a cursor; `GET`, `PATCH /api/v1/reports/{id}`, `POST /api/v1/reports/{id}/seen`, its activity and its screenshot do the rest. A report is answered `404` to whoever cannot read its project's reports, and `403` to a reader who tries to change it. The statuses and priorities are the WordPress plugin's, hub-wide: editing them comes in the next step, with the board.

## Development

Requirements: Node 24 and pnpm, with `pnpm install` run at the repository root.

The server is built with tsup, then run from `dist/server/main.js`; there is no watch mode for it yet. From `packages/hub`:

```sh
pnpm build          # tsup builds the server into dist/server, vite build the dashboard into dist/ui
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

The OpenAPI document of every route is served at `/api/v1/openapi.json`; the health checks are `GET /health/live` and `GET /health/ready`.

## Tests

```sh
pnpm test           # in packages/hub: Vitest, the hub's tests only
pnpm typecheck
```

At the repository root, `pnpm test`, `pnpm typecheck`, `pnpm lint` and `pnpm check:catalogue` cover every package. Route tests call `createApp()` with `app.request()` on a temporary SQLite file, without a network; the helpers are in `test/helpers.ts` and listed in the [catalogue](CATALOGUE.md#test-helpers).

## Layout

```
packages/hub/
├── src/
│   ├── index.ts             # names checked by check:catalogue; not importable (no exports field)
│   ├── server/
│   │   ├── main.ts          # reads the config, opens and migrates the database, logs the setup code, serves
│   │   ├── folders.ts       # the migrations and dashboard folders, found from main
│   │   ├── app.ts           # createApp(deps): every route, testable with app.request()
│   │   ├── config.ts        # environment variables, validated with Zod
│   │   ├── crypto.ts        # key derivation and constant-time comparison
│   │   ├── log.ts           # structured JSON log
│   │   ├── access.ts        # can(), the only place project rights are decided
│   │   ├── projects.ts      # projects, origins and public keys
│   │   ├── team.ts          # the team: roles and access, removing people
│   │   ├── reports.ts       # the tracker's rules: lists, status and priority changes, history
│   │   ├── reporter-email.ts  # the reporter e-mail's encryption and keyed hash
│   │   ├── screenshots.ts   # where screenshots are stored
│   │   ├── ingest/          # protocol v1: body limit, field checks, rate limits, messages, storage
│   │   ├── auth/            # Better Auth instance, first-run setup, sign-in lockout, invitations
│   │   ├── db/              # database opening and migrations, Drizzle schema
│   │   ├── http/            # Hono middleware: session, CSRF and Origin guard, security headers, errors, dashboard
│   │   └── routes/          # thin Hono handlers, one file per resource, declared with @hono/zod-openapi
│   ├── shared/              # Zod schemas, error codes and constants used by the server and the dashboard
│   └── ui/                  # the React dashboard, built by Vite into dist/ui
├── migrations/              # Drizzle Kit migrations, applied at start-up
├── test/                    # Vitest tests; test/ui for the dashboard's pure logic
└── CATALOGUE.md             # every reusable element
```

**Business rules do not import Hono.** Route handlers only translate HTTP into calls to plain functions (`access.ts`, `projects.ts`, `team.ts`, `reports.ts`, `auth/`, `db/`, `ingest/`, and later the notification modules), so the rules are testable alone and the framework stays replaceable. Every HTTP route is declared with `@hono/zod-openapi`, so it is validated and appears in the OpenAPI document.

Before adding a helper, component or token, read the [catalogue](CATALOGUE.md); add what you make reusable to it in the same commit.

## License

[MIT](../../LICENSE)
