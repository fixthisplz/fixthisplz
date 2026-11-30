# Contributing to FixThisPlz

Thanks for your interest! FixThisPlz is young: V1 (`@fixthisplz/schema`, `@fixthisplz/widget` and the self-hosted
`@fixthisplz/hub`) is built, and the rest of the [vision](README.md) is still open. That makes this a good moment to
shape it.

By taking part, you agree to follow our [Code of Conduct](CODE_OF_CONDUCT.md).

## Discuss the vision

Opinions are among the most useful contributions today:

- **Does the problem resonate with you?** Tell us how you collect bug reports from clients or users today.
- **Is something missing, or out of scope?** Challenge the [non-goals](README.md#non-goals) and the [roadmap](README.md#roadmap).
- **Which integration or framework would you need first?**

Start a thread in [Discussions](https://github.com/fixthisplz/fixthisplz/discussions). Disagreement is welcome.

## Development

The repository is a [pnpm](https://pnpm.io) monorepo: packages live in `packages/`, examples in `examples/`.

**Prerequisites:** Node.js 22 or later for the widget and the schema (`.nvmrc` pins 22), Node.js 24 for the hub, and pnpm through [Corepack](https://nodejs.org/api/corepack.html), which picks the version set in `package.json`:

```sh
corepack enable
pnpm install
```

| Command | What it does |
|---|---|
| `pnpm lint` | Lints and checks formatting with [Biome](https://biomejs.dev) |
| `pnpm format` | Formats and applies safe fixes |
| `pnpm typecheck` | Type-checks every package |
| `pnpm test` | Runs every test with [Vitest](https://vitest.dev) |
| `pnpm build` | Builds every package |
| `pnpm size` | Checks the widget's built chunks against their size budgets (after `pnpm build`) |
| `pnpm e2e` | Builds, then runs the end-to-end tests in Chromium and Firefox |
| `pnpm check:catalogue` | Checks that every public export is listed in its package's catalogue |

CI runs them on Node 22 and 24 (the hub's tests on 24 only), and the end-to-end tests in two jobs of their own, the journeys and the layout and accessibility checks (their Playwright reports are kept when they fail). The hub's own commands and end-to-end tests are in [`packages/hub/README.md`](packages/hub/README.md#development).

**Try the widget.** [`examples/basic`](examples/basic) is a plain page that uses it, under a deliberately hostile stylesheet. After `pnpm build`, run `pnpm --filter examples-basic dev` and open the URL it prints.

**End-to-end tests.** They run with [Playwright](https://playwright.dev) on that page; see [`examples/basic/README.md`](examples/basic/README.md). Install the browsers once with `pnpm --filter examples-basic exec playwright install chromium firefox` (on Linux, add `--with-deps` for their system libraries), then run `pnpm e2e` (on Linux without a display, `xvfb-run -a pnpm e2e`: Firefox needs a display server for the screen capture test). A visible change to the widget comes with an end-to-end test when a unit test cannot show it.

**Size budgets.** The widget's entry chunk must stay under 10 kB gzipped; each other chunk has a budget in [`packages/widget/.size-limit.js`](packages/widget/.size-limit.js). Raising one is a decision: say why in the pull request.

**Changesets.** If your pull request changes a published package, run `pnpm changeset`, pick the packages and the bump (patch, minor, major), and describe the change for the changelog. Commit the generated file in `.changeset/` with your pull request. How the maintainers turn changesets into npm releases is in [RELEASING.md](RELEASING.md).

**Catalogue first.** Before adding a helper, constant, component or token, read [`CATALOGUE.md`](CATALOGUE.md) and the catalogue of the package you work in, then grep. Reuse what exists; when you add something reusable, add its catalogue entry in the same pull request. `pnpm check:catalogue` fails when a public export is missing.

## Add a language

The widget and the hub speak English and French. A new language touches a few files, each checked by a test:

- **The hub's dashboard**: copy `packages/hub/src/ui/messages.fr.ts` to `messages.<code>.ts` and translate every text. It is an object of the same `Messages` type as the English one in `messages.ts`, so the type checker asks for every key; pick it in the `messages` line at the end of `messages.ts`. Counts go through `plural()` (`Intl.PluralRules`), never a `count === 1 ?` test. `test/ui/messages.test.ts` fails on a missing or empty text, and on a text left equal to the English one outside its short allowlist.
- **The hub's e-mails and chat messages**: a second object of `EmailMessages` in `packages/hub/src/server/notify/email-messages.ts`, added to `byLanguage`; the public endpoint's messages are in `src/server/ingest/messages.ts`.
- **The list of languages**: `LANGUAGES` and `LANGUAGE_NAMES` (the language's name in itself) in `packages/hub/src/shared/languages.ts`, and a migration that widens the `user_preferences.language` check (`pnpm --filter @fixthisplz/hub db:generate`, then a `test/migration-00NN.test.ts`).
- **The widget**: a catalog in `packages/widget/src/lib/i18n.ts` (the button) and `messages.ts` (the dialog), added to `catalogs`.
- **A glossary**: write `docs/glossary-<code>.md` like [`docs/glossary-fr.md`](docs/glossary-fr.md), with the words every screen uses and the typography, and have it reviewed before translating, so the same thing is always said the same way.
- **Typography**: follow the language's own rules (for French: a narrow no-break space before `: ; ? !` and inside « », the apostrophe `’`); the French test checks the spaces, so add the same check for a language that has such rules.

Check every screen in the new language at 390, 768 and 1280 px: add it to the `LANGUAGES` list of `packages/hub/e2e/responsive.spec.ts`, which visits every page in each language and fails on a page that scrolls sideways.

## Soon: more to build

Once V3 starts (see the roadmap), this guide will cover writing an integration or an adapter, the easiest way to make a
first contribution. Issues labelled `good first issue` will be the place to start.

## Ground rules

- **Small and focused beats big and broad.** One pull request = one change.
- **Tests come with the code.** A bug fix includes a test that fails without it.
- **Keep it simple.** If a feature needs a page of configuration, it probably belongs in the non-goals.
- **English** for code, issues and docs, so everyone can join. Translations of the UI are very welcome.

## Security

Please do **not** open a public issue for a security problem. See [SECURITY.md](SECURITY.md).
