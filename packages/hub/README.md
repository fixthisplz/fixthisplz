# @fixthisplz/hub

The [FixThisPlz](https://github.com/fixthisplz/fixthisplz) hub: the self-hosted server that will receive the widget's reports, and the dashboard to triage and fix them. One Node process serves the HTTP API and the dashboard, with its data in one SQLite file.

> **In progress (V1), not published.** What exists today is the base: configuration, database and migrations, the first-run setup, signing in and out, the profile (name, password, sessions), the health checks, the OpenAPI document and the dashboard's shell. Reports, projects, the board and notifications come next; the design is in [`docs/specs/2026-11-24-v1-hub-design.md`](../../docs/specs/2026-11-24-v1-hub-design.md).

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
│   │   ├── auth/            # Better Auth instance, first-run setup, sign-in lockout
│   │   ├── db/              # database opening and migrations, Drizzle schema
│   │   ├── http/            # Hono middleware: session, CSRF and Origin guard, security headers, errors, dashboard
│   │   └── routes/          # thin Hono handlers, one file per resource, declared with @hono/zod-openapi
│   ├── shared/              # Zod schemas, error codes and constants used by the server and the dashboard
│   └── ui/                  # the React dashboard, built by Vite into dist/ui
├── migrations/              # Drizzle Kit migrations, applied at start-up
├── test/                    # Vitest tests; test/ui for the dashboard's pure logic
└── CATALOGUE.md             # every reusable element
```

**Business rules do not import Hono.** Route handlers only translate HTTP into calls to plain functions (`auth/`, `db/`, and later the access, ingestion, tracker and notification modules), so the rules are testable alone and the framework stays replaceable. Every HTTP route is declared with `@hono/zod-openapi`, so it is validated and appears in the OpenAPI document.

Before adding a helper, component or token, read the [catalogue](CATALOGUE.md); add what you make reusable to it in the same commit.

## License

[MIT](../../LICENSE)
