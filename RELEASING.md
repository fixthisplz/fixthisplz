# Releasing

`@fixthisplz/schema` and `@fixthisplz/widget` are published to npm by the [release workflow](.github/workflows/release.yml), with [npm trusted publishing](https://docs.npmjs.com/trusted-publishers) (OIDC): there is no npm token anywhere, and every version gets a [provenance](https://docs.npmjs.com/generating-provenance-statements) statement. `@fixthisplz/hub` is private (never on npm): the same workflow tags its versions and pushes its Docker image to `ghcr.io/fixthisplz/hub`, with a provenance attestation. The workflow only runs in the public repository, `fixthisplz/fixthisplz`.

**Nothing is published without the maintainer's go**: the publish job waits for an approval on the `npm` environment, and the image on the `ghcr` environment.

## One-time setup

Needs an npm account with two-factor authentication, owner of the `fixthisplz` npm organization, and npm 11 on your machine (11.15.0 or later, for `npm stage`). npm 12 requires Node 24.15 or later: on an older Node 24, run `npm install -g npm@11`, then `hash -r`.

### GitHub (`fixthisplz/fixthisplz`)

1. **Settings → Actions → General**: allow GitHub Actions to create and approve pull requests (the workflow opens the version pull request). The option is greyed out until the organization allows it first, in [its own Actions settings](https://github.com/organizations/fixthisplz/settings/actions). The workflow permissions can stay read-only: `release.yml` grants its permissions per job.
2. **Settings → Environments → New environment** `npm`: add yourself as a required reviewer (leave "Prevent self-review" unchecked), and limit deployment branches to `main`. Without a required reviewer, GitHub does not pause: the job runs at once.
3. **Settings → Environments → New environment** `ghcr`: the same, a required reviewer and `main` only. See [The hub's image](#the-hubs-image).
4. On the organization, **Settings → Packages → Package creation** ([link](https://github.com/organizations/fixthisplz/settings/packages)): allow public packages. Until then, the hub package's "Public" visibility is greyed out ("disabled by organization administrators").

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

npm creates each package with a `0.0.0-stage` placeholder and queues the staged `0.0.0`, which shows the status `validating` for a while and cannot be rejected until then.

**Keep the staged `0.0.0` until the first real publish (`0.1.0`, by the workflow) has succeeded.** Rejecting it earlier deletes the whole package: trusted publishing then fails with 404, and the bootstrap must be staged again. Once `0.1.0` is out, reject it on npmjs.com → the package → **Staged Packages** → Reject (`npm stage reject <id>` returns 404). The `0.0.0-stage` placeholder stays in the version list afterwards; that is harmless, since `latest` is `0.1.0`.

If staging is not available on your account, publish `0.1.0` by hand instead: merge the version pull request, reject the publish job's deployment, then on the merged `main` run `pnpm install --frozen-lockfile && pnpm build && pnpm changeset publish` (it asks for your 2FA code) and `git push --follow-tags`, and create the two GitHub releases by hand. `0.1.0` then has no provenance; the following versions do.

### npm: add the trusted publishers

Do this **less than 48 hours before merging the version pull request**: a trusted publisher that has not published within 48 hours expires.

For each package, on npmjs.com → the package → **Settings → Trusted Publisher → GitHub Actions** (not from the command line: `npm trust github` returns 404):

| Field | Value |
|---|---|
| Organization or user | `fixthisplz` |
| Repository | `fixthisplz` |
| Workflow filename | `release.yml` |
| Environment | `npm` |
| Allowed actions | **Allow npm publish** checked (direct publishing is opt-in; Changesets does not support staged publishing) |

Then, for each package, **Settings → Publishing access → Require two-factor authentication and disallow bypass 2fa tokens (recommended)**. Trusted publishing keeps working.

## Release flow

1. A pull request that changes a published package comes with a changeset (`pnpm changeset`, see [CONTRIBUTING.md](CONTRIBUTING.md)).
2. On every push to `main`, the release workflow opens or updates the **`chore: version packages`** pull request: it bumps the versions, writes the CHANGELOGs and deletes the changesets.
   GitHub does not run CI on a pull request opened by the workflow's token: the checks run again before publishing.
3. Review and merge it.
4. On that push, the workflow runs the CI checks (lint, type check, unit tests, build, size, catalogue on Node 22 and 24, and the end-to-end tests), packs the packages, then waits for your approval on the `npm` environment (**Actions → the run → Review deployments**).
5. Once approved, it publishes every package whose version is not yet on npm, pushes the `@fixthisplz/<package>@<version>` tags and creates the GitHub releases. The hub, private, gets its tag and release without an npm publish (`privatePackages` in [`.changeset/config.json`](.changeset/config.json)).
6. When that run tagged a new hub version, the image jobs wait for your approval on the `ghcr` environment, then build and push the image (below).

The workspace dependency of the widget on the schema is published as a range (`"@fixthisplz/schema": "^0.1.0"`).

## The hub's image

The `image-go`, `image-build` and `image` jobs of the release workflow run after `publish`, only when it created a `@fixthisplz/hub@<version>` tag (the workflow reads it from the publish step's `published-packages`). Tags pushed with the workflow's token start no other workflow, which is why the image is built there and not on the tag.

1. **`image-go`** waits on the `ghcr` environment: approving it (**Actions → the run → Review deployments**) is the go for pushing.
2. **`image-build`** builds `linux/amd64` on `ubuntu-latest` and `linux/arm64` on GitHub's native `ubuntu-24.04-arm` runner (no emulation), runs [`scripts/docker-smoke.sh`](scripts/docker-smoke.sh) on each image, and only then pushes it by digest, without a tag.
3. **`image`** joins both digests in one index and pushes it as `:<version>`, `:<major>.<minor>` and `:latest` (`0.1.0`, `0.1`, `latest`), with the OCI labels and index annotations (`org.opencontainers.image.source` is this repository, which links the package to it), then signs a [build provenance attestation](https://docs.github.com/en/actions/security-for-github-actions/using-artifact-attestations) pushed beside the image.

The jobs use the workflow's `GITHUB_TOKEN` (`packages: write`), no personal token. Every third-party action is pinned by commit SHA.

**The first push** creates the package `fixthisplz/hub` on GitHub, **private**. Then, once, on github.com → the organization → **Packages → hub → Package settings**: check that it is linked to `fixthisplz/fixthisplz` (the source annotation does it; else **Connect repository**), give the repository's Actions write access if it asks, and **Change visibility → Public** (greyed out until the organization allows public packages, see [One-time setup](#github-fixthisplzfixthisplz)). Until then `docker pull` needs a sign-in.

**Check** on a machine without the repository:

```sh
docker run -d --name ftp-check -p 3000:3000 -v ftp-check:/data \
  -e FIXTHISPLZ_SECRET="$(openssl rand -base64 32)" -e FIXTHISPLZ_URL=http://localhost:3000 \
  ghcr.io/fixthisplz/hub:0.1.0
docker logs ftp-check                        # the setup code
docker buildx imagetools inspect ghcr.io/fixthisplz/hub:0.1.0   # both platforms
gh attestation verify oci://ghcr.io/fixthisplz/hub:0.1.0 --repo fixthisplz/fixthisplz
```

**When an image job failed**: re-run the failed jobs of the same run (**Re-run failed jobs**), which keeps the publish job's outputs; re-running the whole workflow would not, since the tag then exists. A wrong image is fixed by a new hub version; a tag can be deleted on the package's page, never reused for other content.

## Publishing V1, step by step

V1, version 0.1.0, was published on 2026-12-01 following this procedure. It stays the reference for a first release.

Each **STOP** is the maintainer's go; nothing goes further without it.

1. Every step of V1 is committed on its feature branch and CI is green on the private `origin`. Check V1 in a browser at 390, 768 and 1280 px, in English and French. **STOP.**
2. Fast-forward `main` to the feature branch and push it to `origin` (private). **STOP.**
3. The one-time setup above: create the packages with staged publishing and keep their staged `0.0.0`, two-factor publishing only; the trusted publishers less than 48 hours before step 5. The organization settings for pull requests and public packages, the `npm` and `ghcr` environments. **STOP: the maintainer does it.**
4. `git push public main`: this brings the release workflow and the pending changesets to the public repository, and the workflow opens **`chore: version packages`** (schema, widget and hub to 0.1.0). **STOP.**
5. Before merging, check that the `npm` and `ghcr` environments both have a required reviewer and deployment branches limited to `main`: without a reviewer, GitHub does not pause, and 0.1.0 was published straight away, without the approval gate. Then review and merge the version pull request. **STOP.**
6. The workflow runs the checks, packs, and waits on `npm`; approving it publishes the schema and the widget with provenance, pushes the three tags and creates the three GitHub releases. **STOP: approve the environment.**
7. The image jobs wait on `ghcr`; approving them builds, checks and pushes `ghcr.io/fixthisplz/hub:0.1.0`, `:0.1` and `:latest`. Then make the package public and check its repository link (above). **STOP: approve the environment, set the visibility.**
8. Check: `npm view @fixthisplz/widget` and `npm view @fixthisplz/schema`, `npm audit signatures` in a project that installs them, the image as above, and the jsDelivr snippet of the widget's README. Then reject the staged `0.0.0` of each package (see [npm: create the packages](#npm-create-the-packages)).
9. In [`packages/hub/compose.yaml`](packages/hub/compose.yaml), replace the `build:` lines with `image: ghcr.io/fixthisplz/hub:0.1.0`, and in the READMEs the "build it from this repository" steps with the published image; date the `0.1.0` entry of [`CHANGELOG.md`](CHANGELOG.md). Fetch the merged public `main` back into `origin`.

## Check the provenance

- On npmjs.com, the version page shows a **Provenance** section ("Built and signed on GitHub Actions") with links to the commit and the workflow run.
- Locally, in a project that installs the packages: `npm audit signatures`.

## When a release is wrong

- **Publish a fix**: a new changeset, a patch version. This is almost always the answer.
- **Deprecate** a broken version: `npm deprecate @fixthisplz/widget@0.1.1 "Broken: use 0.1.2"` (with your 2FA code). It stays installable, with a warning.
- **Move `latest`** back to a good version if needed: `npm dist-tag add @fixthisplz/widget@0.1.0 latest`.
- **Unpublish** only within 72 hours of the publish and when no other package depends on it (`@fixthisplz/schema` cannot be unpublished while a published widget depends on it). After 72 hours it is only possible under strict conditions. A version number can never be reused, and unpublishing every version blocks new ones for 24 hours. Prefer deprecating.
- A wrong GitHub release or tag can be edited or deleted on GitHub; the npm version stays.
