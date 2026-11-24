# Contributing to FixThisPlz

Thanks for your interest! FixThisPlz is at the very beginning: there is no code here yet, only a [vision](README.md).
That makes this the best moment to shape it.

By taking part, you agree to follow our [Code of Conduct](CODE_OF_CONDUCT.md).

## Right now: discuss the vision

The most useful contributions today are opinions:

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
| `pnpm check:catalogue` | Checks that every public export is listed in its package's catalogue |

CI runs all of them on Node 22 and 24.

**Changesets.** If your pull request changes a published package, run `pnpm changeset`, pick the packages and the bump (patch, minor, major), and describe the change for the changelog. Commit the generated file in `.changeset/` with your pull request.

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
