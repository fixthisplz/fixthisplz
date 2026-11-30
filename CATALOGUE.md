# Catalogue

The index of everything reusable in FixThisPlz: functions and helpers, services, UI components, constants and config keys, hooks and routes, CSS variables and design tokens, shared types and schemas, test helpers.

**Before writing code, check the catalogue of the package you work in, then grep.** If what you need exists, reuse it. If you add something reusable, add its entry to that catalogue in the same commit.

## Catalogues

| Part | Catalogue | Status |
|---|---|---|
| WordPress adapter | [`fixthisplz-wordpress/CATALOGUE.md`](https://github.com/fixthisplz/fixthisplz-wordpress/blob/main/CATALOGUE.md) (separate repository, cloned in `adapters/wordpress/`) | Available |
| `@fixthisplz/hub` | [`packages/hub/CATALOGUE.md`](packages/hub/CATALOGUE.md) | Available (V1, not released yet) |
| `@fixthisplz/schema` | [`packages/schema/CATALOGUE.md`](packages/schema/CATALOGUE.md) | Available |
| `@fixthisplz/widget` | [`packages/widget/CATALOGUE.md`](packages/widget/CATALOGUE.md) | Available (in progress) |

## Repository scripts

| Name | Location | What it does | When to use (or not) |
|---|---|---|---|
| `docker-smoke.sh IMAGE` | [`scripts/docker-smoke.sh`](scripts/docker-smoke.sh) | Runs a hub image read-only on a new volume and a free local port and checks it: size under its budget, `/health/ready` 200, setup code logged, `HEALTHCHECK` command, not root, `/widget.js` served, `docker stop` within 30 s with exit code 0; removes its container and volume | CI's `docker` job after the build, and the release workflow's `image-build` job on each platform before pushing; locally after `docker build -f packages/hub/Dockerfile .` |
| `.dockerignore` | [`.dockerignore`](.dockerignore) | Keeps `node_modules`, builds, data, `.git`, `adapters/` and secrets out of the context of [`packages/hub/Dockerfile`](packages/hub/Dockerfile) (the image and `compose.yaml` are in the hub's catalogue) | Edit when a new folder must not reach the image's build |
| `check-catalogue` | [`scripts/check-catalogue.mjs`](scripts/check-catalogue.mjs) | Checks that each package has a `CATALOGUE.md`, linked from this file, listing every name exported from `src/index.ts` | Run with `pnpm check:catalogue`; runs in CI. Follows `export * from` one level only |

## Examples and end-to-end tests

| Name | Location | What it does | When to use (or not) |
|---|---|---|---|
| `reportEndpoint`, `validateContext`, `MIN_DESCRIPTION` | [`examples/basic/endpoint.js`](examples/basic/endpoint.js) | Minimal submission protocol v1 endpoint (Connect middleware, mounted at `/api/reports` by the example's Vite config; summaries at `GET /api/reports/<id>`); Ajv validator of a context against `report.schema.json` | End-to-end tests and demos. Not a production server |
| `/?mode=hub&endpoint=…` | [`examples/basic/main.js`](examples/basic/main.js) | Points the example page at a hub project's endpoint given in its address, and its `settingsUrl` at the project's widget settings beside it (`…/reports` → `…/widget-settings`); without `endpoint` the page throws at start-up. Against the example's own `/api/reports` the settings URL does not answer, so the widget's default masking applies | Demos and end-to-end tests against a running hub (the hub's `journey.spec.ts` serves the page on 4392); see the example's README |
| `startReport(page, target?)`, `reportButton`, `pickerBar`, `reportDialog`, `focusInDialog` | [`examples/basic/e2e/widget.ts`](examples/basic/e2e/widget.ts) | Playwright helpers: open the widget and pick an element or the whole page; the widget's parts; whether the focus is in the dialog | Every end-to-end test that drives the widget |
| `.size-limit.js` | [`packages/widget/.size-limit.js`](packages/widget/.size-limit.js) | Size budgets of the widget's loading layers, computed from the built chunk graph (npm and CDN builds) | Run with `pnpm size` after `pnpm build`; runs in CI |

## Format

Each package has its own `CATALOGUE.md`, one table per category. One row per entry:

| Name | Location | What it does | When to use (or not) |
|---|---|---|---|

List only what is meant to be reused, not every private function. Keep each description to one line. Write names as code spans (`` `limits` ``, `` `FixThisPlz.init()` ``): the catalogue check looks for a code span that starts with each exported name.

## Rules

1. **Catalogue first**: read the relevant catalogue and grep before adding a helper, constant, component or token.
2. **Same commit**: a new reusable element and its catalogue entry land together.
3. **Checked in CI**: `pnpm check:catalogue` compares each package's public exports with its catalogue and fails when an entry is missing.
4. **Duplicates**: when you spot two things doing the same job, open an issue to consolidate them instead of adding a third.
