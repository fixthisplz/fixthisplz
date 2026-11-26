# V1 hub: design

**Status:** draft, awaiting the maintainer's validation
**Roadmap stage:** V1, see the [README](../../README.md#roadmap). Tududi task `sz09gn1gghn7akx`.
**Inputs:** the [V0 spec](2026-11-24-v0-extract-design.md) (protocol v1), the abandoned [dashboard V0 draft](2026-11-24-dashboard-v0-design.md) (server rules reused here), the inventory of the WordPress plugin's tracker, and the [design mockup](../design/hub-v1-mockup.html).

## 1. Goal

`@fixthisplz/hub` is the self-hosted server of FixThisPlz: one container that receives reports from the widget and gives a team a small tracker to triage and fix them. V1 ports the plugin's tracker and adds what WordPress used to provide: accounts, projects and keys, e-mail delivery, and a job queue.

### Done means

1. `docker run -p 3000:3000 -v fixthisplz:/data -e FIXTHISPLZ_SECRET=… ghcr.io/fixthisplz/hub` starts a hub; the first visit creates the first admin (§6.1).
2. An admin creates a project, adds the site's address, pastes the widget snippet into the site, and the reports arrive in the inbox.
3. The team triages them in the list, the board and the report page (status, priority, assignee, notes, history), within the rights each member was given (§6.3).
4. E-mails and webhooks go out for the plugin's events, and a failed webhook is retried.
5. Unit, integration and end-to-end tests pass in CI, including widget → hub → dashboard.

## 2. Scope

### In

- Public endpoint: protocol v1, unchanged (§7.1).
- Accounts: first-run setup, invitations, password and sign-in link, sessions, personal API keys (§6).
- Roles: admin and member, member access per project or for every project (§6.3).
- Projects: public key, allowed addresses, members (§8).
- Tracker: inbox, list, board, report page, statuses and priorities per project, assignee, notes with mentions, history, bulk actions, CSV export (§9).
- Notifications: e-mail and webhooks (generic signed JSON, Slack, Discord, Teams) through a retried job queue (§10).
- Privacy: a per-project masking rule (on by default: the values of URL parameters whose names contain a listed word, e-mail addresses and tokens), applied by the widget before sending and again by the hub on reception; reporter e-mail encrypted at rest; retention and purge; export and erasure of one reporter's data (§11).
- Management API v1 with OpenAPI documentation, used by the dashboard itself (§7.2).
- Docker image, health checks, backups (§12).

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
| Authentication | [Better Auth](https://better-auth.com) with its Drizzle adapter | Password, sign-in link, sessions, API keys and two-factor are plugins; nothing hand-made around passwords or tokens |
| Authorisation | Our code: one table and `can()` (§6.3) | Our rights depend on data (per project), not on fixed roles |
| Database | SQLite (`better-sqlite3` or `node:sqlite`, see §15) with Drizzle ORM and Drizzle Kit migrations | One file, no database server, typed queries |
| E-mail | Nodemailer over SMTP | The standard; works with any provider |
| Jobs | A `jobs` table and an in-process worker (§10.3) | Retries survive a restart without Redis |
| Dashboard | React 19 + Vite, React Router, TanStack Query; plain CSS with the mockup's tokens | Interactive views (board drag and drop, bulk actions, live counts) talk to the same API as scripts |
| Tests | Vitest, Playwright | Same tools as the widget |

Node ≥ 24 (the CI already runs it). The package is published to npm and as a container image once V1 is validated.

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
│   │   ├── notify/          # e-mail and webhook senders, payload formats
│   │   ├── jobs.ts          # queue and worker
│   │   └── routes/          # thin Hono handlers, one file per resource
│   ├── shared/              # Zod schemas and types used by the server and the dashboard
│   └── ui/                  # the React dashboard, built by Vite into dist/ui
├── test/
└── CATALOGUE.md
```

Business rules (`access.ts`, `ingest/`, `reports/`, `notify/`, `jobs.ts`) do not import Hono: handlers only translate HTTP to calls. This keeps the rules testable alone and the framework replaceable.

## 4. Configuration (environment)

| Variable | Default | Meaning |
|---|---|---|
| `FIXTHISPLZ_SECRET` | none, required | At least 32 random bytes (base64). The keys for sessions and for the e-mail encryption are derived from it with HKDF. The server refuses to start without it |
| `FIXTHISPLZ_URL` | none, required | Public base URL of the hub (`https://bugs.example.com`), used in links and cookies |
| `FIXTHISPLZ_DATA_DIR` | `/data` | Folder of `fixthisplz.db`, `screenshots/` and `backups/` |
| `PORT` | `3000` | Listening port |
| `SMTP_URL` | none | `smtps://user:pass@host:465`. Without it, e-mails are off: invitations show a link to copy, sign-in links are hidden |
| `SMTP_FROM` | `FixThisPlz <no-reply@host>` | Sender |
| `FIXTHISPLZ_TRUST_PROXY` | `false` | Read the client address from `X-Forwarded-For` (behind a reverse proxy) |

Everything else (retention, statuses, notifications) is set in the dashboard and stored in the database.

## 5. Data

### 5.1 Tables

Better Auth owns `user`, `session`, `account`, `verification`, `apikey` and `twoFactor` (its own schema, generated into our Drizzle schema). Our tables:

```sql
user            -- Better Auth's, plus: role TEXT NOT NULL ('admin' | 'member')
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
                 seen_at, status_changed_at, done_at)
report_activity (id, report_id, at, user_id NULL, kind, from_value, to_value, body, edited_at NULL)
                -- kind: created | status | priority | assignee | note | note_deleted
note_mentions   (activity_id, user_id)                     -- the people a note mentions; deleted with either
notification_prefs (user_id, project_id NULL, on_new, on_assigned)
user_preferences (user_id PRIMARY KEY,                     -- the dashboard's options of one person (§9)
                  close_report_on_click_outside INTEGER NOT NULL DEFAULT 0)
webhooks        (id, project_id, url, format, events_json, secret_enc, enabled)
jobs            (id, kind, payload_json, run_at, attempts, last_error, done_at)
settings        (key, value_json)                           -- retention, hub name…
schema_version  -- Drizzle Kit's migrations table
```

- `reports.number` counts per project (`#128` in project A and `#128` in project B), so a client never sees another client's volume. The API addresses reports by `id`.
- Screenshots go to `screenshots/<id>.jpg`, written under a temporary name and renamed once the row is committed.
- `member_access`: a member has either one row with `project_id NULL`, or one row per chosen project, never both. A partial unique index and a check in the code enforce it.
- Deleting a project deletes its reports, screenshots, origins, webhooks, access rows, statuses and priorities.
- `reports.board_position` orders a board column (one project, one status), smallest first. A new report, and a report whose status changes, goes to the top of its column; moving a card within its column renumbers the cards after it. A card dropped on another column of the board changes status and lands at the place it was dropped, both in one transaction (§7.2). The list keeps its own sorts.
- `user_preferences` holds one row per person who changed an option; without a row, every option has its default (all off). One column per option, so each is typed and has its own default; a new option is a new column with a default, in a new migration.
- A note can be edited by its author (`edited_at` is set and the dashboard shows "edited") and deleted by its author or an admin: the note and its mentions go, and a `note_deleted` entry by whoever deleted it takes their place in the history.
- Deleting a person (§6.4) deletes their account, sessions, passwords, access rows, notification preferences, dashboard preferences and personal API keys (cascade). Every other column that points at a user (`invitations.invited_by`, `reports.assignee_id`, `report_activity.user_id`, the audit entries) is nullable with `ON DELETE SET NULL`, so what they did stays; the dashboard shows such a user as "Former member" ("—" for an invitation's author).

### 5.2 Statuses and priorities

Each project has its own lists, since teams name urgency their own way (a company may want *Manager*, *Direction*, *Board*). A new project starts with the plugin's: `new`, `seen` (both locked), `confirmed`, `in_progress`, `fixed`, `wont_fix`, `duplicate`; the last three count as done, and `fixed` is the resolved one. Priorities: `low`, `normal` (default), `high`, `critical`.

- An admin renames, recolours, reorders, adds and deletes them in the project's settings: up to 20 statuses and 10 priorities per project; deleting one moves its reports to another of the same project. Keys are made from the label, unique in the project, and never change.
- `new` and `seen` exist in every project and stay locked (never done, never deleted, never resolved): the inbox and the unread count read them across projects. Opening a `new` report makes it `seen`.
- "Counts as done" stays a flag of each status, so each project chooses its own done statuses; a report gets its done date on reaching one (retention, §11, reads it).
- Exactly one status per project is **resolved**: it is always a done one, and reaching it is what will tell the reporter that the report is fixed (V2, see §2). Marking another status resolved moves the flag (and makes it done); the resolved status cannot stop being done, and deleting it names the status that becomes resolved, as deleting the default priority names the new default.
- The upgrade to per-project lists copies the hub-wide lists of step 4 into every existing project, keeps each report on the same keys, and marks resolved each project's first done status (`fixed` unless renamed away); a hub with no done status gets `fixed` back.
- Across projects (the list without a project filter), values are told apart by their project: "Shop - Normal". Sorting by priority uses each priority's position in its own project.

### 5.3 Why SQLite only

A hub receives tens of reports a day; SQLite in WAL mode handles thousands of writes a second, needs no server, and backs up as one file. Postgres would only bring several hub instances behind a load balancer, which a bug tracker does not need, and supporting both doubles the schema, the migrations and the CI (Drizzle schemas are per database). If the need appears, Postgres comes with an export/import tool. The README's "Postgres optional" becomes "Postgres later, if needed".

## 6. Accounts and access

### 6.1 First run

When the `user` table is empty, every page redirects to `/setup`. The form needs the **setup code** printed once in the server log at start-up, so a hub exposed on the internet cannot be claimed by the first visitor. It creates the first admin. There is no public sign-up afterwards: people join by invitation only.

### 6.2 Signing in

- **Password**: at least 12 characters, checked against the breached-password list with the k-anonymity range API only when the admin turns it on (it calls an outside service). Better Auth hashes with scrypt.
- **Sign-in link** by e-mail (Better Auth's magic-link plugin), when SMTP is set.
- **Two-factor (TOTP)**: available to everyone; an admin can require it for admins.
- **Sessions**: `HttpOnly`, `Secure`, `SameSite=Lax` cookie, 7 days rolling, renewed at sign-in; changing a password ends the other sessions.
- **Limits**: 5 failed sign-ins per address and per account in 15 minutes, then a 15-minute lock; every failure is logged without the password.
- **Password reset** by e-mail; without SMTP, an admin generates a reset link to hand over.

### 6.3 Roles and rights

- **Admin**: every right on everything, including the team, each project's statuses and priorities, retention, e-mail delivery and hub settings.
- **Member**: rights in three areas, each `none`, `read`, or `read and write`:

  | Area | Read | Write |
  |---|---|---|
  | Reports | See reports, screenshots, history; CSV export | Triage: status, priority, assignee, notes, bulk actions, delete |
  | Project settings | See the key, addresses, members | Change addresses, replace the key |
  | Notifications | See the project's webhooks | Add, change, test, remove webhooks |

  The member gets either **every project** (one set of rights, also valid for projects created later) or **chosen projects** (one set of rights per project; other projects are invisible). The invitation form asks this as an explicit choice; an empty selection never means "everything".

- **`can(user, projectId, area, level)`** in `access.ts` is the only function that decides. Every route calls it, the list queries filter on the projects it allows, and it has full test coverage.
- Only users with `reports: write` on a project can be assigned its reports. Removing someone from a project, or lowering their reports right below `write`, unassigns them from its reports, each with a history entry by whoever changed the rights.
- **People shown follow access**, and the server enforces the same rules: the assignee choices of a report (its page, its row menu, the bulk bar) are the people who write its project's reports; the assignee filter offers those of the filtered project or, without one, of the projects the caller reads, never anyone of a project they cannot see; a note can mention only people who read the project's reports.
- Notes: whoever writes a project's reports adds notes; the author edits and deletes their own; an admin deletes any.
- A member always manages their own profile, password, two-factor, notification preferences, dashboard preferences (§9) and API keys.

### 6.4 Invitations

An admin enters an e-mail, the role and, for a member, the access. The hub sends a link valid 7 days (or shows it to copy without SMTP). The invited person sets their name and password. Pending invitations can be resent or cancelled. Rights can be changed later from the team page.

Removing a person deletes the account; there is no disabled state. Their sessions, password, access rows and personal API keys go with it, and the invitations they still had open are cancelled first. What they created or did stays and is detached from them (§5.1): an invitation they sent shows no author, and once reports exist (steps 3-4), the history entries they wrote show "Former member" as their author. When that person has assigned reports, the delete dialog offers to reassign them to another user who can be assigned the project's reports, or to leave them unassigned. Their e-mail can be invited again afterwards. An admin cannot delete their own account, and the last admin cannot be demoted, so the hub always keeps one.

### 6.5 API keys

| | Project key `pk_…` | Personal key `sk_…` |
|---|---|---|
| Purpose | The widget sends reports | Scripts and tools use the management API |
| Visibility | Public: it is in the site's pages | Secret, shown once at creation |
| Rights | Send a report to that project, nothing else | **The rights of the person who created it**, read again on every request |
| Protection | Allowed addresses, rate limit, honeypot | Hashed at rest (Better Auth `apiKey` plugin), optional expiry, last-use date |

A personal key never copies rights: if its owner loses a project, the key follows at once; if the owner is deleted, their keys are deleted with the account. At creation it can be made **read-only**, so it can never have more than its owner, and can have less.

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

Under `/api/v1`, JSON, authenticated by the session cookie (dashboard, with a CSRF token and an `Origin` check on writes) or by `Authorization: Bearer sk_…` (scripts). The dashboard uses nothing else, so the API is complete by construction. The OpenAPI document is served at `/api/v1/openapi.json`, with a reference page at `/api/docs`.

| Resource | Routes (rights) |
|---|---|
| Reports | `GET /reports` filter (a status or priority is a key, or `{projectId}:{key}` for one project's), search, sort (`newest`, `oldest`, `priority`, `board`), cursor pagination (reports:read); `GET /reports/{id}`, `/reports/{id}/screenshot.jpg`, `/reports/{id}/activity`; `PATCH /reports/{id}` status, priority, assignee; `PUT /reports/{id}/position` `{ after, status? }` places a card in its board column right after `after` (null: the top), or, with another `status` of its project, moves it to that column at that place: the status changes with the rules of `PATCH` (history entry, status, seen and done dates) and the place is set in the same transaction (`400` for an unknown status or an `after` that is not another card of the target column, after the report's own `404`/`403`; nothing written on a refusal); `POST /reports/{id}/notes` with mentions, `PATCH`/`DELETE /reports/{id}/notes/{noteId}` (author; an admin may delete); `POST /reports/bulk`; `DELETE /reports/{id}` (reports:write); `GET /reports.csv` (reports:read) |
| Projects | `GET /projects` (any right on the project); `POST /projects`, `DELETE /projects/{id}` (admin); `PATCH /projects/{id}`, origins, `POST /projects/{id}/key` to replace it (settings:write); `GET /projects/{id}/assignees` (reports:read), `/projects/{id}/mentionable` (reports:write) |
| Webhooks | `GET/POST/PATCH/DELETE /projects/{id}/webhooks`, `POST …/{wid}/test` (notifications) |
| Team | `GET/POST /invitations`, `GET/PATCH/DELETE /users/{id}` (admin) |
| Me | `GET/PATCH /me`, notification preferences, `GET/PATCH /me/preferences` (the dashboard's options, every option answered with its value or default; a `PATCH` sends only the options it changes), `GET/POST/DELETE /me/keys` |
| Tracker settings | `GET /statuses`, `/priorities`: the lists of every project where the caller reads reports, each entry with its `projectId`; `POST/PATCH/DELETE /projects/{id}/statuses[/{key}]`, `PUT …/statuses/order`, the same for `priorities` (admin) |
| Privacy | `GET /privacy/reporter?email=` export, `DELETE /privacy/reporter` erase (admin); the e-mail goes in a `POST` body, never in a URL (§11) |

Errors: `{ "code": "…", "message": "…" }` with codes of the form `hub_*`, listed in `shared/`. A missing right answers `404` for a resource the caller cannot see and `403` for one they can see but not change, so ids do not leak.

## 8. Projects

A project is one site or app: name, colour, public key, allowed addresses, members. The settings page shows the widget snippet with the endpoint and the settings URL already filled. Its Widget topic also holds the masking setting: a *Mask sensitive data* checkbox (on by default) and the URL parameter names to mask (the suggested `token`, `key`, `secret`, `password`, `session`, `auth`, `code`, `email`; a name matches every parameter that contains it), which can be added, removed or restored; each change is saved at once and reaches the sites within a minute, without redeploying them. Replacing the key keeps the old one working for 24 hours by default, so the site can be updated without losing reports; the confirmation also offers to stop it at once (a leaked key), and `POST /projects/{id}/key` takes `{ "grace": false }` for that. Only one previous key is kept: replacing again ends the grace of the one before. A project can be archived (stops receiving, stays readable) before deletion.

## 9. Dashboard

The [mockup](../design/hub-v1-mockup.html) is the reference for layout, tokens and tone: the brand's capture corners as the one recurring motif, dense rows in the list, cards only on the board, status shown as a track.

| Screen | Content |
|---|---|
| Inbox | Reports to triage (`new`, `seen`) across the projects the user can see, with the unread count in the rail; list and report side by side on a wide screen, the report's side inviting to choose a report while none is open |
| List | Filters (project, status, priority, assignee, date), search (SQLite FTS5 on description and page), sort, 50 per page; a select-all box, and once a report is chosen the bulk actions: status, priority and assignee when a project is filtered, delete always; without a project filter, a project choice next to Delete, with a short hint, sets the project filter (the same one as the filter bar, in the address) and unchecks the chosen reports of other projects, which unlocks status, priority and assignee; a ⋮ menu per row with the same actions for that report (reports:write). List and report side by side as in the inbox |
| Board | The list's reports shown as columns, for exactly one project (without one it asks to pick it): one column per status of that project, 50 cards per column then "show more". Same filters as the list but the status, shared with it in the address, so switching view keeps them; same selection, bulk bar and ⋮ menu. Drag and drop (reports:write), with keyboard moves too, within a column and between columns, the card landing where it is dropped: the pointer shows a line where it will go, in its own column or another; by keyboard, Space picks it up, Left/Right choose the column, Up/Down its place there, Enter drops, Escape cancels, each step said in a live region. A move shows at once and is undone if the hub refuses it. The board takes the whole width while no report is open |
| Report | Description, reporter, annotated screenshot, element, page, browser, viewport, locale, metadata, console and network entries, raw context; status track, priority, assignee; activity in its own scrolling area, newest at the bottom, with tabs All / Activity / Notes and the note composer under it; notes with @mentions, edited and deleted by their author. Beside the list, inbox or board, it closes with ✕ or Escape, and with a click outside it only for people who turned on that preference (Settings → Preferences; off by default); the focus then goes back to the row or card that opened it; a click on another row switches it |
| Projects | Its own rail item: list and creation; one page per project with a second sidebar of topics, each its own route: General (name, colour, archive, delete), Widget (key and snippet), Allowed addresses, Members and their rights, Statuses and priorities (admin: the resolved status and the default priority are each a chip on their row, moved to another row by clicking its chip), webhooks; topics the user has no right to are hidden or read-only |
| Team | People, roles, access, pending invitations (admin, a section of Settings) |
| Settings | In the rail for everyone, opening on the first section the user can see. Preferences (everyone): the person's own dashboard options, stored on the hub (§5.1); retention, e-mail delivery test, hub name (admin) |
| Profile | Name, password, two-factor, sign-in sessions, notification preferences, API keys |
| Sign in, setup, invitation, reset | Public pages |

- **Choices**: open-ended lists (projects, people, the statuses and priorities of every project) are searchable selects; short fixed lists (the sort, one project's statuses and priorities) are plain dropdowns. A report's #number sits next to its title in rows and cards.
- **Languages**: English and French from V1 (one messages module, locale from the profile, then the browser).
- **Preferences**: a plain list of options, each a checkbox with a one-line hint, saved as soon as it changes and shown at once (put back if the hub refuses). V1 starts with one: *Close the report when I click outside it* (off). Keyboard shortcut options and the like join the same list later; options that need more than on/off get their own control in the same list.
- **Tips**: short good-practice notes (triage first, one owner per bug), each can be dismissed; a profile switch hides them all.
- **Accessibility**: keyboard use everywhere, including the board; visible focus; WCAG 2.2 AA contrast in both themes; reduced motion respected.
- **Security headers**: strict CSP without inline scripts (`default-src 'self'; img-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`), `X-Content-Type-Options`, `Referrer-Policy: same-origin`, `Permissions-Policy`. The context is shown as text, never as HTML; page links are clickable only for `http(s)`.

## 10. Notifications and jobs

### 10.1 E-mail

| Event | Who |
|---|---|
| New report | Users who can read the project's reports and turned "new reports" on (default: admins) |
| Assigned | The new assignee, unless they assigned themselves |
| Mentioned | Each person a note mentions ("Ada mentioned you on report #12"), unless they wrote it, only while they still read the project's reports; an edited note notifies only the people it newly mentions. Mentions are stored from step 4; this e-mail comes with step 5 |
| Invitation, sign-in link, password reset, password changed | The person concerned |

Plain and HTML parts, in the recipient's language, with a link to the report. No reporter e-mail in the body, only "a visitor" or the e-mail when the recipient can read the report anyway.

### 10.2 Webhooks

Ported from the plugin, per project, up to 5:

- **Formats**: generic JSON, Slack, Discord, Teams (incoming webhook URLs).
- **Events**: `report.created`, `report.status_changed` (not New → Seen), `report.assigned`, `test`.
- **Generic JSON** carries `X-FixThisPlz-Event` and `X-FixThisPlz-Signature: sha256=<HMAC of the body>` with the webhook's own secret, plus a timestamp in the body so receivers can refuse replays.
- **Payload**: report id, number, project, status, priority, page, link; **no personal data** (no reporter e-mail, no description beyond 140 characters, no screenshot).
- **URL checks**: `https` only (or `http` on `localhost` in development); addresses that resolve to private, loopback or link-local ranges are refused, at save time and again at send time (SSRF).
- 5-second timeout; any non-2xx answer is a failure.

### 10.3 Queue

E-mails and webhooks are jobs in the `jobs` table, run by a worker inside the server process:

- Retries after 1 min, 5 min, 30 min, 2 h, 12 h, then the job is marked failed. The webhook's page shows the last deliveries and their errors.
- A job is claimed in one transaction, so a crash never sends twice from the same claim; receivers get an event id to deduplicate.
- Finished jobs are deleted after 30 days.
- The daily maintenance (retention, session clean-up, backup) is also a job.

## 11. Privacy and security

- **Reporter e-mail**: encrypted with AES-256-GCM (key derived from `FIXTHISPLZ_SECRET`), with a keyed hash for lookups, as in the plugin. Without the secret, a copy of the database does not reveal e-mails.
- **Masking**: per project (§8). Enabled, the values of query parameters whose names contain a listed word become `…` in every URL of the context (credentials and fragments dropped, URLs inside texts included; a readable value that carries its own query, such as a return URL in `next=` or `redirect_uri=`, has its listed values masked too), and e-mail addresses, Bearer tokens, JWTs and long tokens in its texts are masked; the other URL values stay readable for debugging. The widget applies it before sending and the hub again on reception. Disabled, nothing is masked. The WordPress plugin keeps masking every query value until its next version.
- **No IP address** is stored; rate limits keep addresses in memory only.
- **Retention**: done reports and their screenshots are deleted after N months (setting, default off, as in the plugin), by the daily job.
- **Reporter's rights**: an admin finds every report of an e-mail (through the hash), exports them as JSON, or erases them.
- **Logs**: structured JSON lines; never passwords, keys, tokens, reporter e-mails or descriptions.
- **Audit**: sign-ins, failed sign-ins, role and access changes, key creation and removal, deletions and exports are recorded in an `audit` list readable by admins.

## 12. Running it

- **Image**: multi-stage build on `node:24-alpine`, non-root user, `dumb-init`, one volume `/data`, `EXPOSE 3000`, published to `ghcr.io/fixthisplz/hub` with a unique tag per release.
- **Health**: `GET /health/live` (process up) and `GET /health/ready` (database open, migrations applied).
- **Migrations** run at start-up, in a transaction, after a backup of the database file.
- **Backups**: the daily job writes `backups/fixthisplz-<date>.db` with `VACUUM INTO` and keeps 7; the README explains how to copy them off the server and restore.
- **Widget file**: the hub serves the widget's CDN build at `/widget.js`, so a site can load it from its own hub.
- **Reverse proxy**: the README gives a Caddy example (HTTPS out of the box).

## 13. Tests

- **Unit**: `can()` with every role, area, level and scope (full coverage); protocol rules and every error code; status rules; payload formats and signatures; retry schedule; SSRF checks; encryption round trip; config validation.
- **Integration** (Vitest, `app.request()`, a temporary SQLite file): every route signed out, with each right, and with a personal key (normal and read-only); setup code; invitations; lockout; CSRF and `Origin` refusals; CORS per project; key replacement grace period; retention job; jobs surviving a restart.
- **End to end** (Playwright, Chromium and Firefox): start the hub on a temporary folder, set up the admin, create a project, send a report from `examples/basic` with a screenshot, find it in the inbox, triage it on the board, check a member with "chosen projects" sees only theirs, receive the webhook on a local test receiver.
- CI runs them all, as for the widget.

## 14. Work order

Each step is reviewed before the next one. Steps 1 to 3 give a usable hub.

1. **Base**: package, config, Drizzle schema and migrations, Better Auth, setup, sign-in, profile, catalogue.
2. **Projects and access**: projects, origins, keys, `member_access`, `can()`, invitations, team page.
3. **Endpoint and reports**: protocol v1 endpoint, report storage, inbox, list, report page, statuses and priorities.
4. **Tracker**: board, bulk actions, notes and history, assignees, search, CSV export, settings for statuses and priorities; then, after review, per-project statuses and priorities, the resolved status, row menus, board filters and reordering, note mentions, editing and deletion; then, after a second review, the bulk bar's project choice, the report's side kept on the list and the inbox, closing on a click outside as a preference (Settings → Preferences), board drops at a chosen place in another column, and the default priority as a chip.
5. **Jobs and notifications**: queue, e-mail, webhooks and their delivery log.
6. **Privacy and operations**: encryption, retention, reporter export and erasure, audit list, backups, Docker image, health checks.
7. **Finish**: API keys and OpenAPI page, French, tips, the end-to-end suite, README (quick start becomes real; roadmap), Tududi notes.

## 15. Decisions to take

1. **SQLite driver**: `better-sqlite3` (mature, fastest, native module compiled for the image) or `node:sqlite` (built into Node, no native build, still marked experimental in some versions). *Proposed:* `better-sqlite3`, checked again against Node 24's `node:sqlite` status when step 1 starts.
2. **French in the dashboard from V1** (§9). *Proposed:* yes, the first users are French-speaking.
3. **Reports numbered per project** (§5.1). *Proposed:* yes.
4. **Captcha left out of V1** (§7.1), with rate limits and the honeypot only. *Proposed:* yes; added if spam shows up.
5. **Breached-password check off by default** (§6.2), since it calls an outside service. *Proposed:* yes.
