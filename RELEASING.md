# Releasing

`@fixthisplz/schema` and `@fixthisplz/widget` are published to npm by the [release workflow](.github/workflows/release.yml), with [npm trusted publishing](https://docs.npmjs.com/trusted-publishers) (OIDC): there is no npm token anywhere, and every version gets a [provenance](https://docs.npmjs.com/generating-provenance-statements) statement. The workflow only runs in the public repository, `fixthisplz/fixthisplz`.

**Nothing is published without the maintainer's go**: the publish job waits for an approval on the `npm` environment.

## One-time setup

Needs an npm account with two-factor authentication, owner of the `fixthisplz` npm organization, and npm 11.15.0 or later on your machine (for `npm stage` and `npm trust`).

### GitHub (`fixthisplz/fixthisplz`)

1. **Settings → Actions → General**: allow GitHub Actions to create and approve pull requests (the workflow opens the version pull request).
2. **Settings → Environments → New environment** `npm`: add yourself as a required reviewer, and limit deployment branches to `main`.

### npm: create the packages

A trusted publisher can only be added to a package that already exists. Create each one with [staged publishing](https://docs.npmjs.com/staged-publishing), which never makes a real version public:

```sh
mkdir -p /tmp/ftp-bootstrap && cd /tmp/ftp-bootstrap
for name in schema widget; do
  mkdir -p "$name" && cd "$name"
  printf '{ "name": "@fixthisplz/%s", "version": "0.0.0", "license": "MIT" }\n' "$name" > package.json
  npm stage publish --access public
  cd ..
done
```

npm creates each package with a `0.0.0-stage` placeholder and queues the staged `0.0.0`. Reject the staged `0.0.0` (npmjs.com → the package → **Staged Packages** → Reject): the first real version is `0.1.0`, published by the workflow.

If staging is not available on your account, publish `0.1.0` by hand instead: merge the version pull request, reject the publish job's deployment, then on the merged `main` run `pnpm install --frozen-lockfile && pnpm build && pnpm changeset publish` (it asks for your 2FA code) and `git push --follow-tags`, and create the two GitHub releases by hand. `0.1.0` then has no provenance; the following versions do.

### npm: add the trusted publishers

Do this **less than 48 hours before merging the version pull request**: a trusted publisher that has not published within 48 hours expires.

For each package, on npmjs.com → the package → **Settings → Trusted publishing → GitHub Actions**:

| Field | Value |
|---|---|
| Organization or user | `fixthisplz` |
| Repository | `fixthisplz` |
| Workflow filename | `release.yml` |
| Environment | `npm` |
| Allowed actions | **publish** (direct publishing is opt-in; Changesets does not support staged publishing) |

Or from the command line:

```sh
npm trust github @fixthisplz/schema --file release.yml --repo fixthisplz/fixthisplz --env npm --allow-publish
npm trust github @fixthisplz/widget --file release.yml --repo fixthisplz/fixthisplz --env npm --allow-publish
```

Then, for each package, **Settings → Publishing access → Require two-factor authentication and disallow tokens**. Trusted publishing keeps working.

## Release flow

1. A pull request that changes a published package comes with a changeset (`pnpm changeset`, see [CONTRIBUTING.md](CONTRIBUTING.md)).
2. On every push to `main`, the release workflow opens or updates the **`chore: version packages`** pull request: it bumps the versions, writes the CHANGELOGs and deletes the changesets.
   GitHub does not run CI on a pull request opened by the workflow's token: the checks run again before publishing.
3. Review and merge it.
4. On that push, the workflow runs the CI checks (lint, type check, unit tests, build, size, catalogue on Node 22 and 24, and the end-to-end tests), packs the packages, then waits for your approval on the `npm` environment (**Actions → the run → Review deployments**).
5. Once approved, it publishes every package whose version is not yet on npm, pushes the `@fixthisplz/<package>@<version>` tags and creates the GitHub releases.

The workspace dependency of the widget on the schema is published as a range (`"@fixthisplz/schema": "^0.1.0"`).

## Check the provenance

- On npmjs.com, the version page shows a **Provenance** section ("Built and signed on GitHub Actions") with links to the commit and the workflow run.
- Locally, in a project that installs the packages: `npm audit signatures`.

## When a release is wrong

- **Publish a fix**: a new changeset, a patch version. This is almost always the answer.
- **Deprecate** a broken version: `npm deprecate @fixthisplz/widget@0.1.1 "Broken: use 0.1.2"` (with your 2FA code). It stays installable, with a warning.
- **Move `latest`** back to a good version if needed: `npm dist-tag add @fixthisplz/widget@0.1.0 latest`.
- **Unpublish** only within 72 hours of the publish and when no other package depends on it (`@fixthisplz/schema` cannot be unpublished while a published widget depends on it). After 72 hours it is only possible under strict conditions. A version number can never be reused, and unpublishing every version blocks new ones for 24 hours. Prefer deprecating.
- A wrong GitHub release or tag can be edited or deleted on GitHub; the npm version stays.
