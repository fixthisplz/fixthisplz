# @fixthisplz/hub

The [FixThisPlz](https://github.com/fixthisplz/fixthisplz) hub: the self-hosted server that will receive the widget's reports, and the dashboard to triage and fix them. One Node process serves the HTTP API and the dashboard, with its data in one SQLite file.

> **In progress (V1), not published.** What exists today is the base: configuration, database and migrations, the first-run setup, signing in and out, the profile (name, password, sessions), the projects API (projects, allowed origins, public keys, per-project rights), the team API (invitations shown as a link to copy until e-mail arrives, roles and access, removing people), the health checks, the OpenAPI document, and the dashboard's shell, profile with a sidebar of topics (account, password, sessions), projects screen with one page per project and a sidebar of topics (general: name, colour, archive, deletion; widget: key and snippet; allowed addresses; members and their rights), team page (people, roles and access, pending invitations) and invitation page. Reports, the board and notifications come next; the design is in [`docs/specs/2026-11-24-v1-hub-design.md`](../../docs/specs/2026-11-24-v1-hub-design.md).

## Configuration

The hub reads its settings from environment variables once at start-up and refuses to start, listing every problem, when one is invalid.

| Variable | Default | Meaning |
|---|---|---|
| `FIXTHISPLZ_SECRET` | none, required | At least 32 random bytes in base64 (`openssl rand -base64 32`). The session and CSRF keys are derived from it |
| `FIXTHISPLZ_URL` | none, required | Public base URL of the hub, as the browser sees it (`https://bugs.example.com`). Writes from a browser must come from this origin |
| `FIXTHISPLZ_DATA_DIR` | `/data` | Folder of `fixthisplz.db` and its `backups/` |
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

A **project** is one site or app: a name, a colour from a small palette, a public key, and the addresses allowed to send reports. It can be archived (and unarchived) before it is deleted; deleting it deletes everything it holds.

**Rights** (spec §6.3):

- An **admin** has every right, on every project and on the team.
- A **member** has rights in three areas, each `none`, `read` or `write` (read and write): `reports`, `settings` (the project, its key, its addresses and its members) and `notifications`. They get either **every project**, with one set of rights that also covers projects created later, or **chosen projects**, with one set of rights each; the other projects are invisible to them. It is one or the other, never both, and an empty choice never means every project.
- `can(actor, projectId, area, level)` in `src/server/access.ts` is the only place a right is decided. Routes call it, and list queries filter on the projects it allows (`visibleProjects()`).
- A missing right answers `404 hub_not_found` for a project the caller cannot see at all, and `403 hub_forbidden` for one they see but may not change, so ids do not leak.
- Creating and deleting projects is for admins; renaming, recolouring, archiving, the addresses and replacing the key need `settings: write`; reading a project needs any right on it, and its key needs `settings: read`.

**Public keys** have the form `pk_…` and are public: they sit in the site's pages, in the widget's `endpoint` URL that the project's Widget page shows with the snippet. Replacing a key keeps the old one working for **24 hours** by default, so the site can be updated without losing reports, or stops it at once when it leaked; an archived project's keys open nothing. Allowed addresses are origins, stored as `scheme://host[:port]`: http or https only, without path, query, fragment or wildcard, each once. The public report endpoint that uses them comes in the next step.

**Invitations**: an admin invites an e-mail with a role and, for a member, the access. Until the hub sends e-mails (step 5), the invitation answers its link once, for the admin to copy and pass on. A link is valid 7 days; only a hash of its token is stored. A pending invitation can be resent, which makes a new link and invalidates the old one, or cancelled. The invited person opens the link, sets their name and password, and is signed in.

**Removing someone** deletes their account: their sessions, password and access go at once, and the invitations they still had open are cancelled. What refers to them stays, without them: an invitation they sent shows no author. Their e-mail can be invited again. An admin cannot delete their own account, and the last admin cannot be demoted, so the hub always keeps one. Roles and access can be changed later from the team page. In the invitation and access forms, chosen projects are picked from a searchable list (type part of a name, arrows, Enter), shown as pills that remove them, each with its rights in a section that folds away; the team page asks before deleting an account and says what the deletion does. An invitation whose author was deleted shows "—" as its author.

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

**Business rules do not import Hono.** Route handlers only translate HTTP into calls to plain functions (`access.ts`, `projects.ts`, `team.ts`, `auth/`, `db/`, and later the ingestion, tracker and notification modules), so the rules are testable alone and the framework stays replaceable. Every HTTP route is declared with `@hono/zod-openapi`, so it is validated and appears in the OpenAPI document.

Before adding a helper, component or token, read the [catalogue](CATALOGUE.md); add what you make reusable to it in the same commit.

## License

[MIT](../../LICENSE)
