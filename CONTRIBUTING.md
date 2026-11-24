# Contributing to FixThisPlz

Thanks for your interest! FixThisPlz is at an early stage: the first packages, `@fixthisplz/schema` and
`@fixthisplz/widget`, are taking shape, and the rest of the [vision](README.md) is still open. That makes this the best
moment to shape it.

By taking part, you agree to follow our [Code of Conduct](CODE_OF_CONDUCT.md).

## Discuss the vision

Opinions are among the most useful contributions today:

- **Does the problem resonate with you?** Tell us how you collect bug reports from clients or users today.
- **Is something missing, or out of scope?** Challenge the [non-goals](README.md#non-goals) and the [roadmap](README.md#roadmap).
- **Which integration or framework would you need first?**

Start a thread in [Discussions](https://github.com/fixthisplz/fixthisplz/discussions). Disagreement is welcome.

## Development

The repository is a [pnpm](https://pnpm.io) monorepo: packages live in `packages/`, examples in `examples/`.

**Prerequisites:** Node.js 22 or later (`.nvmrc` pins 22), and pnpm through [Corepack](https://nodejs.org/api/corepack.html), which picks the version set in `package.json`:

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

CI runs them on Node 22 and 24, and the end-to-end tests in a job of their own (its Playwright report is kept when they fail).

**Try the widget.** [`examples/basic`](examples/basic) is a plain page that uses it, under a deliberately hostile stylesheet. After `pnpm build`, run `pnpm --filter examples-basic dev` and open the URL it prints.

**End-to-end tests.** They run with [Playwright](https://playwright.dev) on that page; see [`examples/basic/README.md`](examples/basic/README.md). Install the browsers once with `pnpm --filter examples-basic exec playwright install chromium firefox` (on Linux, add `--with-deps` for their system libraries), then run `pnpm e2e` (on Linux without a display, `xvfb-run -a pnpm e2e`: Firefox needs a display server for the screen capture test). A visible change to the widget comes with an end-to-end test when a unit test cannot show it.

**Size budgets.** The widget's entry chunk must stay under 10 kB gzipped; each other chunk has a budget in [`packages/widget/.size-limit.js`](packages/widget/.size-limit.js). Raising one is a decision: say why in the pull request.

**Changesets.** If your pull request changes a published package, run `pnpm changeset`, pick the packages and the bump (patch, minor, major), and describe the change for the changelog. Commit the generated file in `.changeset/` with your pull request. How the maintainers turn changesets into npm releases is in [RELEASING.md](RELEASING.md).

**Catalogue first.** Before adding a helper, constant, component or token, read [`CATALOGUE.md`](CATALOGUE.md) and the catalogue of the package you work in, then grep. Reuse what exists; when you add something reusable, add its catalogue entry in the same pull request. `pnpm check:catalogue` fails when a public export is missing.

## Soon: more to build

Once the first packages land (see the roadmap), this guide will cover:

- writing an integration or an adapter (the easiest way to make a first contribution)
- translating the widget

Issues labelled `good first issue` will be the place to start.

## Ground rules

- **Small and focused beats big and broad.** One pull request = one change.
- **Tests come with the code.** A bug fix includes a test that fails without it.
- **Keep it simple.** If a feature needs a page of configuration, it probably belongs in the non-goals.
- **English** for code, issues and docs, so everyone can join. Translations of the UI are very welcome.

## Security

Please do **not** open a public issue for a security problem. See [SECURITY.md](SECURITY.md).
