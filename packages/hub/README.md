# @fixthisplz/hub

The [FixThisPlz](https://github.com/fixthisplz/fixthisplz) hub: the self-hosted server that receives the widget's reports, and the dashboard to triage and fix them. One Node process serves the HTTP API and the dashboard, with its data in one SQLite file.

> **In progress (V1), not published.** What exists today: configuration, database and migrations, the first-run setup, signing in and out, the profile (name, password, sessions, notifications), projects with their allowed origins, public keys, per-project rights and widget settings, the team (invitations, roles and access, removing people), the public endpoint that receives the widget's reports, the tracker (inbox, reports list, board, report page with status, priority, assignee, notes with mentions and history, bulk actions, search, CSV export, each project's statuses and priorities), the notifications (a job queue, the bell in the dashboard, e-mails to the team, per-project webhooks with their delivery log), the settings (Team, General, E-mail, Webhooks and Jobs for admins, Preferences for everyone), the health checks and the OpenAPI document. Privacy and operations (retention, reporter export and erasure, audit, backups, Docker image) come next; the design is in [`docs/specs/2026-11-24-v1-hub-design.md`](../../docs/specs/2026-11-24-v1-hub-design.md).

## Configuration

The hub reads its settings from environment variables once at start-up and refuses to start, listing every problem, when one is invalid.

| Variable | Default | Meaning |
|---|---|---|
| `FIXTHISPLZ_SECRET` | none, required | At least 32 random bytes in base64 (`openssl rand -base64 32`). The session and CSRF keys, and the keys that encrypt and hash reporter e-mails, are derived from it; changing it signs everyone out and makes the stored e-mails unreadable: their reports still open, saying an e-mail was left but can no longer be read |
| `FIXTHISPLZ_URL` | none, required | Public base URL of the hub, as the browser sees it (`https://bugs.example.com`). Writes from a browser must come from this origin |
| `FIXTHISPLZ_DATA_DIR` | `/data` | Folder of `fixthisplz.db`, its `backups/` and the reports' `screenshots/` |
| `PORT` | `3000` | Listening port |
| `SMTP_URL` | none | `smtps://user:pass@host:465` (TLS) or `smtp://…` (STARTTLS when the server offers it). It wins over a mail server set in *Settings → E-mail*. Without either, e-mails are off: invitations only show their link to copy, and nothing is queued for e-mail (see [Notifications](#notifications)) |
| `SMTP_FROM` | `FixThisPlz <no-reply@host>` | Sender of the e-mails of `SMTP_URL`, `host` being `FIXTHISPLZ_URL`'s |
| `FIXTHISPLZ_TRUST_PROXY` | `false` | Read the client address from `X-Forwarded-For` (behind a reverse proxy) |
| `FIXTHISPLZ_ALLOW_LOCAL_WEBHOOKS` | `false` | Accept webhook URLs on `http` and on private or loopback addresses, for development and the end-to-end tests' receiver. The hub logs a warning at start while it is on; never set it on a hub open to the internet |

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
- **Notifications** carry no reporter data: team e-mails call the reporter "a visitor", and webhooks send neither the reporter's e-mail, nor the screenshot, nor the context. Webhook URLs and signing secrets are stored encrypted, and a job keeps only non-secret fields once it is finished.
- **The log** never holds e-mails, descriptions, contexts or addresses; a report that could not be stored is logged with its project, its error code and the error's cause, without the report's content.

## The inbox and the reports list

The dashboard's **Inbox** lists the reports to triage (statuses `new` and `seen`) of every project where the user has `reports: read`, newest first, with the count of new ones in the rail; both are read again every minute and when the window gets the focus back. Filters: one project, and *To triage*, *New* or *Seen*, kept in the address. Rows show the excerpt, number, status, priority, project, page, age and whether a screenshot is attached; Up, Down, Home and End move through them, Enter opens one, *Show more* loads the next 50.

The open report sits beside the list on a wide screen, alone with a back link on a narrow one. It shows the description as typed, the reporter's e-mail, the screenshot (full size on click, or with its *Open full size* button; the widget burns the highlight and the annotations into it), the page, element, browser, viewport, language, the console and failed requests, the raw context, the status as a track, the priority and the history. Opening a `new` report marks it `seen` with a `POST`, so prefetching or reading the API changes nothing. With `reports: write`, the status track's steps and the priority can be changed, each change recorded in the history.

The **Reports** screen lists every report the user can read, whatever its status, so a triaged one is found again: filters by project, statuses (several), priority and the days received, newest, oldest or highest priority first, all kept in the address, with the same rows, keys and open report beside the list. The board, bulk actions, assignees, notes and search work as spec §9 says.

Behind them, `GET /api/v1/reports` lists the reports a user can read, filtered by project, statuses, priorities, the inbox and dates, newest, oldest or highest priority first, 50 a page with a cursor; `GET`, `PATCH /api/v1/reports/{id}`, `POST /api/v1/reports/{id}/seen`, its activity and its screenshot do the rest. A report is answered `404` to whoever cannot read its project's reports, and `403` to a reader who tries to change it. Each project has its own statuses and priorities, the WordPress plugin's to start with, which an admin changes in the project's *Statuses and priorities* topic.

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
| Invitation, password changed | The person concerned |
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

*Settings* (admins) holds every value the queue works with, by section: *E-mail* (e-mails per minute, description in e-mails, e-mailed links' lifetime), *Webhooks* (webhooks per project, description, timeout, delivery log) and *Jobs* (attempts, retry delays, jobs at the same time, finished jobs kept). Each value is a row with its bounds and default ("1-20 · default 6"); a change applies at once, without a restart, and the API refuses one outside its bounds (`400 hub_invalid_request`).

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

*Settings → Jobs* (admins) shows the queue as it is: a counter per state (pending, running, retry scheduled, dead) that filters the list, a filter by kind (e-mail, webhook, event, maintenance), each job with a summary that never holds an address, a URL, a token or a description ("E-mail · Assigned → Ada"), its attempts, last error and next attempt; *Retry now* on a dead job (a fresh count of attempts) or a retry scheduled (at once), *Cancel* on a pending one (dead, "Cancelled", still retryable); the daily maintenance apart, with its next run. Dead jobs keep their encrypted payload until they are deleted, so they can be sent again.

Finished jobs and old deliveries are deleted each night at 03:00 UTC; waiting and retrying deliveries are never deleted. *Settings → General* holds the hub name (1 to 60 characters, "FixThisPlz" by default), shown at the top of the rail and used in e-mail subjects and webhook payloads; the public pages keep "FixThisPlz".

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
pnpm build && pnpm e2e   # Playwright, in Chromium and Firefox, against the built hub
```

At the repository root, `pnpm test`, `pnpm typecheck`, `pnpm lint` and `pnpm check:catalogue` cover every package. Route tests call `createApp()` with `app.request()` on a temporary SQLite file, without a network; the helpers are in `test/helpers.ts` and listed in the [catalogue](CATALOGUE.md#test-helpers). Jobs run on a fake clock (`runJobs()`), e-mails go to a memory mailer, and webhooks to a receiver on `127.0.0.1`; no test asks real DNS or a real mail server.

The end-to-end tests in `e2e/` start `dist/server/main.js` on port 4391 with a temporary data folder and `FIXTHISPLZ_ALLOW_LOCAL_WEBHOOKS=true` (`e2e/global-setup.ts`), set up the admin once with the setup code it logs, then, in each browser, add a project, its address and a signed webhook in the dashboard, send a report to the public endpoint, check the signed delivery on a local receiver and see it delivered in the webhook's log. In Chromium, `e2e/responsive.spec.ts` visits every screen (dialogs, menus and the bell panel included) at 390, 768 and 1280 px and fails when the page, or a box in it, scrolls or cuts its content sideways (the board, wide tables and code excepted). Install the browsers once with `pnpm exec playwright install chromium firefox`. At the repository root, `pnpm e2e` builds every package, then runs the example's and the hub's end-to-end tests.

## Layout

```
packages/hub/
├── src/
│   ├── index.ts             # names checked by check:catalogue; not importable (no exports field)
│   ├── server/
│   │   ├── main.ts          # reads the config, opens and migrates the database, logs the setup code, starts the worker, serves
│   │   ├── folders.ts       # the migrations and dashboard folders, found from main
│   │   ├── app.ts           # createApp(deps): every route, testable with app.request()
│   │   ├── config.ts        # environment variables, validated with Zod
│   │   ├── crypto.ts        # key derivation, constant-time comparison, sealers (AES-256-GCM)
│   │   ├── log.ts           # structured JSON log
│   │   ├── access.ts        # can(), the only place project rights are decided
│   │   ├── projects.ts      # projects, origins and public keys
│   │   ├── team.ts          # the team: roles and access, removing people
│   │   ├── reports.ts       # the tracker's rules: lists, status and priority changes, history
│   │   ├── reporter-email.ts  # the reporter e-mail's encryption and keyed hash
│   │   ├── settings.ts      # hub settings: defaults, bounds, read and write
│   │   ├── notification-prefs.ts  # who wants which notification, in the hub and by e-mail
│   │   ├── screenshots.ts   # where screenshots are stored
│   │   ├── ingest/          # protocol v1: body limit, field checks, rate limits, messages, storage
│   │   ├── auth/            # Better Auth instance, first-run setup, sign-in lockout, invitations
│   │   ├── db/              # database opening and migrations, Drizzle schema
│   │   ├── jobs/            # the job queue, its worker, the daily maintenance
│   │   ├── notify/          # events, fan-out, the bell's notifications, mailer and e-mails, webhooks and their delivery log
│   │   ├── http/            # Hono middleware: session, CSRF and Origin guard, security headers, errors, dashboard
│   │   └── routes/          # thin Hono handlers, one file per resource, declared with @hono/zod-openapi
│   ├── shared/              # Zod schemas, error codes and constants used by the server and the dashboard
│   └── ui/                  # the React dashboard, built by Vite into dist/ui
├── migrations/              # Drizzle Kit migrations, applied at start-up
├── test/                    # Vitest tests; test/ui for the dashboard's pure logic
├── e2e/                     # Playwright tests against the built hub (playwright.config.ts)
└── CATALOGUE.md             # every reusable element
```

**Business rules do not import Hono.** Route handlers only translate HTTP into calls to plain functions (`access.ts`, `projects.ts`, `team.ts`, `reports.ts`, `auth/`, `db/`, `ingest/`, `jobs/`, `notify/`, `settings.ts`), so the rules are testable alone and the framework stays replaceable. Every HTTP route is declared with `@hono/zod-openapi`, so it is validated and appears in the OpenAPI document.

Before adding a helper, component or token, read the [catalogue](CATALOGUE.md); add what you make reusable to it in the same commit.

## License

[MIT](../../LICENSE)
