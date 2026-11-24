# Catalogue: `@fixthisplz/hub`

See the [root catalogue](../../CATALOGUE.md) for the format and the rules.

## Server

| Name | Location | What it does | When to use (or not) |
|---|---|---|---|
| `createApp(deps)` | `src/server/app.ts` | Builds the Hono app with every route, the OpenAPI document at `/api/v1/openapi.json`, the dashboard when `uiFolder` is given, a JSON `hub_not_found` for any other path, and `answerThrown()` for whatever a handler throws | Tests (`app.request()`) and `main.ts`; add routes in `src/server/routes/`, declared with `@hono/zod-openapi` |
| `AppDeps` | `src/server/app.ts` | What `createApp()` receives: `db`, `migrationsFolder`, `config`, `log`, `setupCode`, `uiFolder` (the dashboard build, or none) | Add a dependency here (built once in `main.ts`) rather than importing a singleton in a route |
| `RouteDeps` | `src/server/app.ts` | `AppDeps` plus what `createApp()` builds once: `auth`, `lockout`, `csrfKey` | The argument of every `…Routes(app, deps)` registrar |
| `deriveKey(secret, purpose)` | `src/server/crypto.ts` | A 32-byte key for one purpose (`"sessions"`, `"csrf"`…) derived from `FIXTHISPLZ_SECRET` with HKDF-SHA256 | Every key the hub needs (e-mail encryption next); a new purpose string per use, never the secret itself |
| `sameSecret(expected, given)` | `src/server/crypto.ts` | Compares two secrets in constant time, whatever their lengths | Setup codes, CSRF tokens, any secret a client sends; never `===` |
| `Log`, `LogEntry`, `logToStdout` | `src/server/log.ts` | The structured log: `{ level, message, …fields }` written as one JSON line with its time | Pass `deps.log`; never log passwords, keys, tokens, client addresses, reporter e-mails or descriptions (spec §11) |
| `packageFolders(mainUrl)` | `src/server/folders.ts` | The `migrations/` and `dist/ui` folders as file paths, decoded with `fileURLToPath`, from the URL of `main.ts` or `dist/server/main.js` | `main.ts`; never `new URL(…).pathname`, which keeps `%20` |
| `loadConfig(env)` | `src/server/config.ts` | Validates the environment variables of spec §4 with Zod and applies their defaults | Once at start-up; pass the `Config` it returns, never read `process.env` elsewhere |
| `Config` | `src/server/config.ts` | The validated settings: `secret` (decoded bytes), `url`, `dataDir`, `port`, `smtpUrl`, `smtpFrom`, `trustProxy` | Type the settings a module needs |
| `ConfigError` | `src/server/config.ts` | Error listing every invalid variable, one per line, without any value | Catch it in `main.ts` to print and exit; its message is safe to log |

## Accounts

| Name | Location | What it does | When to use (or not) |
|---|---|---|---|
| `createAuth(db, config, log)`, `HubAuth` | `src/server/auth/auth.ts` | The Better Auth instance: e-mail and password (scrypt), sign-up closed, 7-day sessions renewed daily, `fixthisplz` cookies (HttpOnly, SameSite=Lax, Secure on https), no IP tracking, its own limiter off | Built once by `createApp()`; call `auth.api.*` from a route. Its HTTP handler is not mounted: wrap each Better Auth endpoint in a route so the lockout and the write guard apply |
| `needsSetup(db)` | `src/server/auth/setup.ts` | Whether no user exists yet | The first-run checks; the dashboard asks `GET /api/v1/setup` |
| `startSetup(db, log)`, `createSetupCode()` | `src/server/auth/setup.ts` | At start-up, draws a 120-bit setup code and logs it once when no user exists | `main.ts` only; pass the code to `createApp()` |
| `createFirstAdmin(db, auth, admin)`, `FirstAdmin` | `src/server/auth/setup.ts` | Creates the first admin (`FirstAdmin`: validated name, e-mail, password) and their password account in one transaction that checks no user exists; false when one does | `POST /api/v1/setup`; invitations will create members |
| `SignInLockout`, `SignInAttempt` | `src/server/auth/lockout.ts` | In memory, per `SignInAttempt` (`address`, `email`): 5 failed sign-ins per address and per account within 15 minutes lock for 15 minutes; success clears the account only. `begin()` before checking the password (false when locked; attempts in flight count as failures, so a burst cannot try more than 5), then end it with `recordFailure()`, `recordSuccess()` or `release()` (unexpected error) | Every route that checks a password for signing in (sign-in now, sign-in link and two-factor next) |

## HTTP

| Name | Location | What it does | When to use (or not) |
|---|---|---|---|
| `HubEnv`, `SignedIn` | `src/server/http/env.ts` | The Hono environment: Node bindings and `c.var.signedIn` (Better Auth's session and user, or null) | Type `OpenAPIHono<HubEnv>` in route registrars |
| `readSession(auth)` | `src/server/http/session.ts` | Middleware on `/api/v1/*`: reads the session cookie into `c.var.signedIn` and forwards the renewed cookie of a rolling session | Mounted once in `createApp()` |
| `requireSignedIn` | `src/server/http/session.ts` | Route middleware answering `401 hub_unauthenticated` without a session; makes `c.var.signedIn` non-null | `middleware: [requireSignedIn] as const` in `createRoute()` |
| `guardBrowserWrites(hubUrl, csrfKey)` | `src/server/http/browser-writes.ts` | Middleware on `/api/v1/*`: writes need `Origin` equal to `FIXTHISPLZ_URL` (`hub_origin_refused`) and, with a session, its CSRF token (`hub_csrf_invalid`) | Mounted once; register a route before it only when other sites may post to it (the public report endpoint) |
| `csrfTokenFor(csrfKey, sessionToken)`, `CSRF_HEADER` | `src/server/http/browser-writes.ts` | The session's CSRF token (HMAC of its token); `x-csrf-token` | Answer it in `Me` (`describeMe()`); same header as the dashboard's `CSRF_HEADER` |
| `dashboardRoutes(app, uiFolder)` | `src/server/http/dashboard.ts` | Serves the dashboard build after every route: its files (`assets/` cached for good, the rest `no-cache`) and `index.html` for any other path (SPA fallback); leaves `/api` and `/api/…` alone and answers 404 for a missing `assets/` file | Called by `createApp()` last; register every route before it |
| `securityHeaders` | `src/server/http/security-headers.ts` | Adds the CSP without inline scripts, `nosniff`, `Referrer-Policy: same-origin` and `Permissions-Policy` of spec §9 to every answer | Mounted first in `createApp()`; the dashboard must load no inline script and no outside font or style |
| `clientAddress(sources)`, `AddressSources` | `src/server/http/client-address.ts` | The client's address: the socket's, or behind a proxy (`FIXTHISPLZ_TRUST_PROXY`) the last `X-Forwarded-For` entry | Rate limits and the lockout; never store or log it |
| `fail(c, error, message)`, `errorResponse(description)` | `src/server/http/errors.ts` | Answers `{ code, message }` with the status of one of `hubErrors`; the OpenAPI response of an error | Every refusal of a route, and its `responses` entry |
| `answerThrown(log)` | `src/server/http/errors.ts` | Hono error handler: an unreadable body answers `hub_invalid_request` (400) or `hub_unsupported_media_type` (415); anything else `hub_internal_error` (500), logged as one entry with the innermost cause (never Drizzle's message, which lists query parameters) and never the request's body | Registered once with `app.onError()` in `createApp()`; routes rethrow what they do not expect |
| `describeMe(deps, userId, sessionToken)` | `src/server/routes/me.ts` | The `Me` answer: the user's id, name, e-mail, role and the session's CSRF token | Every route that signs someone in or renews their session |
| `passwordSchema`, `nameSchema` | `src/server/routes/me.ts` | Zod schemas of a password (12 to 128 characters) and a display name (trimmed, 1 to 100) | Setup, profile, and the invitation form next |

## Shared (server and dashboard)

| Name | Location | What it does | When to use (or not) |
|---|---|---|---|
| `hubErrors`, `HubErrorCode`, `hubErrorBody` | `src/shared/errors.ts` | The management API's `hub_*` codes with their statuses; the `{ code, message }` body schema | Add a code here before using it; the dashboard maps codes to `messages` |
| `meSchema`, `Me`, `roleSchema` | `src/shared/account.ts` | The signed-in user (`id`, `name`, `email`, `role`) and `csrfToken`, as setup, sign-in, password change and `GET /me` answer | Type the dashboard's session state |
| `MIN_PASSWORD_LENGTH`, `MAX_PASSWORD_LENGTH` | `src/shared/passwords.ts` | 12 and 128, the password bounds; without Zod, so the dashboard bundles them alone | Any password schema (prefer `passwordSchema`) and the dashboard's password fields |
| `sessionInfoSchema`, `SessionInfo` | `src/shared/account.ts` | One sign-in session in the profile: `id`, `createdAt`, `lastActiveAt`, `userAgent`, `current`; never its token | The profile's sessions list |

## Database

| Name | Location | What it does | When to use (or not) |
|---|---|---|---|
| `openDatabase(dataDir, migrationsFolder)` | `src/server/db/database.ts` | Opens `<dataDir>/fixthisplz.db` in WAL mode with foreign keys on, copies an existing file to `backups/before-migration-<time>.db` when migrations are pending, then applies them in one transaction | Once at start-up (`main.ts`); tests use `testDatabase()` |
| `HubDatabase` | `src/server/db/database.ts` | The Drizzle database typed with every table; `db.$client` is the `better-sqlite3` connection | Type the database a module queries |
| `isDatabaseReady(db, migrationsFolder)` | `src/server/db/database.ts` | Whether the connection is open with no pending migration | The readiness check; not for request handling |
| `DATABASE_FILE` | `src/server/db/database.ts` | `fixthisplz.db`, the file name in the data folder | Building the database path; never hard-code it |
| `user`, `session`, `account`, `verification` | `src/server/db/schema/auth.ts` | Better Auth's tables, generated by its CLI, plus the hub's `role` (`admin` or `member`, checked) and `disabledAt` | Pass to Better Auth's drizzle adapter; regenerate as the file's header says when a plugin adds tables |
| `settings` | `src/server/db/schema/settings.ts` | Hub-wide settings, one JSON `value` per `key` | Settings set in the dashboard (retention, hub name); not for per-project data |
| `db:generate` | `package.json` | Drizzle Kit writes the migration for a schema change into `migrations/` (see `drizzle.config.ts`) | After every schema change; commit the schema and the migration together, never edit an applied one |

## Routes

| Name | Location | What it does | When to use (or not) |
|---|---|---|---|
| `GET /health/live` | `src/server/routes/health.ts` | Answers `{"status":"ok"}` while the process is up | Container liveness checks; readiness is `/health/ready` (spec §12) |
| `GET /health/ready` | `src/server/routes/health.ts` | `200 {"status":"ok"}` when the database is open and migrated, `503 {"status":"unavailable"}` otherwise | Container readiness checks and the Docker `HEALTHCHECK` |
| `GET /api/v1/setup`, `POST /api/v1/setup` | `src/server/routes/setup.ts` | Whether the first admin is still needed; creates them with the logged setup code (`hub_setup_code_invalid`), then `hub_setup_closed` for good | The dashboard's setup page (spec §6.1) |
| `POST /api/v1/sign-in`, `POST /api/v1/sign-out` | `src/server/routes/sign-in.ts` | Signs in with e-mail and password under the lockout (`hub_sign_in_failed`, `hub_sign_in_locked`), answering `Me`; ends this session | The sign-in page and the sign-out button |
| `GET /api/v1/me`, `PATCH /api/v1/me` | `src/server/routes/me.ts` | The signed-in user with their CSRF token; changes one's name | Load the session at start; the profile page |
| `POST /api/v1/me/password` | `src/server/routes/me.ts` | Changes the password (`hub_password_invalid` for a wrong current one), ends every other session, answers the new `Me` | The profile page; store the new `csrfToken` |
| `GET /api/v1/me/sessions`, `DELETE /api/v1/me/sessions/{id}` | `src/server/routes/me.ts` | Lists one's unexpired sessions (current marked); ends one of them (`hub_not_found` otherwise) | The profile's sessions list |

## Dashboard

| Name | Location | What it does | When to use (or not) |
|---|---|---|---|
| `router` | `src/ui/router.tsx` | Every dashboard route behind `Gate`: the public `/setup` and `/sign-in`, then inside `Shell` `/` (to `/inbox`), `/inbox`, `/board`, `/settings`, `/profile`, and a not-found page | Add a screen as a child route here, its component in `src/ui/pages/` |
| `Gate` | `src/ui/Gate.tsx` | The routing guard: loads the session, shows loading or a retry on failure, then redirects as `guardTarget()` decides or renders the route | Root of `router`; never check the session in a page |
| `Shell` | `src/ui/Shell.tsx` | The mockup's app shell: skip link, dark rail (brand icon, navigation with `aria-current`, the user's link to `/profile`, theme switch, sign-out) and `<main id="main">` with the route outlet; below 860px the rail is a top bar (brand and the user's controls, navigation below) | Layout of every signed-in page; public pages use `PublicScreen` |
| `PublicScreen` | `src/ui/PublicScreen.tsx` | The mockup's login layout for public pages: capture-corner art, then a `<main>` with the `h1` and the form; sets the document title | Setup, sign-in, and the invitation and reset pages next |
| `FormAlert` | `src/ui/FormAlert.tsx` | An always-present `role="alert"` region showing `errorMessage()` of a failed request | Above every form's fields; pass the mutation's `error` |
| `Screen` | `src/ui/Screen.tsx` | One screen of the main area: sets the document title, renders the top bar with the `h1`, then the scrolling content | Wrap every page in it, so titles and headings stay consistent |
| `ThemeSwitch` | `src/ui/ThemeSwitch.tsx` | Rail button that switches to the other theme and names it, as in the mockup | Only in the rail; use `useTheme()` for anything else |
| `useTheme()` | `src/ui/theme.ts` | `{ theme, toggle }`: the theme shown (choice, else the system, followed live) and a switch that applies and remembers the other one | Any component that needs the current theme |
| `applyTheme(theme)`, `storedTheme()` | `src/ui/theme.ts` | Set or remove `data-theme` on `<html>`; read the remembered choice (`null` when none or storage is blocked) | `main.tsx` applies the stored theme before the first render; no inline script (CSP) |
| `parseTheme(value)`, `effectiveTheme(chosen, isSystemDark)`, `Theme` | `src/ui/theme.ts` | `Theme` is `light` or `dark`; pure rules: a stored value as `light`, `dark` or no choice; the theme shown | Tested without a DOM; prefer `useTheme()` in components |
| `THEME_STORAGE_KEY` | `src/ui/theme.ts` | `fixthisplz-theme`, the `localStorage` key of the chosen theme | Never hard-code the key |
| `createApiClient(fetch?, base?)`, `ApiClient` | `src/ui/api.ts` | Typed JSON client for `/api/v1`: `get`, `post`, `patch`, `delete`; same-origin credentials; `setCsrfToken(token)` makes every write carry the session's CSRF token; 204 gives `undefined` | Tests pass a mock `fetch`; the dashboard uses `api` and calls `api.setCsrfToken()` with the `csrfToken` of the sign-in and setup answers |
| `api` | `src/ui/api.ts` | The dashboard's client instance | Every query and mutation; never call `fetch` directly |
| `ApiError` | `src/ui/api.ts` | A refused request: `status`, `code` (`hub_*`) and `message` from the hub's `{ code, message }` body | Branch on `status`, then `code`; show messages from `messages`, not raw server text, once the codes are listed in `src/shared/` |
| `API_BASE`, `CSRF_HEADER`, `UNEXPECTED_RESPONSE` | `src/ui/api.ts` | `/api/v1`; `X-CSRF-Token`, the header that carries the session's CSRF token on writes; `hub_unexpected_response`, the code of an error without a JSON body | The server's CSRF check must use the same header name |
| `queryClient`, `createQueryClient()`, `shouldRetry(count, error)` | `src/ui/query-client.ts` | The TanStack Query cache; a factory whose 401 handler calls `forgetSignedInUser()`; the retry rule: never on a 4xx `ApiError`, twice on network and server errors | `queryClient` is provided once in `main.tsx`; tests use `createQueryClient()` |
| `queryKeys` | `src/ui/query-client.ts` | The shared cache keys: `me` (`Me` or `null`), `setup`, `sessions` | Never spell these keys out in a component |
| `forgetSignedInUser(client)` | `src/ui/query-client.ts` | Sets `me` to `null` and drops every other answer but the guard's | Sign-out and any 401; never `queryClient.clear()`, which detaches the guard |
| `guardTarget(pathname, state)`, `GuardState` | `src/ui/session.ts` | Pure rule: where a visitor must go (`/setup`, `/sign-in`, `/`) or `null` to stay | Used by `Gate`; change the guard here, with its tests |
| `fetchMe(client)` | `src/ui/session.ts` | `GET /me` as `Me` or `null` when signed out; makes the client's writes carry the CSRF token | The `me` query; tests pass a client with a mock `fetch` |
| `useSessionQueries()`, `useMe()` | `src/ui/session.ts` | The guard's `setup` and `me` queries; the signed-in user in pages behind the guard | `useMe()` in any signed-in component; only `Gate` uses `useSessionQueries()` |
| `useSessionActions()` | `src/ui/session.ts` | `signedInAs(me)` after setup, sign-in, a name or password change (stores `Me` and its CSRF token); `signedOut()` after sign-out | Every answer that is a `Me`, and the sign-out button |
| `messages`, `Messages` | `src/ui/messages.ts` | Every dashboard text, English for now, with its `locale` and a text per `hub_*` code in `errors`; `Messages` is the shape a French object will follow | Every visible or announced text, including `aria-label`; never inline a string in a component |
| `errorMessage(error)` | `src/ui/messages.ts` | The dashboard's text for a failed request, by its `hub_*` code; `errors.unexpected` for unknown codes and network failures | Every error shown to the user; never the server's `message` |
| `describeDevice(userAgent)`, `formatDateTime(iso)` | `src/ui/format.ts` | "Firefox on Linux" from a user agent; a date and time in the dashboard's locale | Sessions, and every date the dashboard shows |
| CSS tokens (`--purple`, `--red`, `--orange`, `--green`, `--ink`, `--muted`, `--lav`, `--paper`, `--surface`, `--line`, `--rail`, `--rail-ink`, `--focus`, `--on-purple`, `--shot-bg`, `--display`, `--text`, `--mono`, `--r-s`, `--r-m`) | `src/ui/styles.css` | The mockup's colours (light, dark by `prefers-color-scheme` unless `data-theme="light"`, dark by `data-theme="dark"`), fonts (self-hosted `Bricolage Grotesque Variable` and `Inter Variable`, declared at the top of the file) and radii | Every colour, font and radius; when a dark value changes, change both dark blocks |
| `.muted`, `.sr`, `.btn` (`.primary`, `.danger`) | `src/ui/styles.css` | Muted text; screen-reader-only text; the mockup's buttons | Before adding a new utility class |
| `.stack`, `.actions`, `.hint`, `.mono`, `.alert`, `.warning`, `.done`, `.tag`, `.table-wrap`, `.avatar`, `.rail-btn` | `src/ui/styles.css` | Form column; button row; field help; monospace field; error, warning and success lines; small pill; scrolling table; initials avatar; small rail button | Forms and tables of every screen; `label` wraps its `input` as in the mockup |
| `vite` dev server | `vite.config.ts` | Serves the dashboard with hot reload and proxies `/api` to a hub on `http://localhost:3000` | Run `pnpm exec vite` in `packages/hub` next to a running hub |

## Build and scripts

| Name | Location | What it does | When to use (or not) |
|---|---|---|---|
| `build` | `package.json` | `tsup` builds the server into `dist/server`, `vite build` the dashboard into `dist/ui` | Run with `pnpm --filter @fixthisplz/hub build`; `node dist/server/main.js` then serves the API and the dashboard from one process |
| `start` | `package.json` | `node dist/server/main.js`: the built hub, configured by the environment (see `README.md`) | After `build`; in development next to `pnpm exec vite` |
| `test`, `typecheck` | `package.json` | Vitest on the hub's tests; `tsc` without emitting | The root `pnpm test` and `pnpm typecheck` run them with every package |

## Test helpers

| Name | Location | What it does | When to use (or not) |
|---|---|---|---|
| `testDatabase()` | `test/helpers.ts` | A migrated database in a temporary data folder, closed and removed after the test; returns `{ db, dataDir }` | Every test that needs the database or `createApp()` |
| `tempDataDir()` | `test/helpers.ts` | A new empty data folder, removed after the test | Tests that open the database themselves (backups, start-up) |
| `migrationsFolder` | `test/helpers.ts` | Path of the committed migrations, as `main.ts` resolves it | Passing to `openDatabase()` and `createApp()` in tests |
| `testApp({ uiFolder? })` | `test/helpers.ts` | A hub on a temporary database at `HUB_URL` with setup code `SETUP_CODE`, serving a dashboard build when `uiFolder` is given; returns `{ app, db, config, logs }` | Every route test |
| `call(app, method, path, options)`, `CallOptions` | `test/helpers.ts` | A request as the dashboard sends it: JSON body, the hub's `Origin`, the session's cookie and CSRF token, a socket address; each can be changed or left out | Every route test, including the Origin and CSRF refusals |
| `signedIn(app)`, `signInAgain(app)`, `sessionOf(response)`, `cookieOf(response)`, `TestSession` | `test/helpers.ts` | Sets up `ADMIN` and returns their `TestSession`; signs them in from another browser; reads a session or the cookies from an answer | Tests that need a signed-in user or several sessions |
| `HUB_URL`, `SETUP_CODE`, `ADMIN` | `test/helpers.ts` | The test hub's public URL, its setup code, and the first admin's name, e-mail and password | Never repeat these values in a test |
