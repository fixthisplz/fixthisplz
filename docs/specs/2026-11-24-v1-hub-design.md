# V1 hub: design

**Status:** V1 built: steps 1 to 7 done (step 7 on 2026-11-27); the release (§12, RELEASING.md) waits for the maintainer's go
**Roadmap stage:** V1, see the [README](../../README.md#roadmap). Tududi task `sz09gn1gghn7akx`.
**Inputs:** the [V0 spec](2026-11-24-v0-extract-design.md) (protocol v1), the abandoned dashboard V0 draft, never committed (server rules reused here), the inventory of the WordPress plugin's tracker, and the [design mockup](../design/hub-v1-mockup.html).

## 1. Goal

`@fixthisplz/hub` is the self-hosted server of FixThisPlz: one container that receives reports from the widget and gives a team a small tracker to triage and fix them. V1 ports the plugin's tracker and adds what WordPress used to provide: accounts, projects and keys, e-mail delivery, and a job queue.

### Done means

1. `docker run -p 3000:3000 -v fixthisplz:/data -e FIXTHISPLZ_SECRET=… -e FIXTHISPLZ_URL=… ghcr.io/fixthisplz/hub` starts a hub; the first visit creates the first admin (§6.1).
2. An admin creates a project, adds the site's address, pastes the widget snippet into the site, and the reports arrive in the inbox.
3. The team triages them in the list, the board and the report page (status, priority, assignee, notes, history), within the rights each member was given (§6.3).
4. E-mails and webhooks go out for the plugin's events, and a failed webhook is retried.
5. Unit, integration and end-to-end tests pass in CI, including widget → hub → dashboard.

## 2. Scope

### In

- Public endpoint: protocol v1, unchanged (§7.1).
- Accounts: first-run setup, invitations, password and sign-in link, two-factor (TOTP and recovery codes), sessions, personal API keys (§6).
- Languages: the dashboard and the e-mails in English and French (§9, §10.1); in-app good-practice tips (§9).
- Roles: admin and member, member access per project or for every project (§6.3).
- Projects: public key, allowed addresses, members (§8).
- Tracker: inbox, list, board, report page, statuses and priorities per project, assignee, notes with mentions, history, bulk actions, CSV export (§9).
- Notifications: in the hub (the bell), by e-mail and by webhooks (generic signed JSON, Slack, Discord, Teams) through a retried job queue that admins can watch and act on; the mail server set in the dashboard or by `SMTP_URL` (§10).
- Privacy: a per-project masking rule (on by default: the values of URL parameters whose names contain a listed word, e-mail addresses and tokens), applied by the widget before sending and again by the hub on reception; reporter e-mail encrypted at rest; retention and purge; export and erasure of one reporter's data (§11).
- Management API v1 with OpenAPI documentation and its reference page `/api/docs`, used by the dashboard itself (§7.2).
- Docker image published to `ghcr.io`, health checks, backups (§12).

### Out (as in the README)

- V2: reporter status page and magic link, *needs info* questions, resolution notes sent to the reporter.
- V3: Slack/Discord/Teams **apps** and two-way sync (GitHub, GitLab, Linear, Jira). V1 only posts incoming webhooks.
- Postgres (§5.3), several hub instances, importing the plugin's reports, SSO.

## 3. Stack

Chosen with the maintainer: assembled libraries rather than a full framework, so every piece is widely known and replaceable.

| Concern | Choice | Why |
|---|---|---|
| HTTP server | [Hono](https://hono.dev) on `@hono/node-server` | Small, typed, Web-standard `Request`/`Response`, testable with `app.request()` without a network |
| API contracts | Zod 4 with `@hono/zod-openapi` | One definition gives validation, TypeScript types for the dashboard, and the OpenAPI document |
| Report validation | Ajv 2020 against `report.schema.json` | The schema stays the single source, as in V0 |
| Authentication | [Better Auth](https://better-auth.com) with its Drizzle adapter | Password, sign-in link, sessions and two-factor are Better Auth's (two-factor as its `twoFactor` plugin, §6.2); nothing hand-made around passwords or sessions. Personal API keys are the one exception: Better Auth 1.7 moved its key plugin to a separate package, so the hub keeps them in a small table of its own, hashed as invitation tokens are (§6.5) |
| Authorisation | Our code: one table and `can()` (§6.3) | Our rights depend on data (per project), not on fixed roles |
| Database | SQLite (`better-sqlite3` or `node:sqlite`, see §15) with Drizzle ORM and Drizzle Kit migrations | One file, no database server, typed queries |
| E-mail | Nodemailer over SMTP | The standard; works with any provider |
| Jobs | A `jobs` table and an in-process worker (§10.4) | Retries survive a restart without Redis |
| Dashboard | React 19 + Vite, React Router, TanStack Query; plain CSS with the mockup's tokens | Interactive views (board drag and drop, bulk actions, live counts) talk to the same API as scripts |
| Tests | Vitest, Playwright | Same tools as the widget |

Node ≥ 24 (the CI already runs it). The hub is published as a container image (`ghcr.io/fixthisplz/hub`, §12) once V1 is validated, and runs from source; it is not published to npm (`private: true`: a native `better-sqlite3` and Node 24 only make the image the supported install). Its version follows the other packages (0.1.0 for V1; "V1" names the roadmap stage and protocol v1, not a version number).

```
packages/hub/
├── src/
│   ├── server/
│   │   ├── main.ts          # reads the config, migrates, starts the worker and the server
│   │   ├── app.ts           # createApp(deps): every route, testable with app.request()
│   │   ├── config.ts        # environment variables, validated with Zod at start-up
│   │   ├── db/              # Drizzle schema, migrations, queries per domain
│   │   ├── auth/            # Better Auth instance, setup, invitations
│   │   ├── access.ts        # can(), the only place rights are decided
│   │   ├── ingest/          # protocol v1: parse, validate, store
│   │   ├── reports/         # tracker rules: statuses, triage, activity, export
│   │   ├── notify/          # events, e-mail and webhook senders, payload formats
│   │   ├── jobs/            # queue, worker, recurring jobs
│   │   ├── settings.ts      # hub settings: defaults, bounds, read and write
│   │   └── routes/          # thin Hono handlers, one file per resource
│   ├── shared/              # Zod schemas and types used by the server and the dashboard
│   └── ui/                  # the React dashboard, built by Vite into dist/ui
├── test/
└── CATALOGUE.md
```

Business rules (`access.ts`, `ingest/`, `reports/`, `notify/`, `jobs/`, `settings.ts`) do not import Hono: handlers only translate HTTP to calls. This keeps the rules testable alone and the framework replaceable.

## 4. Configuration (environment)

| Variable | Default | Meaning |
|---|---|---|
| `FIXTHISPLZ_SECRET` | none, required | At least 32 random bytes (base64). The keys for sessions and for everything sealed at rest (§11.1) are derived from it with HKDF. The server refuses to start without it, and from step 6 also when it does not open what the database sealed (§11.1). Never generated or stored by the hub |
| `FIXTHISPLZ_SECRET_FILE` | none | A file holding the secret (Docker and Compose secrets); give it or `FIXTHISPLZ_SECRET`, not both. Surrounding white space is ignored |
| `FIXTHISPLZ_SECRET_PREVIOUS` | none | The secret being replaced, during a rotation (§11.1): sealed values open with either, new ones are sealed with `FIXTHISPLZ_SECRET`, and the reseal job moves every stored value to it, then logs that the variable can be removed |
| `FIXTHISPLZ_FORGET_SEALED_DATA` | `false` | For a lost secret only: starts once with a new secret and forgets what the old one sealed (§11.1). Each effect is audited; remove it afterwards (a warning is logged while it is on) |
| `FIXTHISPLZ_URL` | none, required | Public base URL of the hub (`https://bugs.example.com`), used in links and cookies |
| `FIXTHISPLZ_DATA_DIR` | `/data` | Folder of `fixthisplz.db`, `screenshots/` and `backups/` |
| `PORT` | `3000` | Listening port |
| `SMTP_URL` | none | `smtps://user:pass@host:465` (TLS), or `smtp://…` (STARTTLS when the server offers it). When set, it wins over the mail server of Settings → E-mail, which then shows it read-only (§10.1). Without it and without a mail server in the settings, e-mails are off: no e-mail job is queued, invitations only show their link to copy, "Forgot your password?" and the sign-in link are hidden |
| `SMTP_FROM` | `FixThisPlz <no-reply@host>` | Sender, with `SMTP_URL` only (the settings' mail server has its own sender) |
| `FIXTHISPLZ_TRUST_PROXY` | `false` | Read the client address from `X-Forwarded-For` (behind a reverse proxy) |
| `FIXTHISPLZ_ALLOW_LOCAL_WEBHOOKS` | `false` | Accept webhook URLs on `http` and on private or loopback addresses, for development and the end-to-end receiver. A warning is logged at start while it is on |
| `FIXTHISPLZ_RESET_TWO_FACTOR` | none | An account's e-mail: at start, turns that account's two-factor off and ends its sessions (§6.2), for the last admin who lost both the phone and the recovery codes. Audited `two_factor.reset` by "System"; an unknown address only logs a warning. A warning is logged at every start while it is set: remove it afterwards |

Everything else (hub name, mail server, retention, backups, statuses, notifications) is set in the dashboard and stored in the database (§10.6).

## 5. Data

### 5.1 Tables

Better Auth owns `user`, `session`, `account`, `verification` and, from step 7, `twoFactor` (its own schema, generated into our Drizzle schema with `npx auth@1.7.28 generate`). Our tables:

```sql
user            -- Better Auth's, plus: role TEXT NOT NULL ('admin' | 'member');
                --   two_factor_enabled INTEGER NOT NULL DEFAULT 0 (the twoFactor plugin's, step 7)
twoFactor       -- Better Auth's (step 7): id, user_id → user ON DELETE CASCADE, secret (encrypted by Better Auth),
                --   backup_codes (sealed by the hub, §11.1), verified, failed_verification_count, locked_until
api_keys        (id, user_id → user ON DELETE CASCADE, name,     -- step 7 (§6.5); name 1-60 characters
                 prefix, token_hash UNIQUE, read_only,           -- prefix: sk_ and 8 characters, what lists show
                 created_at, expires_at NULL, last_used_at NULL) -- index on user_id
dismissed_tips  (user_id → user ON DELETE CASCADE, tip, dismissed_at)   -- step 7 (§9); primary key (user_id, tip)
projects        (id, name, color, public_key UNIQUE, created_at, archived_at,
                 masking_enabled INTEGER NOT NULL DEFAULT 1,        -- 0: nothing masked, by the widget or the hub
                 masked_params TEXT NOT NULL DEFAULT '[...]')        -- JSON words, the suggested list by default
project_origins (project_id, origin)                       -- e.g. https://www.example.com
member_access   (user_id, project_id NULL,                 -- NULL means every project
                 reports, settings, notifications)          -- 'none' | 'read' | 'write'
invitations     (id, email, role, access_json, token_hash, invited_by NULL, expires_at, accepted_at, cancelled_at)
statuses        (project_id, key, label, color, position,       -- per project (§5.2), key unique in its project
                 is_done, is_locked, is_resolved)
priorities      (project_id, key, label, color, position, is_default)
reports         (id, project_id, number, created_at, description, page_url,
                 context_json, has_screenshot,
                 reporter_email_enc, reporter_email_hash,
                 status, priority, assignee_id NULL,                -- (project_id, status) and (project_id, priority)
                 board_position,                                    --   point at the project's own lists
                 seen_at, status_changed_at, done_at,
                 screenshot_removed_at NULL, reporter_email_removed_at NULL, anonymised_at NULL)  -- step 6 (§11.2)
report_activity (id, report_id, at, user_id NULL, kind, from_value, to_value, body, edited_at NULL)
                -- kind: created | status | priority | assignee | note | note_deleted
note_mentions   (activity_id, user_id)                     -- the people a note mentions; deleted with either
notification_prefs (user_id, project_id NULL,              -- NULL: the hub-wide row
                    on_new NULL, on_assigned, on_mentioned, on_status_changed,            -- by e-mail
                    hub_on_new NULL, hub_on_assigned, hub_on_mentioned, hub_on_status_changed)  -- in the hub
                                                           -- a project row holds on_new and hub_on_new only
notifications   (id, user_id, kind, project_id, report_id NULL, activity_id NULL,   -- the bell (§10.2)
                 event_id, actor_id NULL, data_json, created_at, read_at NULL)
user_preferences (user_id PRIMARY KEY,                     -- the dashboard's options of one person (§9)
                  close_report_on_click_outside INTEGER NOT NULL DEFAULT 0,
                  language TEXT NULL CHECK (language IN ('en','fr')),   -- step 7; NULL: automatic (§9)
                  show_tips INTEGER NOT NULL DEFAULT 1)                 -- step 7
webhooks        (id, project_id, url_enc, url_hint, format, events_json, secret_enc, enabled, created_at)
webhook_deliveries (id, webhook_id, event_id, event, data_json, state, attempts,
                    created_at, last_attempt_at, next_attempt_at,
                    response_status, response_ms, response_excerpt, error)
jobs            (id, kind, payload_json, dedupe_key NULL, run_at, attempts, locked_until NULL,
                 last_error NULL, created_at, done_at NULL, failed_at NULL)
settings        (key, value_json)                           -- hub name, mail server, the values of §10.6, retention…
audit_log       (id, at, actor_id NULL, actor_name, action, project_id NULL,   -- step 6 (§11.4)
                 target_kind NULL, target_id NULL, data_json)
schema_version  -- Drizzle Kit's migrations table
```

- `reports.number` counts per project (`#128` in project A and `#128` in project B), so a client never sees another client's volume. The API addresses reports by `id`.
- Screenshots go to `screenshots/<id>.sealed` (sealed at rest from step 6, §11.1; a `<id>.jpg` from before step 6 is still read until the conversion job has sealed it), written under a temporary name and renamed once the row is committed.
- `member_access`: a member has either one row with `project_id NULL`, or one row per chosen project, never both. A partial unique index and a check in the code enforce it.
- Deleting a project deletes its reports, screenshots, origins, webhooks, access rows, statuses and priorities.
- `reports.board_position` orders a board column (one project, one status), smallest first. A new report, and a report whose status changes, goes to the top of its column; moving a card within its column renumbers the cards after it. A card dropped on another column of the board changes status and lands at the place it was dropped, both in one transaction (§7.2). The list keeps its own sorts.
- `user_preferences` holds one row per person who changed an option; without a row, every option has its default (closing on a click outside off, the language automatic, the tips shown). One column per option, so each is typed and has its own default; a new option is a new column with a default, in a new migration.
- A note can be edited by its author (`edited_at` is set and the dashboard shows "edited") and deleted by its author or an admin: the note and its mentions go, and a `note_deleted` entry by whoever deleted it takes their place in the history.
- `notification_prefs`: two channels per event, by e-mail and in the hub. Without a row: by e-mail, "new reports" is on for admins and off for members, "assigned" and "mentioned" are on, "status changes of my reports" is off; in the hub, all four are on. A project row overrides the hub-wide "new reports" for that project, each channel on its own (`NULL`: follow). Partial unique indexes keep one hub-wide row and one row per project, as for `member_access`. The in-hub columns came with migration `0012`, with these defaults, so rows written before keep their e-mail choices.
- `notifications`: one row per person and event (unique `(user_id, event_id)`, so a fan-out run again adds none twice); `kind` one of `assigned`, `mentioned`, `new_report`, `status_changed`; `report_id` the report when the event is about one (deleted with it), `NULL` for a bulk change; `activity_id` the note of a mention (deleted with it); `data_json` what the text needs as it was (report ids and numbers, the status labels of a change), never a description or reporter data; `actor_id` `ON DELETE SET NULL` ("Former member"). Deleted with the person or the project; older ones pruned daily (§10.6).
- `webhooks.url_enc` is the URL encrypted with AES-256-GCM, since chat URLs are bearer secrets; `url_hint` (`hooks.slack.com/…/a1b2`) is what lists show. Both the URL and `secret_enc` are decrypted only to send and for `notifications: write`.
- `webhook_deliveries`: one row per delivery of an event to a webhook, `state` one of `pending`, `retrying`, `succeeded`, `failed`, `skipped`; `data_json` is the generic payload without its timestamp; `response_excerpt` at most 500 characters; `error` never holds the URL. Deleted with the webhook.
- `jobs`: a job is due when `run_at` has passed and its lease (`locked_until`) has not; `dedupe_key` is unique among jobs neither done nor failed. Secret fields of `payload_json` (invitation, password reset and sign-in link tokens) are sealed (AES-256-GCM, a key of their own). Only non-secret fields stay once a job is done; a dead job keeps its sealed payload, so an admin can retry it (§10.5), until the daily job deletes it.
- `settings`: one row per value an admin changed, keyed `<group>.<name>` (`general.hubName`, `delivery.maxAttempts`…); without a row, the value is its default (§10.6). Every value is validated against its bounds before it is written. The mail server is one row, `email.server`, its password sealed with a key of its own and never answered by the API. Migration `0011` renamed the step 5 keys `notifications.*` to `delivery.*`, since "notifications" now names the bell. Step 6 adds `privacy.*` and `backup.*` (§10.6) and `security.keyCheck`, the key check of §11.1 (a sealed constant, never answered by the API). Step 7 adds `general.defaultLanguage`, `general.tipsEnabled` and the values of Settings → Security under `security.*` (§10.6); `security.keyCheck` shares that group but is never read, answered or written by the section, which only knows its own names. The breached-password check keeps its `passwords.*` keys and its route: only its place in the dashboard moves to Security.
- `audit_log` (§11.4): `actor_id` `ON DELETE SET NULL` with `actor_name` a snapshot of the name (never the e-mail), `null` for the hub itself ("System"); `project_id` `ON DELETE SET NULL`, the project's name copied into `data_json`; `action` one of the list in `shared/audit.ts`; indexes on `at`, `actor_id`, `project_id` and `action`. Entries are written in the transaction of the change they record and are never edited; only the retention of §10.6 deletes them.
- `reports.screenshot_removed_at`, `reporter_email_removed_at` and `anonymised_at` say when retention or an erasure removed the screenshot, the reporter e-mail, or the report's content (§11.2, §11.3), so the report page tells why it is missing.
- `api_keys.token_hash` is the SHA-256 of the whole key, as `invitations.token_hash`: a key holds 256 random bits, so a keyed hash adds nothing, and a plain one survives a secret rotation and the forget mode (§11.1). The key itself is never stored. An expired key stays listed until its owner or an admin deletes it, so it needs no retention value.
- Step 7's migrations, one per work package: `0015_languages` (`user_preferences.language`), `0016_api_keys`, `0017_two_factor` (`user.two_factor_enabled`, `twoFactor`), `0018_tips` (`user_preferences.show_tips`, `dismissed_tips`). Migrations already written are never edited.
- Deleting a person (§6.4) deletes their account, sessions, passwords, two-factor row, access rows, notification preferences, dashboard preferences, dismissed tips and personal API keys (cascade). Every other column that points at a user (`invitations.invited_by`, `reports.assignee_id`, `report_activity.user_id`, the audit entries) is nullable with `ON DELETE SET NULL`, so what they did stays; the dashboard shows such a user as "Former member" ("—" for an invitation's author).

### 5.2 Statuses and priorities

Each project has its own lists, since teams name urgency their own way (a company may want *Manager*, *Direction*, *Board*). A new project starts with the plugin's: `new`, `seen` (both locked), `confirmed`, `in_progress`, `fixed`, `wont_fix`, `duplicate`; the last three count as done, and `fixed` is the resolved one. Priorities: `low`, `normal` (default), `high`, `critical`.

- An admin renames, recolours, reorders, adds and deletes them in the project's settings: up to 20 statuses and 10 priorities per project; deleting one moves its reports to another of the same project. Keys are made from the label, unique in the project, and never change.
- `new` and `seen` exist in every project and stay locked (never done, never deleted, never resolved): the inbox and the unread count read them across projects. Opening a `new` report makes it `seen`.
- "Counts as done" stays a flag of each status, so each project chooses its own done statuses; a report gets its done date on reaching one (retention, §11.2, reads it).
- Exactly one status per project is **resolved**: it is always a done one, and reaching it is what will tell the reporter that the report is fixed (V2, see §2). Marking another status resolved moves the flag (and makes it done); the resolved status cannot stop being done, and deleting it names the status that becomes resolved, as deleting the default priority names the new default.
- The upgrade to per-project lists copies the hub-wide lists of step 4 into every existing project, keeps each report on the same keys, and marks resolved each project's first done status (`fixed` unless renamed away); a hub with no done status gets `fixed` back.
- Across projects (the list without a project filter), values are told apart by their project: "Shop - Normal". Sorting by priority uses each priority's position in its own project.

### 5.3 Why SQLite only

A hub receives tens of reports a day; SQLite in WAL mode handles thousands of writes a second, needs no server, and backs up as one file. Postgres would only bring several hub instances behind a load balancer, which a bug tracker does not need, and supporting both doubles the schema, the migrations and the CI (Drizzle schemas are per database). If the need appears, Postgres comes with an export/import tool. The README's "Postgres optional" becomes "Postgres later, if needed".

## 6. Accounts and access

### 6.1 First run

When the `user` table is empty, every page redirects to `/setup`. The form needs the **setup code** printed once in the server log at start-up, so a hub exposed on the internet cannot be claimed by the first visitor. It creates the first admin. There is no public sign-up afterwards: people join by invitation only. The setup also stores the language its page was shown in as the hub's default language (§9), which an admin changes later in Settings → General.

### 6.2 Signing in

- **Password**: at least 12 characters. Better Auth hashes with scrypt.
- **Breached-password check**, off by default since it calls an outside service; an admin turns it on in *Settings → Security → Breached passwords* (in Settings → Privacy until step 7), audited as `settings.changed` (section `passwords`). While on, every place a password is chosen checks it: the setup (after the setup code), accepting an invitation (once the link opens), changing it in the profile, a password reset (after the link, which keeps working for another try). k-anonymity only: the SHA-1 of the password, of which the first 5 hex characters alone go to `https://api.pwnedpasswords.com/range/<prefix>` with `Add-Padding: true`; the suffixes answered are compared in the hub, padding lines (count 0) ignored. The password and its full hash are never sent, logged or stored. A breached password is refused `400 hub_password_breached` ("appeared in a known data breach", no count). When the service fails or does not answer within the timeout of §10.6 (default 3 s), the password is accepted and a warning `breached-password check failed` is logged with its reason, without any password data. The call goes through the hub's `fetchOutside`, faked in the tests, which never reach the network.
- **Sign-in link** by e-mail (Better Auth's magic-link plugin, sign-up disabled), when e-mail is on: "E-mail me a sign-in link" on the sign-in page. Built in the package that follows step 5 (§14), on step 5's queue and mailer.
- **Both e-mailed links** (sign-in link, password reset): the e-mail goes through the queue, its token sealed in the job's payload; the link is valid for the link lifetime of §10.6 (default 30 minutes) and works once; the page asking for it always answers "If an account uses this address, we sent it a link", whether the address exists or not, and the hub queues nothing for an unknown address; the link is issued only once that answer is sent, so its time does not tell either; at most 3 requests per address and 10 per client address in 15 minutes (in memory, as the sign-in limits; beyond that the address is silently ignored, the client answered `429 hub_rate_limited`). Both are hidden while e-mail is off.
- **Two-factor (TOTP)**, step 7: available to everyone, from Profile → Two-factor; an admin can require it for admins. Better Auth's `twoFactor` plugin, with what the hub adds around it:
  - **Enrolment**: the password, then a QR code (drawn by the dashboard as SVG paths from `uqr`, so the CSP needs no `data:` URL or inline markup) or the secret in groups of 4 to type, and an `otpauth://` link on phones; the issuer is the hub name, the account label the e-mail; then a code to confirm; then the recovery codes (count of §10.6, default 10) to copy or download, with *I saved them* to go on. Turning two-factor on or off ends the person's other sessions and answers `Me`, as the session and its CSRF token change. Turning it off, and making new recovery codes, need the password. Codes are the standard 6 digits every 30 seconds (authenticator apps fix them).
  - **Sign-in**: when the account uses two-factor, a right password (`POST /sign-in`) and an opened sign-in link (`POST /sign-in/link/verify`) both answer `{ twoFactor: true }` with the plugin's signed challenge cookie, valid for the challenge lifetime of §10.6 (default 10 minutes), and no session. The same page moves to a second step: a code field (`autocomplete="one-time-code"`, `inputmode="numeric"`, pasting allowed) and *Use a recovery code instead*; `POST /sign-in/two-factor` `{ code }` or `{ recoveryCode }` signs in and answers `Me`. A recovery code works once; the answer says how many are left. Better Auth's plugin only guards its own sign-in paths, so the hub turns the sign-in link's new session into the same challenge itself (a `hooks.after` on `/magic-link/verify` in `createAuth()`), pinned by integration tests since the version is pinned.
  - **Lockout**: the failed codes of §10.6 (default 5) per account, across challenges and both kinds of code, lock its second step for the lockout duration of §10.6 (default 15 minutes): `429 hub_sign_in_locked` with a `Retry-After` of the seconds left, which the code step shows in minutes. Better Auth counts them in the `twoFactor` row and reads these values on every attempt, so a change applies at once. Its plugin's own cap of five codes a challenge is lifted (the hub starts the challenge's count again on each attempt), so this setting is the only limit. A success resets the count.
  - **No other second factors in V1**: no code by e-mail, and no "trust this device" (sessions already last 7 days).
  - **Required for admins** (Settings → Security, off by default): the admin turning it on must use two-factor already (`409 hub_two_factor_required`). While it is on, an admin without two-factor is held on a full-screen setup: every route but `GET /me`, `/me/two-factor*`, sign-out and the public documents the dashboard loads first (`GET /setup`, `openapi.json`) answers `403 hub_two_factor_required`, their API keys included; a member promoted to admin meets the same rule at once.
  - **Reset by an admin**: Team → the person → *Turn off two-factor*, confirmed, never on one's own account: it ends their sessions and e-mails them (§10.1). When the last admin lost both the phone and the recovery codes, `FIXTHISPLZ_RESET_TWO_FACTOR` (§4) does it at start.
  - API keys do not ask for a code (§6.5); the admin requirement applies to them.
- **Sessions**: `HttpOnly`, `Secure`, `SameSite=Lax` cookie, 7 days rolling, renewed at sign-in; changing a password ends the other sessions.
- **Limits**: 5 failed sign-ins per address and per account in 15 minutes, then a 15-minute lock; every failure is logged without the password and without the typed e-mail (the account's id when the address belongs to one), and audited against that account (§11.4).
- **Password reset** by e-mail (Better Auth's reset flow): "Forgot your password?" on the sign-in page, then a page from the link to choose a new password; it ends the person's other sessions and sends "password changed". Without e-mail, an admin generates a reset link to hand over (not in the package after step 5). Same package as the sign-in link.

### 6.3 Roles and rights

- **Admin**: every right on everything, including the team, each project's statuses and priorities, retention, e-mail delivery and hub settings.
- **Member**: rights in three areas, each `none`, `read`, or `read and write`:

  | Area | Read | Write |
  |---|---|---|
  | Reports | See reports, screenshots, history; CSV export | Triage: status, priority, assignee, notes, bulk actions, delete |
  | Project settings | See the key, addresses, members | Change addresses, replace the key |
  | Notifications | See the project's webhooks and their deliveries | Add, change, test, remove webhooks; reveal and rotate their secrets; redeliver |

  Webhooks carry the project's reports, so both levels of Notifications also need **reports: read**: without it, the project's Notifications topic is hidden entirely and the server refuses every webhook route (list, detail, deliveries, and every write) with `403 hub_forbidden`, after the usual `404` for a project the caller has no right on. Nobody sees a webhook's URL or its hint without reports: read.

  The member gets either **every project** (one set of rights, also valid for projects created later) or **chosen projects** (one set of rights per project; other projects are invisible). The invitation form asks this as an explicit choice; an empty selection never means "everything".

- **`can(user, projectId, area, level)`** in `access.ts` is the only function that decides. Every route calls it, the list queries filter on the projects it allows, and it has full test coverage.
- Only users with `reports: write` on a project can be assigned its reports. Removing someone from a project, or lowering their reports right below `write`, unassigns them from its reports, each with a history entry by whoever changed the rights.
- **People shown follow access**, and the server enforces the same rules: the assignee choices of a report (its page, its row menu, the bulk bar) are the people who write its project's reports; the assignee filter offers those of the filtered project or, without one, of the projects the caller reads, never anyone of a project they cannot see; a note can mention only people who read the project's reports.
- Notes: whoever writes a project's reports adds notes; the author edits and deletes their own; an admin deletes any.
- A member always manages their own profile, language, password, two-factor, notification preferences, in-hub notifications (§10.2), dashboard preferences and tips (§9) and API keys. Their notification preferences list only the projects whose reports they read.
- Hub settings (Settings → Team, General, E-mail, Webhooks, Jobs, §9 and §10.6) are for admins only; every signed-in user sees the hub name and the bell's refresh interval.

### 6.4 Invitations

An admin enters an e-mail, the role and, for a member, the access. The hub gives a link valid 7 days: with SMTP it e-mails it and still shows it once to copy, in case the e-mail is lost (`emailed: true`); without SMTP it only shows it. The invited person sets their name and password. Pending invitations can be resent or cancelled. Rights can be changed later from the team page.

Removing a person deletes the account; there is no disabled state. Their sessions, password, access rows and personal API keys go with it, and the invitations they still had open are cancelled first. What they created or did stays and is detached from them (§5.1): an invitation they sent shows no author, and once reports exist (steps 3-4), the history entries they wrote show "Former member" as their author. When that person has assigned reports, the delete dialog offers to reassign them to another user who can be assigned the project's reports, or to leave them unassigned. Their e-mail can be invited again afterwards. An admin cannot delete their own account, and the last admin cannot be demoted, so the hub always keeps one.

### 6.5 API keys

| | Project key `pk_…` | Personal key `sk_…` |
|---|---|---|
| Purpose | The widget sends reports | Scripts and tools use the management API |
| Visibility | Public: it is in the site's pages | Secret, shown once at creation |
| Rights | Send a report to that project, nothing else | **The rights of the person who created it**, read again on every request |
| Protection | Allowed addresses, rate limit, honeypot | Hashed at rest (`api_keys`, §5.1), optional expiry, last-use date, rate limit |

A personal key never copies rights: if its owner loses a project, the key follows at once; if the owner is deleted, their keys are deleted with the account. At creation it can be made **read-only**, so it can never have more than its owner, and can have less.

- **Format**: `sk_` and 32 random bytes in base64url, shown once in a *Copy it now* dialog with a curl line; lists show its name, `sk_` and 8 characters then "…", read-only or not, created, expires, last used.
- **Creating** one (Profile → API keys) needs the password; a name (1-60 characters), read-only or not, and an expiry: 30 days, 90 days (preselected), 1 year, a date, or never, all capped by the longest key lifetime of §10.6, which also removes *never* while it is not "no limit". At most the keys per person of §10.6 (`409 hub_key_limit`).
- **Expiry**: an expired key answers `401` and stays listed as "Expired on …" until it is revoked. Lowering the longest lifetime does not shorten existing keys.
- **Last used**: `last_used_at`, written at most once a minute per key (inner mechanics, §10.6).
- **Revoking** deletes the row: the owner from Profile, an admin from Settings → Security (every key, with its owner). Both are audited (§11.4).
- **Header**: `Authorization: Bearer sk_…` only. When such a header is present, cookies are ignored; any other `Authorization` header (HTTP Basic of a fencing proxy, a proxy's own bearer token) is not the hub's and leaves the session cookie to decide, uncounted; a wrong, expired or revoked key answers `401 hub_unauthenticated`, never falling back to the session. Requests with a key skip the `Origin` and CSRF checks (§7.2): browsers never attach this header on their own and the management API answers no CORS.
- **Routes**: every `/api/v1` management route takes a key, except the **session-only** ones, which answer `403 hub_key_not_allowed`: setup, sign-in and sign-out, the e-mailed link routes, `/me/password`, `/me/sessions*`, `/me/two-factor*`, `/me/keys*` (a leaked key cannot make keys) and `/api-keys*`. A `sessionOnly` route middleware marks them, with an OpenAPI extension `x-session-only` the reference page shows.
- **Read-only keys**: every method other than `GET` and `HEAD` answers `403 hub_key_read_only`, including the read-like `POST`s (reporter search and export), as the reference page says.
- **Limits**: the requests per minute per key of §10.6 (default 120), then `429 hub_rate_limited`; and per client address, the invalid keys of §10.6 (default 20 in 15 minutes) before every key from that address is refused `429 hub_rate_limited` for the rest of the window. Both are counted in memory, as the sign-in lockout.
- **Audit**: `api_key.created` (name, read-only, expiry) and `api_key.revoked` (name, by the owner or an admin). Every entry written during a request made with a key also records `via: { key, prefix }` (its name and prefix), never the key. A new key also e-mails its owner (§10.1).

## 7. HTTP API

### 7.1 Public endpoint

`POST /api/v1/projects/{publicKey}/reports`: the submission protocol v1 of the V0 spec (§5.3), unchanged. The key sits in the URL, so the widget needs no change: its `endpoint` option is that URL.

- `multipart/form-data`, refused above 6 MiB before parsing.
- Unknown or archived key: `404 fixthisplz_disabled`.
- `Origin` not in the project's allowed addresses: `403 fixthisplz_not_allowed`. CORS answers `OPTIONS` and `POST` for those origins only, without credentials.
- Honeypot `website` filled: `201 {"id":0,"number":""}`, nothing stored.
- `description` required, trimmed, at most `limits.descriptionMaxLength`; `context` validated against `report.schema.json`; `reporter_email` optional and checked; `screenshot` optional, JPEG signature, at most 5 MiB (`413`).
- Rate limit: 10 reports a minute per client address and 100 an hour per project, in memory; addresses are never written to disk.
- `422` messages in English or French from `Accept-Language`, since the reporter sees them.
- Success: `201 {"id": 4512, "number": "#128"}`; the `created` events are queued (§10).
- Captcha codes are not used in V1 (rate limit and honeypot only); the protocol keeps them for a later stage.

- The context is masked again with the project's masking setting (`maskContext()` of `@fixthisplz/schema`) before it is stored, as V0 §5.2 asks of a server: a request made by hand cannot skip it.

`GET /api/v1/projects/{publicKey}/widget-settings`: the project's masking setting, `{ "masking": { "enabled", "keys" } }` (`WidgetSettings` of `report.schema.json`), for the widget's `settingsUrl` option. Same key and `Origin` checks and CORS as the `POST` (no preflight: a simple `GET`; a same-origin page sends no `Origin`, so one with `Sec-Fetch-Site: same-origin` counts as the hub's own origin), `Cache-Control: public, max-age=60` (refusals `no-store`), 60 requests a minute per client address. The widget reads it when a report starts and falls back to its own `masking` option when it cannot (error, refusal, 3 seconds).

Every code comes from `errorCodes`; none is invented.

### 7.2 Management API

Under `/api/v1`, JSON, authenticated by the session cookie (dashboard, with a CSRF token and an `Origin` check on writes) or by `Authorization: Bearer sk_…` (scripts, §6.5: no `Origin` or CSRF check, cookies ignored). The dashboard uses nothing else, so the API is complete by construction. The OpenAPI document is served at `/api/v1/openapi.json`, with a reference page at `/api/docs`.

- **The document** declares two security schemes, `bearer` (format `sk_…`) and `session` (the cookie plus `X-CSRF-Token`), and `security` on every operation (`[]` on the public ones); session-only operations carry `x-session-only: true`. Every operation has a tag, a summary and the error codes it may answer; every body has an example (`.meta({ example })`) or a schema simple enough to sample.
- **The reference page** `/api/docs` is a dashboard page, public like the document (`dashboardRoutes` and the sign-in guard let it through, though it sits under `/api`). It reads `openapi.json` and shows each tag as a section, then each operation: method, path, summary, description, a badge for its rights (session only, refused to read-only keys), parameters, request and response schemas as nested `<details>` tables, error codes, and examples in curl, PHP (ext-curl), JavaScript (`fetch`) and Python (`requests`), the key always read from `$FIXTHISPLZ_KEY`. The public endpoint gets multipart examples; binary answers (CSV, ZIP, JPEG, backups) are saved to a file. No new dependency (Swagger UI, Redoc and Scalar are heavy and fight the CSP). The page's own text is in English and French; endpoint descriptions stay in English. Signed in, it links to Profile → API keys.

| Resource | Routes (rights) |
|---|---|
| Reports | `GET /reports` filter (a status or priority is a key, or `{projectId}:{key}` for one project's), search, sort (`newest`, `oldest`, `priority`, `board`), cursor pagination (reports:read); `GET /reports/{id}`, `/reports/{id}/screenshot.jpg`, `/reports/{id}/activity`; `PATCH /reports/{id}` status, priority, assignee; `PUT /reports/{id}/position` `{ after, status? }` places a card in its board column right after `after` (null: the top), or, with another `status` of its project, moves it to that column at that place: the status changes with the rules of `PATCH` (history entry, status, seen and done dates) and the place is set in the same transaction (`400` for an unknown status or an `after` that is not another card of the target column, after the report's own `404`/`403`; nothing written on a refusal); `POST /reports/{id}/notes` with mentions, `PATCH`/`DELETE /reports/{id}/notes/{noteId}` (author; an admin may delete); `POST /reports/bulk`; `DELETE /reports/{id}` (reports:write); `GET /reports.csv` (reports:read) |
| Projects | `GET /projects` (any right on the project); `POST /projects`, `DELETE /projects/{id}` (admin); `PATCH /projects/{id}`, origins, `POST /projects/{id}/key` to replace it (settings:write); `GET /projects/{id}/assignees` (reports:read), `/projects/{id}/mentionable` (reports:write) |
| Webhooks | `GET/POST /projects/{id}/webhooks`, `GET/PATCH/DELETE …/webhooks/{wid}` (notifications: read to list and see, write to change; never the URL or secret in lists); `POST …/{wid}/test` sends at once and answers `{ ok, status, error }`; `GET …/{wid}/secret` reveals it, `POST …/{wid}/secret` rotates it; `GET …/{wid}/deliveries` (cursor pagination; read), `POST …/{wid}/deliveries/{did}/redeliver` (`202`, same event id, new timestamp and signature); test, secret and redeliver need notifications: write; **every** webhook route also needs reports: read (§6.3). Order: `404` without any right on the project, then `403 hub_forbidden` without reports: read or without the notifications level; a webhook of another project, or a delivery of another webhook, is `404`. `400 hub_webhook_url_invalid` (scheme, private, unresolvable), `409 hub_webhook_limit`, `409 hub_delivery_pending` |
| Team | `GET/POST /invitations`, `POST /invitations/{id}/resend` (answer the link and `emailed`), `GET/PATCH/DELETE /users/{id}` (the user answers `twoFactor: boolean`), `DELETE /users/{id}/two-factor` (turns it off, ends their sessions and e-mails them; `403 hub_forbidden` on one's own account; session only) (admin) |
| Me | `GET/PATCH /me` (`GET` also answers the hub name, the bell's refresh interval, whether e-mail is on, `user.language` resolved (§9), `twoFactor: { enabled, required }` and `tips: { enabled }`; `PATCH` also takes `language`: `en`, `fr` or `null` for automatic), `GET/PUT /me/notifications` (the choices of §10.2, per event and channel; new reports per visible project), `GET/PATCH /me/preferences` (the dashboard's options, every option answered with its value or default, `showTips` among them; a `PATCH` sends only the options it changes), `GET /me/tips` (`{ enabled, dismissed }`: `enabled` is the hub setting and the person's switch together), `POST /me/tips/{id}/dismiss` (`204`; an unknown id is `400 hub_invalid_request`), `DELETE /me/tips` (`204`, every tip shown again) |
| Two-factor | `GET /me/two-factor` (`{ enabled, required, recoveryCodesLeft }`), `POST /me/two-factor/setup` `{ password }` (`{ totpUri, secret }`), `POST /me/two-factor/confirm` `{ code }` (`{ me, recoveryCodes }`; a wrong code is `400 hub_two_factor_invalid`, since a 401 signs the dashboard out), `POST /me/two-factor/disable` `{ password }` (`Me`; `409 hub_two_factor_required` while required for an admin), `POST /me/two-factor/recovery-codes` `{ password }` (`{ recoveryCodes }`, the old ones stop working) (self, session only); `POST /sign-in/two-factor` `{ code }` or `{ recoveryCode }` (public with the challenge cookie: `Me` and the session cookie; `401 hub_two_factor_invalid` for a wrong code or no live challenge, `429 hub_sign_in_locked`). A wrong password is `400 hub_password_invalid`, as at `POST /me/password` |
| API keys | `GET /me/keys` (`{ keys, limits: { keysPerPerson, maxLifetimeDays } }`: a member cannot read Settings → Security, and the creation dialog needs both), `POST /me/keys` `{ name, readOnly, expiresAt, password }` (`201 { key, secret }`: the secret this once; `409 hub_key_limit`; an `expiresAt` past the longest lifetime is `400 hub_invalid_request`), `DELETE /me/keys/{id}` (`204`; another person's is `404`) (self, session only); `GET /api-keys` (every key with its owner's id and name), `DELETE /api-keys/{id}` (admin, session only) |
| Bell | `GET /notifications?unread=&cursor=` (the caller's, newest first, 30 a page, `{ notifications, next, unread }`), `GET /notifications/unread` (`{ count }`, what the dashboard polls), `POST /notifications/{id}/read` (`204`; another person's is `404`), `POST /notifications/read-all` (`204`). Only rows of projects whose reports the caller still reads are answered or counted |
| Hub settings | `GET/PATCH /settings/general` (hub name, bell refresh and the bell's retention, default language, tips on or off), `GET/PATCH /settings/security` (the values of Settings → Security, §10.6; turning `requireTwoFactorForAdmins` on is `409 hub_two_factor_required` for an admin without two-factor), `GET/PATCH /settings/delivery` (the values of the E-mail, Webhooks and Jobs sections, §10.6, every one answered; a `PATCH` sends those it changes, checked against their bounds once merged), `GET /settings/email` (on or off and why: `environment`, `settings` or `none`; the server as stored or as read from `SMTP_URL`, `hasPassword`, never the password, nor the user of `SMTP_URL`), `PUT /settings/email` (the mail server: host, port, security `none`/`starttls`/`tls`, user, password (left out: kept; `null`: removed), from; applied at once), `DELETE /settings/email` (turns e-mail off), both `409 hub_email_from_environment` while `SMTP_URL` is set; `POST /settings/email/test` (sends to the caller at once; `409 hub_email_disabled` while e-mail is off) (admin) |
| Jobs | `GET /jobs?state=&kind=&cursor=` (`{ counts, jobs, next, recurring }`: the count per state with the kind filter applied, 50 jobs a page newest first, each with a secret-free summary; the recurring jobs and their next run apart), `POST /jobs/{id}/retry` (dead or retry scheduled; runs at once), `POST /jobs/{id}/cancel` (pending or retry scheduled, never a recurring job) (admin; `404` unknown job, `409 hub_job_state` when its state no longer allows it, recurring jobs included) |
| Auth links | `GET /sign-in/options` (public: `{ emailLinks }`), `POST /sign-in/link` `{ email }` and `POST /password/forgot` `{ email }` (public, always `202` while e-mail is on, `409 hub_email_disabled` otherwise, `429 hub_rate_limited`), `POST /sign-in/link/verify` `{ token }` (signs in: answers `Me` and the cookie, or `{ twoFactor: true }` and the challenge cookie when the account uses two-factor, as `POST /sign-in` does), `POST /password/reset` `{ token, password }` (`204`); an expired, used or unknown token is `400 hub_link_invalid`; a password refused by the breached-password check is `400 hub_password_breached`, as at the setup, an invitation's acceptance and `POST /me/password` |
| Tracker settings | `GET /statuses`, `/priorities`: the lists of every project where the caller reads reports, each entry with its `projectId`; `POST/PATCH/DELETE /projects/{id}/statuses[/{key}]`, `PUT …/statuses/order`, the same for `priorities` (admin) |
| Privacy | `GET/PATCH /settings/privacy` (the retention values of §10.6); `GET/PATCH /settings/passwords` (`{ breachedCheck, breachedTimeoutSeconds }`, the breached-password check of §6.2); `GET /privacy/retention/preview` (`{ doneReports, screenshots, reporterEmails, closedInvitations, auditEntries }`: what the next run would remove now); `POST /privacy/retention/run` (`202`: queues the retention step at once; a run already queued is not queued twice); `POST /privacy/reporter/search` `{ email }` (`{ reports, mentioned }`: the reports whose reporter e-mail hash matches, across every project, and those whose description contains the address, to confirm one by one); `POST /privacy/reporter/export` `{ email, reportIds, includeNotes }` (a ZIP, `fixthisplz-reporter-<date>.zip`); `POST /privacy/reporter/erase` `{ email, reportIds, mode }` (`mode`: `delete` or `anonymise`; `200 { erased }`). `reportIds` must be a subset of what the search finds now, else `409 hub_privacy_changed`. The e-mail only ever travels in a `POST` body, never in a URL, the log or the audit (§11.3) (admin) |
| Audit | `GET /audit?group=&actorId=&projectId=&from=&to=&cursor=` (`{ entries, next }`, 50 a page, newest first; `group` one of `sign_in`, `api_keys` (step 7), `team`, `projects`, `webhooks`, `settings`, `reports`, `privacy`, `operations`; `actorId` a user id or `system`); no route changes or deletes an entry (admin) |
| Backups | `GET/PATCH /settings/backups` (§10.6); `GET /backups` (`{ backups, last, nextAt, freeBytes, lowDisk }`: each file's name, kind `daily`, `manual` or `before-migration`, time and size; the last run's result from the audit); `POST /backups` (`202`, a manual backup; `409 hub_backup_running` while one runs); `GET /backups/{name}` (the file, `Content-Disposition: attachment`, audited); `DELETE /backups/{name}` (`204`, audited); a name that is not one the listing gives is `404` (admin) |
| Status | `GET /status` (`{ version, disk: { freeBytes, low }, jobs: { dead, oldestDueSeconds }, backup: { last, nextAt }, rotation: { inProgress } }`, the soft signals of §12; admin) |

Errors: `{ "code": "…", "message": "…" }` with codes of the form `hub_*`, listed in `shared/`. A missing right answers `404` for a resource the caller cannot see and `403` for one they can see but not change, so ids do not leak. Step 7 adds `hub_key_read_only` (403), `hub_key_not_allowed` (403), `hub_two_factor_required` (403 on a held route, 409 on a refused change), `hub_two_factor_invalid` (401 at the second step of signing in, 400 while turning it on) and `hub_key_limit` (409); a locked second step reuses `hub_sign_in_locked` (429). API `message` fields stay in English: the dashboard shows its own text for each code.

## 8. Projects

A project is one site or app: name, colour, public key, allowed addresses, members. The settings page shows the widget snippet with the endpoint and the settings URL already filled. Its Widget topic also holds the masking setting: a *Mask sensitive data* checkbox (on by default) and the URL parameter names to mask (the suggested `token`, `key`, `secret`, `password`, `session`, `auth`, `code`, `email`; a name matches every parameter that contains it), which can be added, removed or restored; each change is saved at once and reaches the sites within a minute, without redeploying them. Replacing the key keeps the old one working for 24 hours by default, so the site can be updated without losing reports; the confirmation also offers to stop it at once (a leaked key), and `POST /projects/{id}/key` takes `{ "grace": false }` for that. Only one previous key is kept: replacing again ends the grace of the one before. A project can be archived (stops receiving, stays readable) before deletion.

## 9. Dashboard

The [mockup](../design/hub-v1-mockup.html) is the reference for layout, tokens and tone: the brand's capture corners as the one recurring motif, dense rows in the list, cards only on the board, status shown as a track.

| Screen | Content |
|---|---|
| Inbox | Reports to triage (`new`, `seen`) across the projects the user can see, with the unread count in the rail; list and report side by side on a wide screen, the report's side inviting to choose a report while none is open |
| List | Filters (project, status, priority, assignee, date), search (SQLite FTS5 on description and page), sort, 50 per page; a select-all box, and once a report is chosen the bulk actions: status, priority and assignee when a project is filtered, delete always; without a project filter, a project choice next to Delete, with a short hint, sets the project filter (the same one as the filter bar, in the address) and unchecks the chosen reports of other projects, which unlocks status, priority and assignee; a ⋮ menu per row with the same actions for that report (reports:write). List and report side by side as in the inbox |
| Board | The list's reports shown as columns, for exactly one project (without one it asks to pick it): one column per status of that project, 50 cards per column then "show more". Same filters as the list but the status, shared with it in the address, so switching view keeps them; same selection, bulk bar and ⋮ menu. Drag and drop (reports:write), with keyboard moves too, within a column and between columns, the card landing where it is dropped: the pointer shows a line where it will go, in its own column or another; by keyboard, Space picks it up, Left/Right choose the column, Up/Down its place there, Enter drops, Escape cancels, each step said in a live region. A move shows at once and is undone if the hub refuses it. The board takes the whole width while no report is open |
| Report | Description, reporter, annotated screenshot, element, page, browser, viewport, locale, metadata, console and network entries, raw context; status track, priority, assignee; in place of what retention or an erasure removed: "Screenshot removed (retention)", "Screenshot no longer available" (a file gone after a restore), "E-mail removed (retention)", and for an anonymised report a banner "Erased at the reporter's request" with the description, context and page reduced (§11.3); activity in its own scrolling area, newest at the bottom, with tabs All / Activity / Notes and the note composer under it; notes with @mentions, edited and deleted by their author. Beside the list, inbox or board, it closes with ✕ or Escape, and with a click outside it only for people who turned on that preference (Settings → Preferences; off by default); the focus then goes back to the row or card that opened it; a click on another row switches it |
| Projects | Its own rail item: list and creation; one page per project with a second sidebar of topics, each its own route: General (name, colour, archive, delete), Widget (key and snippet), Allowed addresses, Members and their rights, Statuses and priorities (admin: the resolved status and the default priority are each a chip on their row, moved to another row by clicking its chip), Notifications (with any notifications right and reports: read, otherwise hidden entirely; read-only without notifications: write): the project's webhooks (URL hint, format, events, on or off, last delivery), a form to add or change one (URL, format, events, on or off; for generic JSON the secret, revealed, copied or rotated; a Test button with its result in place), and one page per webhook listing its deliveries (event, time, state, status code, attempts, next try, error or response excerpt, Redeliver); topics the user has no right to are hidden or read-only |
| Team | People, roles, access, pending invitations (admin, a section of Settings). With SMTP, a new or resent invitation says it was e-mailed and still offers its link to copy |
| Settings | In the rail for everyone. Sections, each one subject with one Save, in this order: **Team**, **General** (hub name; the bell's refresh interval and how long its notifications are kept), **E-mail** (the mail server: host, port, security, user, password (never shown again, only replaced), sender; read-only with a note when `SMTP_URL` sets it; Send a test with its result in place; e-mails per minute, e-mail excerpt; the e-mailed links' lifetime from the package after step 5), **Webhooks** (webhooks per project, excerpt, timeout, delivery log kept by count and by days, each with keep forever), **Jobs** (the queue view of §10.5, then attempts, the delays following attempts, concurrent jobs, finished jobs kept with keep forever, the maintenance hour), **Privacy** (the retention values of §10.6, what the next run would remove and *Apply now*; then *Reporter requests*: an e-mail field and *Find*, the reports found (rows on a wide screen, stacked on a phone) and those mentioning the address to tick one by one, *Export* with *Include team notes* (off), and *Erase…*, a dialog with the two modes as radios, what goes, and the number of reports typed to confirm), **Security** (step 7: *Two-factor*: required for admins, the failed codes before a lockout, the lockout duration, the challenge lifetime, the recovery codes per set; *API keys*: keys per person, longest lifetime, requests per minute per key, invalid keys per client address and its window, then every key of the hub (name, owner, prefix, read-only, created, expires, last used; rows on a wide screen, stacked on a phone) with Revoke and its confirmation; *Breached passwords*, moved from Privacy: the check on or off and its timeout, with a line saying it calls an outside service and sends only 5 characters of the hash), **Audit** (the entries of §11.4, filtered by group, person, project and dates, 50 at a time with *Show more*, stacked on a phone), **Backups** (a status card: the last result, the next run, the free disk space, *Back up now*; the files with Download and Delete; the values of §10.6; how to restore), **Preferences** (everyone: the person's own dashboard options, stored on the hub, §5.1, *Show the tips* among them). Admins land on Team, members see Preferences only. General also gains the default language and *Show tips to everyone* (step 7). Each value is a row: label on the left and field on the right on a wide screen, stacked on a phone; a one-line help; the bounds and default shown compactly ("1-20 · default 6"); Restore the default; Keep forever where it applies ("Keep them all" for a count, "As long as the report" for screenshots). For admins, a warning dot on Settings in the rail and on Backups while a soft signal of §12 is raised (low disk space, the last backup failed); no bell notification |
| Bell | At the top of the rail (in the top bar on narrow screens), for everyone: "Notifications" with the unread count; opens a small panel (full screen on phones), newest first: an icon per kind, a text such as "Ada assigned you #12 · Shop", the age, an unread dot; clicking one opens the report (or the list for a bulk change) and marks it read; "Mark all as read" and "See all", a full page `/notifications` with an All / Unread filter. "Inbox" keeps its meaning: reports to triage |
| Profile | Topics: **Account** (name; the language: *Automatic* (the browser, then the hub's default), English, Français, saved then reloading the page), **Password**, **Two-factor** (off: what it is and *Turn on*; the enrolment steps of §6.2; on: recovery codes left, *New recovery codes*, *Turn off*), **Sessions**, **API keys** (the person's keys, *Create a key* dialog, the *Copy it now* dialog, Revoke with a confirmation; §6.5), **Notifications** (a table of the events (new reports, reports assigned to me, mentions, status changes of reports assigned to me), two columns each, **In the hub** and **By e-mail**; new reports per project, both channels, for the projects whose reports the person reads; the e-mail column disabled with "E-mail delivery is off" while e-mail is off, the hub column working without it) |
| Sign in, setup, invitation, reset | Public pages. Sign-in offers "Forgot your password?" and "E-mail me a sign-in link" while e-mail is on; a reset page (`/reset-password/:token`) and a sign-in link page (`/sign-in/link/:token`); both sign-in pages move to the code step when the account uses two-factor (§6.2) |
| Two-factor required | A full-screen page, without the rail, for an admin held by the requirement (§6.2): why, the enrolment steps, and Sign out |
| API reference | `/api/docs`, public (§7.2): the sections in a side list on a wide screen, stacked on a phone; code examples scroll inside their own box |

- **Hub name**: shown at the top of the rail in place of "FixThisPlz", and used in e-mail subjects and webhook payloads; the public pages keep "FixThisPlz".
- **Choices**: open-ended lists (projects, people, the statuses and priorities of every project) are searchable selects; short fixed lists (the sort, one project's statuses and priorities) are plain dropdowns. A report's #number sits next to its title in rows and cards.
- **Languages**: English and French from V1 (step 7). The dashboard's language is the person's choice (Profile → Account), else the browser's `Accept-Language` when it names a supported language, else the hub's default (Settings → General, set by the setup); signed-out pages use the browser, then the hub's default. The hub writes it as `<html lang>` when it serves `index.html` (`Vary: Cookie, Accept-Language`), and the messages module picks its object from it when it loads, before any other module, so dates and numbers (`Intl`) follow and nothing flashes in the other language; changing the language saves, then reloads. French is a second object of the same `Messages` type (`ui/messages.fr.ts`), so the type checker asks for every key; counts go through `plural()` on `Intl.PluralRules` (French counts 0 as singular). French typography: a narrow no-break space before `: ; ? !`, « » quotes. A glossary, reusing the WordPress plugin's French wording (Signalement, À trier, Tableau, Responsable, Traité, Conseil, Clé d'API, Double authentification, Codes de secours…), is approved before the translation. A test fails on a missing or empty text, a French text equal to the English one outside a short allowlist, and literal JSX text or `aria-label` in the dashboard's components. The widget already follows the site's language and does not change.
- **Tips**, step 7: short good-practice notes (`role="note"`), each where it applies and with *Hide this tip*, the focus then moving to the next landmark:

  | Tip | Where | Gist |
  |---|---|---|
  | `triage-first` | Inbox with new reports | Decide confirmed, won't fix or duplicate, so nothing waits unseen |
  | `one-owner` | A report unassigned, neither new nor done | Assign one person, so everyone knows who is on it |
  | `priority-impact` | Priority field | Priority is the impact on users, not the loudest request |
  | `duplicate-note` | Status *Duplicate* chosen | Mention the original report in a note |
  | `notes-findings` | Note composer, empty history | Write what you tried: the next person starts there |
  | `allowed-addresses` | Project → Allowed addresses | The key is public; the addresses protect it |
  | `few-statuses` | Statuses and priorities | Rename freely, keep the list short |
  | `chat-webhook` | Project → Notifications, none yet | Send new reports to the team chat for same-day triage |
  | `retention` | Settings → Privacy | Screenshots can hold personal data: keep them only as long as needed |
  | `api-keys-read-only` | Profile → API keys | Use read-only keys for exports and dashboards |

  Dismissals are kept per person (`dismissed_tips`); *Show the tips* (Settings → Preferences, on) hides or shows them all, and *Show the hidden tips again* beside it clears the person's dismissals; an admin hides them for everyone (Settings → General, on).
- **Preferences**: a plain list of options, each a checkbox with a one-line hint, saved as soon as it changes and shown at once (put back if the hub refuses). V1 starts with one: *Close the report when I click outside it* (off). Keyboard shortcut options and the like join the same list later; options that need more than on/off get their own control in the same list.
- **Responsive**: every screen works at 390, 768 and 1280 pixels wide and in between, in English and in French: no horizontal page scroll (wide tables scroll inside their own box), no text overflowing its box, controls large enough to use by touch. The end-to-end suite visits every page at those three widths and fails on a horizontal page overflow (§13).
- **Accessibility**: WCAG 2.2 AA. Keyboard use everywhere, including the board; visible focus, never hidden under the sticky top bar; contrast in both themes; reduced motion respected; targets of at least 24 px; the row and card menus as the single-pointer alternative to dragging. Step 7 checks it (§13): axe on every page, also at 320 px for reflow, a keyboard suite, a contrast table, and a screen-reader pass written down in `docs/accessibility.md`.
- **Security headers**: strict CSP without inline scripts (`default-src 'self'; img-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`), `X-Content-Type-Options`, `Referrer-Policy: same-origin`, `Permissions-Policy`. The context is shown as text, never as HTML; page links are clickable only for `http(s)`.

## 10. Notifications and jobs

A domain change that notifies (a new report, a triage change, a note) queues one **event** in its own transaction: `{ id: "evt_…", type, at, actor, project, reports, change }` with the labels and excerpt of that moment. A refused change queues nothing. The worker then works out, as rights stand at that time, the in-hub notifications, e-mails and webhook deliveries it gives: the notifications are written in that same run, each e-mail and delivery is a job of its own. System-driven changes (a deleted status moving its reports, an unassignment because rights changed) and `new` → `seen` notify nobody.

### 10.1 E-mail

| Event | Who |
|---|---|
| New report | Users who can read the project's reports and turned "new reports" by e-mail on for it (default: admins) |
| Assigned | The new assignee, unless they assigned themselves; a bulk assignment sends one e-mail per assignee listing the reports |
| Mentioned | Each person a note mentions ("Ada mentioned you on report #12"), unless they wrote it, only while they still read the project's reports; an edited note notifies only the people it newly mentions |
| Status changed | The assignee of a report whose status changed, unless they changed it, while they still read the project's reports and turned it on (default off); a bulk change sends one e-mail per assignee listing the reports |
| Invitation, password changed | The person concerned |
| Sign-in link, password reset | The person concerned, from the package after step 5 (§6.2, §14) |
| API key created, two-factor turned off (by the person, by an admin, or by `FIXTHISPLZ_RESET_TWO_FACTOR`) | The person concerned, step 7; no opt-out, as for the password e-mails |

- Plain and HTML parts with a link to the report, the hub name in the subject (`[Hub name] New report #12 · Shop`), and the description cut at the e-mail excerpt length (§10.6). The reporter is always "a visitor": their e-mail never appears in a team e-mail.
- Who receives a team e-mail is checked again when it is sent: someone who lost the right, was unassigned, or whose mention was deleted in the meantime gets nothing.
- Team e-mails carry `List-Unsubscribe` to Profile → Notifications; invitation and password e-mails have no opt-out.
- English and French (step 7), from `emailMessages(language)`: a team e-mail and a security e-mail use the recipient's language (their choice, else the hub's default), an invitation the hub's default (an invitation has no language of its own), chat webhooks the hub's default; generic JSON payloads stay language-free. Dates are written with `Intl.DateTimeFormat(language, { timeZone: "UTC" })`.
- At most the hub-wide e-mails per minute of §10.6; the others wait their turn without using an attempt.
- **Mail server**: `SMTP_URL` when set (§4); otherwise the one of Settings → E-mail: host, port (1-65535), security (`none`, `starttls` (required), `tls`), user and password (optional, the password sealed in `settings` and never answered again, only replaced or removed; it is kept only while the host, port, security and user stay the same, so it must be typed again to change them and never follows the server elsewhere), sender (`Name <address>` or an address). Saving it rebuilds the mailer at once, without a restart: the next e-mail job and the next test use it, and the hub checks the server once and logs `smtp ready` or `smtp unreachable` (never the password). Removing it turns e-mail off. *Send a test* sends to the admin at once and shows the SMTP code of a failure, never the server's text. With `security: none` the screen warns that the password travels in clear.
- Turning e-mail off (or a restart without it) fails the e-mails still queued with "E-mail is off"; they stay retryable from Settings → Jobs.
- **V2**: e-mailing the reporter when their report reaches the resolved status. It needs the reporter's recorded consent (a protocol change), a one-click unsubscribe and reporter-language texts. Step 5 only says `isResolved` in `report.status_changed`.

### 10.2 In-hub notifications (the bell)

| Kind | Who | Text |
|---|---|---|
| `assigned` | The new assignee, unless they assigned themselves | "Ada assigned you #12 · Shop" (a bulk: "Ada assigned you 3 reports · Shop") |
| `mentioned` | Each person a note mentions, unless they wrote it (an edit: the newly mentioned only) | "Ada mentioned you on #12 · Shop" |
| `new_report` | Those who read the project's reports and want new reports in the hub for it | "New report #12 · Shop" |
| `status_changed` | The assignee of a report whose status changed, unless they changed it (not New → Seen) | "Ada moved #12 to Fixed · Shop" (a bulk: "Ada moved 3 of your reports to Fixed · Shop") |

- Written by the same fan-out that decides the e-mail recipients, with the same rights check, the in-hub choice of each person (§5.1: all on by default) instead of the e-mail one. They work without a mail server.
- When read, a notification of a project whose reports the person no longer reads is left out (and not counted); one whose report or note was deleted is gone with it.
- The dashboard asks for the unread count every refresh interval of §10.6 (default 30 seconds) while the page is visible, and reads the list when the panel opens or the count changes. Opening one marks it read; "Mark all as read" marks every one.
- Kept for the retention of §10.6 (default 90 days, or forever), read or not, then deleted by the daily job.

### 10.3 Webhooks

Ported from the plugin, per project, up to the maximum of §10.6:

- **Formats**: generic JSON, Slack, Discord, Teams (incoming webhook URLs). A bulk action sends one signed event per report in generic JSON and one summary message in the chat formats.
- **Events**: `report.created`, `report.status_changed` (not New → Seen), `report.assigned` (not an unassignment, which e-mails nobody either), each chosen per webhook; `test` from the Test button.
- **Generic JSON** carries `X-FixThisPlz-Event`, `X-FixThisPlz-Delivery`, `X-FixThisPlz-Webhook-Version: 1` and `X-FixThisPlz-Signature: sha256=<HMAC of the body>` with the webhook's own secret, plus the event `id` and a `timestamp` in the body so receivers can drop duplicates and refuse replays. Fields may be added within version 1; removing or renaming one is version 2.
- **Payload**: the hub name and URL; the project; the report's id, number, link, page, status (with `isDone` and `isResolved`), priority, assignee name; the change; the actor's name; the description cut at the webhook excerpt length (§10.6). **No reporter data**: no e-mail, no screenshot, no context.
- **URL checks**: `https` only, without a user or password in it; every address the host resolves to must be public (private, loopback, link-local, multicast and reserved ranges refused, IPv4-mapped forms included), at save time and again when connecting, on the address actually used (no DNS rebinding). `FIXTHISPLZ_ALLOW_LOCAL_WEBHOOKS` lifts both for development (§4). URLs are stored encrypted (§5.1).
- Redirects are not followed; the timeout is the webhook timeout of §10.6; any non-2xx answer is a failure; the answer is read up to 4 KiB.
- **Delivery log**: every delivery and each of its attempts is recorded (§5.1) and shown on the webhook's page; a finished delivery can be redelivered.
- **Rights**: webhooks are seen and changed only with reports: read on the project as well (§6.3).

### 10.4 Queue

E-mails, webhooks and the fan-out of events are jobs in the `jobs` table, run by a worker inside the server process:

- A job is claimed in one statement with a lease, so two workers never run it at once and a job cut off by a crash or a stop runs again once its lease ends. Delivery is therefore **at least once**: a crash between a successful send and its record sends again, and receivers deduplicate with the event id.
- A failed attempt is retried after the next delay of §10.6; once it has failed the maximum number of attempts, it is dead and shown as failed. A permanent failure (SMTP 5xx, HTTP 4xx other than 408 and 429, a URL that now resolves to a private address) is dead at once; `Retry-After` on 429 and 503 is followed, capped at the longest retry delay.
- The worker runs the concurrent jobs of §10.6 and reads the settings again before each run, so a change applies without a restart.
- Finished jobs, delivery rows and in-hub notifications are deleted by the daily maintenance (`jobs.prune`, at the maintenance hour of §10.6, 03:00 UTC by default; changing the hour moves the pending run at once). From step 6 it also runs, in this order and each step on its own (one that fails is logged and does not stop the others): the retention of §11.2, the clean-up of expired sessions and verification rows and of stray files, then the daily backup of §12.
- On `SIGTERM` or `SIGINT` the worker stops claiming and waits 10 seconds for the jobs in flight, then the server and the database close.

### 10.5 Jobs view

Settings → Jobs, for admins, shows the queue as it is:

- **States**, each a counter that filters the list: *pending* (waiting for its first run, or for its turn), *running* (leased now), *retry scheduled* (failed at least once, next attempt set), *dead* (failed for good, or cancelled). Done jobs are not listed.
- **List**, 50 a page, newest first, filtered by state and by kind (*E-mail*, *Webhook*, *Event*, *Maintenance*): a summary without any secret ("E-mail · Assigned → Ada", "E-mail · Invitation", "Webhook Slack · Shop · report.created", "Event · report.created · Shop"), the attempts, the last error, the next attempt. Never an address, a URL, a token or a description.
- **Actions**: *Retry now* on a dead job (it runs at once with a fresh count of attempts; a webhook's delivery shows retrying again) or a retry scheduled (its next attempt moves to now); *Cancel* on a pending job or a retry scheduled (it becomes dead, "Cancelled"; a webhook's delivery becomes skipped). A job that changed state meanwhile answers `409 hub_job_state`.
- **Recurring jobs** (the daily maintenance) are shown apart with their next run, without actions: never Cancel, even while a failed run waits for its retry.
- It replaces step 5's "recent failures" of e-mails: that is the *dead* and *E-mail* filters.

### 10.6 Adjustable values

Set by an admin in Settings and stored in `settings`; the API refuses a value outside its bounds (`400 hub_invalid_request`). Only the queue's inner mechanics stay fixed: the lease (2 minutes, longer than any timeout), the idle poll (1 second) and the stop grace (10 seconds); so do safety limits that are not behaviour a team tunes: the sign-in lockout and the e-mailed links' request limits (§6.2), the SMTP timeouts (30 s), the 4 KiB webhook answer, and page sizes; from step 6 also the batch sizes of retention and reseal (500 rows), the free space a backup needs (twice the database), the clean-up of expired sessions and verification rows and of temporary files older than an hour, and `secure_delete`; from step 7 only the throttle of an API key's last-used write (once a minute per key) and the code format authenticator apps fix (6 digits, 30 seconds). The two-factor and API key safety numbers are settings (Security below), not fixed limits.

| Section | Value | Default | Bounds |
|---|---|---|---|
| General | Hub name | "FixThisPlz" | 1-60 characters |
| General | Bell refresh interval | 30 s | 10-600 s |
| General | Notifications kept | 90 days | 1-365 days, or forever |
| General | Default language (step 7) | The setup page's language, else English | English or French |
| General | Show tips to everyone (step 7) | On | On or off |
| E-mail | E-mails per minute, hub-wide | 60 | 1-1000 |
| E-mail | E-mail excerpt | 300 characters | 0-1000 (0: no description) |
| E-mail | E-mailed links valid for (package after step 5) | 30 min | 5-1440 min |
| Webhooks | Webhooks per project | 5 | 1-50; lowering it keeps the existing ones but refuses new ones |
| Webhooks | Webhook excerpt | 140 characters | 0-500 (0: no description) |
| Webhooks | Webhook timeout | 5 s | 1-30 s |
| Webhooks | Deliveries kept per webhook | 100 | 10-1000, or all |
| Webhooks | Delivery log kept | 30 days | 1-365 days, or forever |
| Jobs | Attempts before a job is dead | 6 | 1-20 |
| Jobs | Retry delays | 1 min, 5 min, 30 min, 2 h, 12 h | Each 10 s-48 h; exactly one fewer than the attempts, so changing the attempts adds delays (a copy of the last one) or drops the last ones |
| Jobs | Concurrent jobs | 4 | 1-16 |
| Jobs | Finished jobs kept | 30 days | 1-365 days, or forever |
| Jobs | Maintenance hour | 3 (03:00 UTC) | 0-23, UTC |
| Privacy | Done reports kept, counted from done | Forever | 1-120 months, or forever |
| Privacy | Screenshots of done reports kept | As long as the report | 1-3650 days, or as long as the report |
| Privacy | Reporter e-mail of done reports kept | 90 days | 1-3650 days, or forever |
| Privacy | Closed invitations kept (accepted, cancelled or expired) | 30 days | 1-365 days, or forever |
| Privacy | Audit entries kept | 365 days | 30-3650 days, or forever |
| Security (Privacy before step 7) | Breached-password check (§6.2) | Off | On or off |
| Security (Privacy before step 7) | Breached-password check waits for the service | 3 s | 1-10 s; then the password is accepted |
| Security | Two-factor required for admins (§6.2) | Off | On or off; on only by an admin who uses it |
| Security | Failed codes before the second step locks | 5 | 3-20, per account, consecutive |
| Security | Second step locked for | 15 min | 1-1440 min |
| Security | Time to type the code after the password | 10 min | 2-30 min |
| Security | Recovery codes per set | 10 | 5-20; applies to the next set made |
| Security | API keys per person | 10 | 1-100; lowering it keeps the existing ones but refuses new ones |
| Security | Longest API key lifetime | 365 days | 1-3650 days, or no limit; applies to new keys |
| Security | Requests per minute per API key | 120 | 10-6000 |
| Security | Invalid API keys per client address | 20 | 5-1000, within the window below |
| Security | Window of the invalid API keys | 15 min | 1-1440 min |
| Backups | Daily backup | On | On or off |
| Backups | Daily backups kept | 7 | 1-90, or all |
| Backups | Before-migration copies kept | 3 | 1-20, or all |
| Backups | Low disk space warning below | 1024 MB | 100-102400 MB |

The mail server (E-mail) is stored the same way (§10.1), without bounds of its own beyond its validation.

## 11. Privacy and security

- **Masking**: per project (§8). Enabled, the values of query parameters whose names contain a listed word become `…` in every URL of the context (credentials and fragments dropped, URLs inside texts included; a readable value that carries its own query, such as a return URL in `next=` or `redirect_uri=`, has its listed values masked too), and e-mail addresses, Bearer tokens, JWTs and long tokens in its texts are masked; the other URL values stay readable for debugging. The widget applies it before sending and the hub again on reception. Disabled, nothing is masked. The WordPress plugin keeps masking every query value until its next version. The description is never masked: a reporter may type anything in it.
- **No IP address** is stored; rate limits keep addresses in memory only.
- **Logs**: structured JSON lines; never passwords (the mail server's included), keys, tokens, reporter e-mails, descriptions, e-mail addresses (of recipients, of people asking for a link, or typed at sign-in), or webhook URLs.
- **Files**: the hub creates its files with umask `077` (database, screenshots, backups), and opens the database with `PRAGMA secure_delete = ON`, with FTS5's `secure-delete` option on `reports_fts`, so erased text does not survive in free pages; after a retention run or an erasure the WAL is checkpointed (`TRUNCATE`).

### 11.1 Encryption at rest

- **Sealed** with AES-256-GCM, each with a key of its own derived from `FIXTHISPLZ_SECRET` (HKDF purposes in `crypto.ts`): reporter e-mails (with a keyed HMAC-SHA-256 of the trimmed, lower-cased address for lookups), job payloads' tokens, the mail server's password, webhook URLs and secrets, and from step 6 **screenshots** (`<id>.sealed`: a binary `FTP1` header, IV, ciphertext, tag). A one-off job seals the screenshots stored before step 6; the screenshot route opens both forms meanwhile.
- **Not sealed**: descriptions, page URLs and contexts (search and lists need them; volume encryption covers them), and team e-mails (sign-in looks them up). The README says so.
- **Key check**: `settings[security.keyCheck]` holds a constant sealed with its own purpose, written at the first start of step 6 (on an upgraded hub, only once an existing sealed value opens with the secret). At every start the hub opens it; when it does not open (or, before it exists, when sealed values exist and none opens), the hub **refuses to start** with one fixed message, which names the three ways out: give the right secret; set `FIXTHISPLZ_SECRET_PREVIOUS` to the old one and the new one in `FIXTHISPLZ_SECRET` (rotation); or start once with `FIXTHISPLZ_FORGET_SEALED_DATA=true`. This replaces step 5's behaviour, where the hub ran on and e-mails became unreadable.
- **Rotation**: with `FIXTHISPLZ_SECRET_PREVIOUS`, every sealer opens with the current key then the previous one and always seals with the current one; reporter lookups match either hash. The `security.reseal` job re-seals and re-hashes, 500 rows a run until none is left: reporter e-mails, webhooks, the mail server's password, sealed job tokens, screenshots, and from step 7 the two-factor rows (the recovery codes, sealed by the hub with a purpose of their own, and the TOTP secret, which Better Auth encrypts with the key it derives from the secret: opened with the previous derived key, encrypted again with the current one through `better-auth/crypto`); then it rewrites the key check, audits `secret.rotated` and logs that `FIXTHISPLZ_SECRET_PREVIOUS` can be removed. Sessions end with the old secret (Better Auth signs cookies with it): everyone signs in again.
- **Forgetting**: `FIXTHISPLZ_FORGET_SEALED_DATA=true` with a new secret empties reporter e-mails and their hashes (`reporter_email_removed_at` set), disables every webhook ("URL lost: enter it again"), removes the mail server's password, makes jobs with sealed tokens dead ("Secret changed"), deletes sealed screenshots (`screenshot_removed_at` set), from step 7 deletes the two-factor rows it cannot open and turns those accounts' two-factor off (each person then turns it on again), audits `secret.forgotten` with the counts, then writes a new key check. Without a mismatch it does nothing but warn.

### 11.2 Retention

Run by the daily maintenance (§10.4), or at once with *Apply now* (Settings → Privacy, which also shows what the next run would remove). Deletions go 500 rows at a time; files are removed once their rows are committed; one `retention.ran` audit entry by "System" gives the counts; nobody is notified.

| What | Setting (§10.6) | Effect |
|---|---|---|
| Done reports | Months after `done_at` | The report goes, with its history, notes, mentions, notifications (cascade), its search index entry (trigger), its screenshot file, and the queue's copies (`forgetReportsInQueue()`: jobs and deliveries whose payload names it) |
| Screenshots of done reports | Days after `done_at` | The file goes; `has_screenshot = 0`, `screenshot_removed_at` set |
| Reporter e-mail of done reports | Days after `done_at` | `reporter_email_enc` and `reporter_email_hash` emptied, `reporter_email_removed_at` set |
| Closed invitations | Days after acceptance, cancellation or expiry | The row goes (they hold an e-mail); audit entries keep its id |
| Audit entries | Days | The entries go |
| Not done reports | none | Never deleted automatically |
| Expired sessions and verification rows, temporary files older than an hour, screenshot files without a report | fixed | Deleted every day (stray files appear after a restore) |

Notifications, finished jobs and the delivery log keep their own values (§10.6); backups their counts (§12).

### 11.3 Reporter requests

For admins, in Settings → Privacy:

- **Find**: the hash of the typed address finds the reporter's reports in every project (project, number, date, status, screenshot); a second list, "Also mentioned in descriptions", gives the reports whose description contains the address (an FTS phrase query), to tick one by one.
- **Export**: one ZIP, `reports.json` (per report: project, number, dates, description, page URL, context as stored, the reporter e-mail, the status label and the status history with dates; the team's notes only with *Include team notes*, their authors shown as "Team member") and `screenshots/<project id>-<number>.jpg`. Never another reporter's data (a ticked report mentioning the address keeps its own reporter's e-mail, context and screenshot out), nor team members' names or e-mails (notes' authors and mentions read "Team member").
- **Erase**, two modes: *Delete* (the default) deletes the reports as retention does; *Anonymise* keeps the number, status, priority, assignee, history and notes, and removes the e-mail and its hash, the screenshot, the description (it becomes "Erased at the reporter's request"), the context (reduced to the minimal valid one) and the page URL (reduced to its origin), then sets `anonymised_at`; the search index follows by its trigger. The queue's copies go in both modes.
- **Erasure ledger**: `<data>/erasures.jsonl`, outside the database, one line per erasure: its time, mode and report ids, no personal data. At every start the hub applies it again to reports created before each line's time, so a restored older backup does not bring erased data back.
- The address travels only in `POST` bodies; it is never in a URL, the log or the audit, which records `privacy.searched`, `privacy.exported` and `privacy.erased` with counts, the mode and the report ids.

### 11.4 Audit

Readable by admins in Settings → Audit, never changed or deleted but by its retention (§11.2). Each entry: when, who (a name snapshot, or "System"), the action, the project, the target, and a few values that never hold a password, token, URL, secret, typed e-mail or description.

| Group | Actions |
|---|---|
| Sign-in | `sign_in`, `sign_in_failed` and `locked` (only against an existing account, an unknown address is not recorded; `locked` once, by the failure that locks the account, never for the refused attempts that follow), `password_changed`, `password_reset`, `sign_in_link_used`, `session_revoked`; from step 7 `two_factor.enabled`, `two_factor.disabled`, `two_factor.reset` (the target, by an admin or "System"), `two_factor.recovery_codes_regenerated`, `two_factor.recovery_code_used` (codes left), `two_factor_failed` and `two_factor_locked` (against the account, as `sign_in_failed` and `locked`) |
| API keys (step 7) | `api_key.created` (name, read-only, expiry), `api_key.revoked` (name, by the owner or an admin) |
| Team | `invitation.created`, `.resent`, `.cancelled`, `.accepted` (role and access), `user.role_changed`, `user.access_changed` (from and to), `user.deleted` (name) |
| Projects | `project.created`, `.deleted`, `.archived`, `.unarchived`, `.key_replaced` (with or without grace), `.origin_added`, `.origin_removed`, `.masking_changed` |
| Webhooks | `webhook.created`, `.changed`, `.deleted`, `.secret_revealed`, `.secret_rotated` (the URL hint only) |
| Settings | `settings.changed` (section, keys, from and to; a password as "changed"), `email.server_saved`, `email.server_removed`, `job.retried`, `job.cancelled` |
| Reports | `report.deleted` (number; one entry with the count for a bulk delete), `reports.exported_csv` (filters and count) |
| Privacy | `privacy.searched`, `privacy.exported`, `privacy.erased`, `retention.ran` |
| Operations | `backup.created`, `backup.failed`, `backup.downloaded`, `backup.deleted`, `secret.rotated`, `secret.forgotten` |

Entries are written in the transaction of the change (`recordAudit(tx, …)`, as `enqueue()`); where Better Auth writes on its own (sign-in, password, sessions, two-factor), right after its answer. An entry written during a request made with an API key also holds `via: { key, prefix }` (§6.5), from a request context `recordAudit()` reads, so no caller passes it. The group filter gains `api_keys`.

## 12. Running it

- **Image**: `packages/hub/Dockerfile`, multi-stage on `node:24-alpine`: the build stage installs with the lockfile, builds the hub with its workspace dependencies (schema, widget) and `pnpm deploy`s the hub's production files; the runtime stage adds `dumb-init`, runs as the `node` user with `/data` its only volume, `EXPOSE 3000`, `HEALTHCHECK` on `/health/ready`, and works with `--read-only`. The CI builds it and runs a smoke test (it starts on an empty volume, `/health/ready` answers 200, the setup code is logged, the user is not root, `docker stop` ends within the grace, the image stays under its size budget). Publishing to `ghcr.io/fixthisplz/hub` comes once V1 is validated, from an `image` job of `release.yml` (tags pushed with the workflow's token start no other workflow): it runs after `publish`, only when a `@fixthisplz/hub@<version>` tag was just created, waits on a `ghcr` environment whose required reviewer is the maintainer, builds linux/amd64 and linux/arm64 (arm64 on GitHub's native arm64 runner, no emulation), runs `scripts/docker-smoke.sh` on the built image before pushing, and pushes `:<version>`, `:<major>.<minor>` and `:latest` with OCI labels (`org.opencontainers.image.source` the public repository) and a provenance attestation. Step 7 prepares the job and never runs it. A `compose.yaml` example (building from source until the image is published, then `image: ghcr.io/fixthisplz/hub:0.1.0`) runs it behind Caddy (HTTPS out of the box) with `stop_grace_period: 30s`, since the hub's own stop takes up to 10 seconds plus the database's close.
- **Health**: `GET /health/live` (process up, `no-store`) and `GET /health/ready`: `200` when the database answers, every migration is applied, the data folder and `screenshots/` are writable and the hub is not stopping, else `503`; the body is `{ status, checks: { database, migrations, storage } }`, each `ok` or `failed`, never a path, a version or a count. **Soft signals** never fail readiness (a single instance has nowhere else to go): free disk space below the warning, dead jobs and the oldest due job's age, the last backup's result and age, a rotation in progress; admins read them at `GET /status`, on Settings → Backups and as the warning dot of §9.
- **Migrations** run at start-up, in a transaction, after a copy of the database file with `VACUUM INTO` (nothing else runs yet): `backups/before-migration-<time>.db`, kept by the count of §10.6.
- **Backups**: the daily maintenance writes `backups/fixthisplz-<date>.db` with SQLite's online backup API (page by page, so the public endpoint is not blocked), as a temporary file checked with `PRAGMA quick_check`, set to `0600`, then renamed; it is skipped and audited `backup.failed` ("Not enough disk space") when the free space is under twice the database's size. Kept: the counts of §10.6, per kind; manual backups (*Back up now*, `fixthisplz-<date>-<time>-manual.db`) until an admin deletes them. Screenshots are not copied (immutable files named by id: the README says to copy `/data` off the server, `backups/` and `screenshots/` together). Admins download (audited) and delete them from Settings → Backups. **Restore** is by hand, documented in the README: stop the hub, copy the backup over `fixthisplz.db` and remove the `-wal` and `-shm` files, start with the same secret; the erasure ledger is applied again, and a report whose screenshot file is gone shows "Screenshot no longer available".
- **Widget file**: the hub serves the widget's CDN build, the version it was built with, under `/widget/` (cross-origin readable, `Access-Control-Allow-Origin: *`; hashed chunks cached for good, `index.js` revalidated) and redirects `/widget.js` to `widget/index.js` (a relative `Location`, revalidated, with the same CORS header, since browsers check it on each redirect of a module script), so the chunks load from beside it; the project's Widget topic offers that snippet too.
- **Reverse proxy**: the README and the `compose.yaml` example use Caddy.

## 13. Tests

- **Unit**: `can()` with every role, area, level and scope (full coverage); protocol rules and every error code; status rules; payload formats and signatures; retry schedule; SSRF checks; every setting's bounds and default; encryption round trip; config validation; the job states and their summaries; who gets each in-hub notification.
- **Integration** (Vitest, `app.request()`, a temporary SQLite file): every route signed out, with each right, and with a personal key (normal and read-only); setup code; invitations; lockout; CSRF and `Origin` refusals; CORS per project; key replacement grace period; retention job; jobs surviving a restart; who receives each e-mail and in-hub notification as rights stand when it is sent; a settings change applied by the next run; a mail server saved in the settings used by the next e-mail without a restart, and `SMTP_URL` winning over it; webhook routes refused without reports: read; retrying and cancelling jobs; the e-mailed links never telling whether an address exists, expiring, working once and rate-limited; from step 6: one audit entry per audited action with the right actor and no forbidden value; the key check, the refusal to start, rotation and the forget mode; each retention at its exact boundary on a fake clock, with its cascades and the queue's copies; the reporter search, export and both erasures, the ledger applied again after restoring an older database; backups (`quick_check`, mode, counts per kind, low disk, manual, download refusing other names) and a scripted restore; readiness failing for each check.
- **End to end** (Playwright, Chromium and Firefox): start the hub on a temporary folder, set up the admin, create a project, send a report from `examples/basic` with a screenshot, find it in the inbox, triage it on the board, check a member with "chosen projects" sees only theirs, receive the webhook on a local test receiver. The hub's own suite (`packages/hub/e2e`) starts the built hub that way with local webhooks allowed; step 5 adds its webhook scenario (a project, its address, a signed generic webhook added in the dashboard, a report to the public endpoint, the signed delivery checked on the receiver and shown delivered in the log), a responsive check (`e2e/responsive.spec.ts`) visits every page of the dashboard (sign-in, setup, inbox, list, report, board, projects and each topic, a webhook's log, each settings section, the profile and each topic, the bell's panel and page) at 390, 768 and 1280 pixels wide and fails when the page scrolls sideways (`scrollWidth` above `clientWidth` of the document); step 7 the rest:
  - the example page reads the hub endpoint from its address (`?mode=hub&endpoint=…`, the settings URL derived from it) instead of at build time, and the hub's Playwright config serves its production build on port 4392;
  - `journey.spec.ts`: an admin creates a project in the dashboard, adds `http://localhost:4392` and a generic webhook; the widget on the example page (`capture=dom`) picks an element and sends with a screenshot; the inbox count rises, the report opens (seen) with its screenshot; it is triaged (Confirmed, High, assigned to oneself, a note) and moved to In progress on the board by keyboard; the signed delivery reaches the receiver and shows delivered in the log;
  - `member.spec.ts`: a member invited with chosen project A (reports: write) accepts in a fresh context and sees A only; project B's report page says not found and `GET /api/v1/reports/{B}` answers 404;
  - `keys-2fa.spec.ts`: a key made in Profile calls the API without a cookie (200), a read-only key's `PATCH` is 403, a revoked key 401; two-factor turned on (the code computed in the test with `node:crypto`), then signing in with a code, and once with a recovery code;
  - `language.spec.ts`: a browser in `fr-FR` sees the sign-in page in French; switching the profile to English reloads in English; the responsive check also runs every page in French at 390 px;
  - `a11y.spec.ts`: axe (`@axe-core/playwright`, tags `wcag2a`, `wcag2aa`, `wcag21aa`, `wcag22aa`) on every page of `dashboardPages()`, at 1280 px in both themes, at 390 px and at 320 px (reflow) in the light theme; any violation fails, exceptions listed in one commented array;
  - `keyboard.spec.ts`: the skip link first and moving the focus to the main region; dialogs trapping the focus, closing on Escape and giving it back; the bell, menus and searchable selects by keyboard; board moves by keyboard with their live-region text; the focus never under the sticky top bar on a phone; targets of at least 24 px;
  - a unit table of every token pair used (text, muted text and accent on each surface at 4.5:1; the focus ring and dots at 3:1) in both themes; and a manual screen-reader pass (NVDA and Orca with Firefox, VoiceOver when a Mac is at hand) written down with its findings in `docs/accessibility.md`.
- Step 7's integration tests: every operation of the OpenAPI document with a key, a read-only key, an expired key and a key whose owner lost access; session-only refusals; a key and a cookie together decided by the key; the rate limit and the invalid-key limit on a fake clock; the last-used throttle; `via` in the audit without the key; the two-factor enrolment, sign-in by password and by link needing a code, single-use recovery codes, the lockout and every two-factor setting applied on the next request, the admin requirement on every route and on keys, the admin reset and `FIXTHISPLZ_RESET_TWO_FACTOR`, reseal and forget mode with two-factor rows; the language of `index.html` per person, browser and default, and of each e-mail per recipient; tips per person and hub-wide; an OpenAPI lint (tags, summary, `security`, error codes known, bodies sampleable) and the reference page's examples sent through `app.request()` with a real key.
- CI runs them all, as for the widget, in two end-to-end jobs side by side: the journeys (Chromium and Firefox, under Xvfb) and the layout and accessibility checks (Chromium: responsive, axe, keyboard), each building on its own; at most 6 minutes per job.

## 14. Work order

Each step is reviewed before the next one. Steps 1 to 3 give a usable hub.

1. **Base**: package, config, Drizzle schema and migrations, Better Auth, setup, sign-in, profile, catalogue.
2. **Projects and access**: projects, origins, keys, `member_access`, `can()`, invitations, team page.
3. **Endpoint and reports**: protocol v1 endpoint, report storage, inbox, list, report page, statuses and priorities.
4. **Tracker**: board, bulk actions, notes and history, assignees, search, CSV export, settings for statuses and priorities; then, after review, per-project statuses and priorities, the resolved status, row menus, board filters and reordering, note mentions, editing and deletion; then, after a second review, the bulk bar's project choice, the report's side kept on the list and the inbox, closing on a click outside as a preference (Settings → Preferences), board drops at a chosen place in another column, and the default priority as a chip.
5. **Jobs and notifications**: hub settings (General, Notifications), queue, e-mail to the team, per-project webhooks and their delivery log, the screens for them (Settings, Profile → Notifications, the project's Notifications topic). Not in it: widget customisation, keyboard shortcuts.
   Then, after review, in four passes: (1) webhook rights tied to reports: read, the settings in sections (Team, General, E-mail, Webhooks, Jobs, Preferences), the mail server in the dashboard, and the jobs view; (2) in-hub notifications (the bell) with two channels in Profile → Notifications; (3) as a small package of its own, the sign-in link and password reset e-mails, on the queue and mailer; (4) a responsive pass on every screen at 390, 768 and 1280 pixels, with its end-to-end check.
6. **Privacy and operations**: encryption, retention, reporter export and erasure, audit list, backups, Docker image, health checks, in five passes: (1) the audit list with every audited action, the Privacy and Backups settings sections, the maintenance hour, Cancel on a retry scheduled, and no typed e-mail in the sign-in log; (2) encryption hardening: key check, rotation, refusal to start, forget mode, `FIXTHISPLZ_SECRET_FILE`, sealed screenshots; (3) retention and reporter requests, with the erasure ledger; (4) backups, health and `/status`, the warning dot; (5) the Docker image and its CI job, `/widget.js`, the README sections, the catalogue.
7. **Finish** (done 2026-11-27): API keys and OpenAPI page, two-factor, French, tips, the end-to-end suite and the accessibility review, README (quick start becomes real; roadmap), the release preparation, Tududi notes. In five passes, each starting with its failing tests: (1) a `Caller` (the signed-in person by session or by key) in place of Better Auth's session type, a request context for the audit, the CI's Docker actions moved to their Node 24 versions and pinned by SHA; then the languages: `<html lang>` per request, the messages chosen when they load, `plural()`, the French dashboard after the glossary, French e-mails, the default language and the person's language; (2) API keys with Profile → API keys and Settings → Security (Breached passwords moved there), then the `/api/docs` page with the document's security schemes, its examples, a lint and the examples run; (3) two-factor (the sign-in link's challenge, reseal and forget mode, the lockout from the settings, the QR code, recovery codes, the admin requirement, the admin reset, `FIXTHISPLZ_RESET_TWO_FACTOR`, the security e-mails), then the tips; (4) the end-to-end journeys and the accessibility review, with the fixes they find and the CI split; (5) the documentation (README quick start, roadmap, hub and example READMEs, CONTRIBUTING, SECURITY, RELEASING, a root CHANGELOG) and the release preparation (the image job, the compose image line, the hub's changeset), stopping before any public step: pushing `main`, publishing to npm and ghcr.io, tags and releases stay the maintainer's go, one by one.

## 15. Decisions to take

1. **SQLite driver**: `better-sqlite3` (mature, fastest, native module compiled for the image) or `node:sqlite` (built into Node, no native build, still marked experimental in some versions). *Proposed:* `better-sqlite3`, checked again against Node 24's `node:sqlite` status when step 1 starts.
2. **French in the dashboard from V1** (§9). *Proposed:* yes, the first users are French-speaking.
3. **Reports numbered per project** (§5.1). *Proposed:* yes.
4. **Captcha left out of V1** (§7.1), with rate limits and the honeypot only. *Proposed:* yes; added if spam shows up.
5. **Breached-password check off by default** (§6.2), since it calls an outside service. *Decided:* yes.
6. **Step 7** (decided 2026-11-27): Settings → Security holds two-factor, API keys and Breached passwords; the last admin's lost phone is `FIXTHISPLZ_RESET_TWO_FACTOR`; no "trust this device"; the QR code from `uqr` drawn as SVG; the language in Profile → Account and the tips switch in Settings → Preferences; endpoint descriptions stay in English; security e-mails on a new key and when two-factor is turned off; the two-factor and API key safety numbers are admin settings (§10.6), only the last-used throttle stays fixed; 320 px for the accessibility check only; the setup's language becomes the hub's default and invitations use it; the hub is not published to npm; Changesets for the packages plus a root `CHANGELOG.md` in Keep a Changelog format; 0.1.0 for every package; amd64 and arm64 images.
