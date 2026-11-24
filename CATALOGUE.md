# Catalogue

The index of everything reusable in FixThisPlz: functions and helpers, services, UI components, constants and config keys, hooks and routes, CSS variables and design tokens, shared types and schemas, test helpers.

**Before writing code, check the catalogue of the package you work in, then grep.** If what you need exists, reuse it. If you add something reusable, add its entry to that catalogue in the same commit.

## Catalogues

| Part | Catalogue | Status |
|---|---|---|
| WordPress adapter | [`fixthisplz-wordpress/CATALOGUE.md`](https://github.com/fixthisplz/fixthisplz-wordpress/blob/main/CATALOGUE.md) (separate repository, cloned in `adapters/wordpress/`) | Available |
| `@fixthisplz/schema` | [`packages/schema/CATALOGUE.md`](packages/schema/CATALOGUE.md) | Available |
| `@fixthisplz/widget` | [`packages/widget/CATALOGUE.md`](packages/widget/CATALOGUE.md) | Available (in progress) |

## Repository scripts

| Name | Location | What it does | When to use (or not) |
|---|---|---|---|
| `check-catalogue` | [`scripts/check-catalogue.mjs`](scripts/check-catalogue.mjs) | Checks that each package has a `CATALOGUE.md`, linked from this file, listing every name exported from `src/index.ts` | Run with `pnpm check:catalogue`; runs in CI. Follows `export * from` one level only |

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
