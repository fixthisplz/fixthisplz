# Changelog

The product changelog of FixThisPlz, one entry per release of the whole project. It follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and every package follows [Semantic Versioning](https://semver.org/). Each package also has its own `CHANGELOG.md`, written by [Changesets](https://github.com/changesets/changesets) at each release (see [RELEASING.md](RELEASING.md)): [`@fixthisplz/schema`](packages/schema), [`@fixthisplz/widget`](packages/widget) and [`@fixthisplz/hub`](packages/hub).

## [Unreleased]

### Added

- **Hub**: an *Appearance and display* section in each project's Widget topic, with a preview.
  - When the button shows: always, hidden, or only after the review link, for a number of days in the browser that opened it.
  - Review links ready to copy, one per allowed address (`https://www.example.com/?fixthisplz`); the name is a project setting.
  - The button's position, label, built-in icon, size and colour, the accent colour, the dialog theme and the corner radius, each with its default and bounds.
  - Sites whose snippet sets `settingsUrl` follow a change within about a minute. The management API takes it as `widgetDisplay` in `PATCH /api/v1/projects/{id}`, and the audit records it.
- **Widget**: with `settingsUrl`, the display mode and the appearance chosen in the hub. Options set in `init()` and the page's own CSS win over the hub.
  - The review link: `?fixthisplz` or `#fixthisplz` in a page's address opens a report there, even with the button hidden, and is removed from the address.
  - A `theme` option (`auto`, `light` or `dark`) and built-in button icons (`bug`, `chat`, `flag`, `question`, `megaphone`) for `button.icon`.
- **Schema**: `display` and `appearance` in `WidgetSettings`, with their defaults and bounds. An invalid part is dropped without losing the others. `SCHEMA_VERSION` stays 1.

### Changed

- **Widget**: with `settingsUrl`, the hub's settings are read once when the page loads, instead of when a report starts, and the report reuses that answer. The button shows once the answer arrives, or after 3 seconds without one. Without `settingsUrl`, nothing changes and no request is made.

## [0.1.0] - 2026-12-01

First release, **"V1 hub"**: `@fixthisplz/schema` 0.1.0 and `@fixthisplz/widget` 0.1.0 on npm, and the hub 0.1.0 as the Docker image `ghcr.io/fixthisplz/hub:0.1.0` (roadmap stage V1).

### Added

- **Schema** (`@fixthisplz/schema`): the report context v1 and the submission protocol v1 as a JSON Schema 2020-12, with generated TypeScript types, `limits`, `errorCodes` and `SCHEMA_VERSION`.
- **Widget** (`@fixthisplz/widget`): `FixThisPlz.init()`, `open()` and `destroy()`; a button, an element picker, a report dialog, an annotated screenshot (tab capture or page reconstruction) and the technical context collected automatically; sending to a protocol v1 `endpoint` or to an `onSubmit` callback; Shadow DOM isolation and theming with custom properties and `::part()`; English and French; masking of sensitive values; a CDN build for a plain `<script type="module">`, under 10 kB gzipped on page load.
- **Hub**, self-hosted, one container with its data in one SQLite file:
  - the public endpoint of the submission protocol v1, with per-project public keys, allowed addresses, rate limits, a honeypot and masking applied again on reception;
  - the tracker: inbox, reports list, board with keyboard moves, report page, statuses and priorities per project, assignees, notes with @mentions, history, bulk actions, search and CSV export;
  - accounts: a first-run setup code, invitations, admin and member roles with rights per project, password, e-mailed sign-in link and password reset, sessions;
  - notifications in the hub (the bell), by e-mail and by webhooks (signed JSON, Slack, Discord, Teams), through a job queue with retries and a jobs view;
  - the management API with its OpenAPI document, the `/api/docs` reference page and personal API keys (read-only or not, with an expiry);
  - the dashboard and the e-mails in English and French;
  - short good-practice tips in the dashboard, which anyone can hide;
  - retention, reporter export and erasure, daily backups, health checks and `/status`;
  - every value with a visible effect set by an admin in Settings, with its default and bounds.

### Security

- Two-factor sign-in with an authenticator app and single-use recovery codes, which an admin can require for every admin.
- Encryption at rest (AES-256-GCM, keys derived from `FIXTHISPLZ_SECRET`) of reporter e-mails, screenshots, the mail server's password and webhook secrets, with a key check, secret rotation and a forget mode for a lost secret.
- An audit of sensitive actions, naming the API key a change was made with.
- An optional check of new passwords against known breaches (k-anonymity: 5 characters of a hash leave the hub).
- A strict Content-Security-Policy, CSRF and `Origin` checks on the dashboard, sign-in lockouts, and hashed API keys with their own rate limits.
- npm packages published with provenance, and the hub's image with a build provenance attestation.

[Unreleased]: https://github.com/fixthisplz/fixthisplz/compare/%40fixthisplz%2Fhub%400.1.0...HEAD
[0.1.0]: https://github.com/fixthisplz/fixthisplz/releases/tag/%40fixthisplz%2Fhub%400.1.0
