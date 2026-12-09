# Fix this, plz

**Let your users tell you what's broken.**
An open-source, self-hosted tool for human bug reporting: a drop-in widget for any website or app, an annotated screenshot, the technical context attached automatically, and a **lightweight built-in tracker** to triage and fix, with optional sync to the tools your team already uses.

> **Status: V1 is released, as 0.1.0.** The widget and the shared schema are on npm, and the self-hosted hub with its tracker is on `ghcr.io` as a Docker image. Closing the loop with the reporter (V2) and syncing with other trackers (V3) come next: see the [roadmap](#roadmap).
> Feedback is very welcome: open an issue or start a discussion.

---

## Why

Error trackers like Sentry are great at catching what **the machine** sees: exceptions, stack traces, failed requests.
But many real problems never throw an error:

- "The *Pay* button does nothing on my phone."
- "The price on this page is wrong."
- "I can't find where to change my address."

Those reports usually arrive as a vague email ("it doesn't work"), with no URL, no screenshot and no browser details, and then come three rounds of back-and-forth before anyone can reproduce the problem.

The tools that solve this today (Marker.io, BugHerd, Userback, Usersnap…) are good, but they are **closed-source SaaS**: your clients' screenshots, which often contain personal data, live on someone else's servers, and the cost grows with every site you manage.

**FixThisPlz is the open-source, self-hosted alternative.** It is built for developers, freelancers and agencies who want their clients and users to report problems easily, without building that tooling in-house.

And because many freelancers and small agencies have **no tracker at all** (bugs live in emails, chats and sticky notes), FixThisPlz ships with a small, opinionated tracker that works out of the box and nudges you towards good habits. If you already use GitHub Issues, Linear or Jira, just turn on the sync.

## What it is (and isn't)

| FixThisPlz **is** | FixThisPlz **is not** |
|---|---|
| A way for **humans** to report what they see | An error tracker or APM (use Sentry for that, the two complement each other) |
| **Capture → triage → fix → tell the reporter** | A project-management suite (no sprints, Gantt charts or time tracking) |
| A small, opinionated bug tracker that teaches good habits | Endlessly configurable: sensible defaults over options |
| Self-hosted, one container | A SaaS (there is no hosted version planned) |
| Stack-agnostic: any website, any framework | Tied to a specific CMS or framework |

## How it works

```
 Your website / app (any stack)
 ┌───────────────────────────────────┐
 │  FixThisPlz widget                │  1. User clicks "Report a problem",
 │  • screenshot + annotation        │     draws on the screenshot, types a note
 │  • URL, viewport, browser, OS     │  2. Context is attached automatically
 │  • recent console errors          │
 │  • failed network requests        │
 └─────────────────┬─────────────────┘
                   │ HTTPS (public project key)
 ┌─────────────────▼─────────────────┐
 │  FixThisPlz Hub (self-hosted)     │  3. Validated, rate-limited, stored
 │  • built-in tracker:              │  4. Triaged in the built-in tracker:
 │    inbox, list, Kanban            │     status, priority, assignee,
 │    statuses, priorities           │     notes, full history
 │    assignees, notes, history      │
 │  • projects, keys, spam filter    │
 │  • retention & purge              │
 └───┬──────────────┬────────────┬───┘
     │              │            │
     ▼              ▼            ▼
  Notify         Sync          Reporter status page
  (optional)     (optional)    "Your report is being fixed" ✓
  Slack /        GitHub /
  Discord /      GitLab /      5. The reporter is kept in the loop
  Teams /        Linear /         until the fix ships
  e-mail /       Jira
  webhook
```

## Quick start

You need a server (or your machine) with Docker, or Node 24 and pnpm.

**1. Run the hub**

With Docker:

```bash
docker run -d --name fixthisplz --stop-timeout 30 -p 3000:3000 -v fixthisplz:/data \
  -e FIXTHISPLZ_SECRET="$(openssl rand -base64 32)" -e FIXTHISPLZ_URL=http://localhost:3000 \
  ghcr.io/fixthisplz/hub:0.1.0
docker logs fixthisplz     # prints the setup code
```

Keep the secret somewhere safe: the hub seals data with it and refuses to start with another one. On a server with a domain, [`packages/hub/compose.yaml`](packages/hub/compose.yaml) runs the hub behind [Caddy](https://caddyserver.com), which gets the HTTPS certificate: see [Compose and Caddy](packages/hub/README.md#compose-and-caddy). You can also [build the image from source](packages/hub/README.md#run-it-with-docker).

Or from source, with Node 24 and pnpm (`corepack enable`):

```bash
git clone https://github.com/fixthisplz/fixthisplz.git && cd fixthisplz
pnpm install
pnpm --filter "@fixthisplz/hub..." build
FIXTHISPLZ_SECRET="$(openssl rand -base64 32)" FIXTHISPLZ_URL=http://localhost:3000 FIXTHISPLZ_DATA_DIR="$PWD/data" \
  pnpm --filter @fixthisplz/hub start
```

**2. Set it up.** While no account exists, the hub prints a **setup code** once in its log, as a JSON line with `"setupCode"`. Open `http://localhost:3000`, enter the code, and create the first admin.

**3. Connect your site.** Create a project, add your site's address in *Allowed addresses* (`https://www.example.com`), then copy the snippet from the project's *Widget* topic. The one that loads the widget from the hub itself looks like this:

```html
<script type="module">
	import { FixThisPlz } from "https://bugs.example.com/widget.js";
	FixThisPlz.init({
		endpoint: "https://bugs.example.com/api/v1/projects/pk_…/reports",
		settingsUrl: "https://bugs.example.com/api/v1/projects/pk_…/widget-settings",
	});
</script>
```

With a bundler, `npm install @fixthisplz/widget` and the same `FixThisPlz.init()`.

**4. That's it.** Reports land in the hub's inbox, ready to triage. Optionally, add an e-mail server in *Settings → E-mail*, or a webhook to Slack, Discord, Teams or your own endpoint in the project's *Notifications* topic.

On WordPress, install the plugin instead: it has its own tracker inside WordPress.

## Features

Items marked *(V2)* or *(V3)* are planned, not built yet.

### Widget
- Framework-free **web component**, small (under 10 kB gzipped on page load, the rest loads on demand), isolated with Shadow DOM so it never clashes with the host site's CSS
- **Annotated screenshot**: arrow, rectangle, highlight, blur
- Automatic context: URL, viewport, device, browser, OS, locale, recent console errors, failed requests
- Optional reporter e-mail and custom metadata (`plan`, `tenant`, app version…)
- Accessible (keyboard, screen readers), themeable, in English and French, every label overridable
- **Hidden or revealed** button, chosen in the hub with its look: a **review link** (`?fixthisplz` on any page) opens a report, and can show the button to the testers who opened it

### Built-in tracker
- **Inbox** of new reports with an unread badge; a report is marked *seen* once opened
- **List** (filter, sort, search, bulk actions) and **board** (one column per status, drag and drop or keyboard)
- **Statuses** and **priorities** with sensible defaults (`new → seen → confirmed → in progress → fixed / won't fix / duplicate`), renamable and colourable per project
- **Assignee**, internal **notes** with @mentions and a full **history** of every change
- **CSV export**: your data is never locked in
- Short **good-practice tips** where they apply, which anyone can hide
- Works on its own: the tracker is the source of truth (sync with another one comes in V3)

### Hub
- Single container, **SQLite** (one file, no database server)
- Multiple projects (one per client or site), each with a public key and an **allowed-addresses list**
- Team members with simple roles (admin / member) and rights per project
- Password, e-mailed sign-in link, **two-factor** (authenticator app and recovery codes)
- **Management API** with its OpenAPI document, a reference page at `/api/docs` and personal API keys
- Dashboard and e-mails in **English and French**
- Rate limiting and spam protection out of the box
- Encryption at rest, configurable retention, reporter export and erasure, an audit of sensitive actions, daily backups, health checks

### Notifications
- **In the hub** (a bell), by **e-mail**, and by **webhooks**: a signed JSON webhook, or an incoming webhook of Slack, Discord or Microsoft Teams, retried by a job queue
- *(V3)* Slack, Discord and Teams apps, and **sync** with GitHub, GitLab, Linear and Jira: a confirmed report opens an issue, and closing that issue marks the report fixed

### Reporter loop *(V2)*
- Reporters get a **magic link** to follow their report, with no account needed
- When the report is fixed, the reporter is told, with the resolution note

## Good practices, built in

FixThisPlz is opinionated on purpose. If you've never used a bug tracker, its defaults walk you through a workflow that professional teams rely on, without lectures or ceremony:

- **Reproducible by default**: every report already carries the URL, device, browser, console errors and failed requests, so nobody has to ask "which browser?" again
- **Triage first**: new reports wait in an inbox until someone decides *confirmed*, *won't fix* or *duplicate*. Nothing gets lost and nothing gets silently ignored
- **One owner per bug**: an assignee makes it clear who is on it
- **Priority ≠ urgency of the loudest client**: a small, fixed priority scale with short guidance on when to use each level
- **Ask instead of guessing** *(V2)*: a *needs info* status sends the question to the reporter, who answers through their magic link
- **Close the loop** *(V2)*: marking a report fixed asks for a short resolution note, which the reporter receives
- **Learn as you go**: short contextual tips in the UI explain *why* each step matters, and can be turned off once you know

The goal: a freelancer who installs FixThisPlz for a client project should come out of it with better habits than they went in with.

## Privacy & security by default

Screenshots of real apps contain real personal data. FixThisPlz treats that seriously:

- **Self-hosted**: data never leaves your infrastructure
- **Masking**: tokens, e-mail addresses and the values of sensitive URL parameters are masked before a report leaves the browser, and again by the hub; on request, form fields and elements marked `data-ftp-mask` are masked on the screenshot too
- **Encryption at rest**: reporter e-mails, screenshots and webhook secrets are stored sealed
- **Retention**: reports, screenshots and reporter e-mails are deleted after configurable periods; one reporter's data can be exported or erased
- **Minimal collection**: the reporter's e-mail is optional; client addresses are only used for rate limits, never stored
- **Origin allow-list + rate limiting**: a public key in client-side JS is expected, and these limits are what make that safe

## Architecture

A single monorepo:

```
fixthisplz/
├── packages/
│   ├── widget/          # the web component (TypeScript, no framework)
│   ├── hub/             # API + dashboard (Node.js / TypeScript), one container
│   └── schema/          # shared report schema (JSON Schema + TS types)
├── examples/
│   └── basic/           # a plain page using the widget; the end-to-end tests run on it
├── adapters/
│   └── wordpress/       # the original plugin (its own repository)
└── docs/
```

Planned with V3: `integrations/` (GitHub, Slack… with the webhook as reference) and `adapters/react` and `adapters/vue`.

### Extending FixThisPlz

Integrations and adapters are the heart of the community. Each one will be **small, self-contained and documented**, so you can add one without understanding the whole codebase. Until then, the hub's [management API](packages/hub/README.md#the-management-api) and its signed webhooks are the way in.

The integration contract is drafted for V3; an integration would implement one interface:

```ts
export interface Integration<Config> {
  id: string;                       // "github", "linear", …
  name: string;
  configSchema: JSONSchema;         // renders the settings form in the dashboard
  send(report: Report, config: Config): Promise<{ externalUrl?: string }>;
}
```

The `webhook` integration will be the reference implementation to copy from.

## Non-goals

Saying no keeps the project small and maintainable. FixThisPlz will **not**:

- become a project-management suite: no sprints, epics, story points, Gantt charts, time tracking or custom fields
- turn its workflow into a workflow builder: statuses and priorities can be renamed, not re-engineered
- do error monitoring, performance tracing or session replay
- offer a hosted SaaS version
- require reporters to create an account

## Roadmap

| Stage | Scope | State |
|---|---|---|
| **V0, extract** | Standalone `widget` package extracted from the WordPress plugin; the plugin (with its tracker) is the first backend | Done |
| **V1, hub** | Self-hosted hub with the built-in tracker ported from the plugin: inbox, list, board, statuses, priorities, assignees, notes, history; in-hub, e-mail and webhook notifications (signed JSON, Slack, Discord, Teams); API keys and the API reference; two-factor; English and French; in-app good-practice tips | Released (0.1.0) |
| **V1.x, widget display** | Button always shown, hidden, or revealed by a review link; appearance set from the hub (position, icon, colours, theme) | In progress (0.2.0) |
| **V2, close the loop** | Reporter status page, *needs info* questions, resolution notes sent to the reporter | Next |
| **V3, integrations** | Slack, Discord and Teams apps, sync (GitHub, GitLab, Linear, Jira); the integration contract is documented; React / Vue adapters | Planned |
| **Later** | Mobile (React Native "shake to report"), browser extension for testers | Ideas |

## How it compares

| | FixThisPlz | Marker.io / BugHerd / Userback | Sentry User Feedback |
|---|---|---|---|
| Open source | ✅ MIT | ❌ | Partially |
| Self-hosted | ✅ | ❌ | ✅ (with full Sentry) |
| Built for non-technical reporters | ✅ | ✅ | ⚠️ secondary feature |
| Annotated screenshot | ✅ | ✅ | ✅ |
| Built-in tracker (no other tool needed) | ✅ | ✅ | ❌ (it's an error tracker) |
| Routes to your issue tracker | V3 (optional) | ✅ | ✅ |
| Keeps the reporter informed | V2 | Varies | ❌ |
| Price | Free | Per seat / per site | Part of Sentry plans |

## Contributing

FixThisPlz is young: V1 is released, and V2 and V3 are still open to shape.

- 💬 **Discuss the vision**: open an issue or a discussion; disagreement is welcome
- 🧩 **Build an integration or adapter**: look for the `good first issue` and `integration` labels
- 🌍 **Translate the widget or the hub** into your language (see [adding a language](CONTRIBUTING.md#add-a-language))
- 🐛 **Report a bug**: preferably with FixThisPlz itself 😄

See [CONTRIBUTING.md](CONTRIBUTING.md). Everyone taking part agrees to our [Code of Conduct](CODE_OF_CONDUCT.md).

## Origin

FixThisPlz started as a WordPress plugin, then called *Bug Spotter*, built for a freelance developer's clients: a simple way for them to say "this is broken, here, look" without writing a long email.
It worked well enough that the obvious question came up: *why should this only work on WordPress?*

The name says what the project is about. It isn't software that hunts for bugs: it's a person, pointing at something, asking you to **fix this, plz**. Our job is to make sure that request reaches you with everything you need, and that the person hears back when it's done.

*Spelling: one word in code and URLs (`fixthisplz`), "FixThisPlz" or "Fix this, plz" in prose.*

## License

[MIT](LICENSE)
