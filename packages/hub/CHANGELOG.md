# @fixthisplz/hub

## 0.1.0

### Minor Changes

- [`74cd60d`](https://github.com/fixthisplz/fixthisplz/commit/74cd60da101a596fa636f7ffaf67f9ebb71aba27) - First version of `@fixthisplz/hub`, the self-hosted server of FixThisPlz (roadmap V1), shipped as the Docker image `ghcr.io/fixthisplz/hub` and runnable from source; it is not published to npm. One Node 24 process with its data in one SQLite file:
  
  - the public endpoint of the submission protocol v1, with per-project public keys, allowed addresses, rate limits and masking;
  - the tracker: inbox, reports list, board, report page, statuses and priorities per project, assignees, notes with mentions, history, bulk actions, search and CSV export, with good-practice tips;
  - accounts: first-run setup code, invitations, admin and member roles with rights per project, password, e-mailed sign-in link, two-factor with recovery codes, sessions and personal API keys;
  - notifications: in the hub (the bell), by e-mail, and by webhooks (signed JSON, Slack, Discord, Teams) through a retried job queue;
  - privacy and operations: encryption at rest, retention, reporter export and erasure, an audit of sensitive actions, daily backups, health checks;
  - the management API with its OpenAPI document and the `/api/docs` reference page;
  - the dashboard and the e-mails in English and French.

### Patch Changes

- Updated dependencies [[`732b446`](https://github.com/fixthisplz/fixthisplz/commit/732b4463a0559f9dfde9831e18328fd8ad27b651)]:
  - @fixthisplz/schema@0.1.0
