# Widget appearance and display modes: design

**Status:** validated on 2026-12-09.
**Roadmap stage:** V1.x, release 0.2.0 of `@fixthisplz/widget`, `@fixthisplz/schema` and the hub.
**Inputs:** Tududi task 364; [V1 hub design](2026-11-24-v1-hub-design.md) §7.1 (widget settings route), §8 (Widget topic), §10.6 (adjustable values); [V0 extract design](2026-11-24-v0-extract-design.md) §6.6 (size budgets); decision of 2026-12-09 in the note "Hub · Décisions".

## 1. Goal

A site in production should not have to show a permanent "report a bug" button to every visitor. An agency should be able to adapt the widget to the site and choose when it shows, **from the hub, without writing code**, while every report keeps what makes FixThisPlz useful: the screenshot, the element pointed at and the technical context.

### Done means

- In the hub, under Projects → project → Widget, an admin chooses how the button looks and when it shows, sees a preview, and copies a "review link" for each allowed site.
- A site that already loads the widget with `settingsUrl` (the hub's own snippet) follows these settings after a hub update, with no change to its page.
- Visiting `https://site.example/page?fixthisplz` opens a report on that page, even when the button is hidden.
- A page without `settingsUrl` behaves exactly as in 0.1.0 and makes no extra request.

## 2. Scope

### In

- Display modes: button always shown (today's behaviour), hidden, or hidden until the review link is opened in that browser (§4).
- Opening from the page address (§4.2).
- Appearance: button position, label, icon from a built-in set, size, colours, dialog theme and corner radius (§5).
- One fetch of the hub's settings at page load instead of at report start, shared with masking (§6).
- The Widget topic section, its preview and the review links (§8).

### Out

- A separate report form, hosted or embedded, and custom fields: refused on 2026-12-09, because without the widget on the page the screenshot, the element and the context are lost.
- Icons uploaded or typed as SVG or as an image URL in the hub: the site's code can still pass any icon with `button.icon` (§10, decision 2).
- Showing the button to chosen people by account or IP address.
- Per-language labels: one label, or the translated default when empty.

## 3. How settings reach the widget

The widget already reads `GET /api/v1/projects/{publicKey}/widget-settings` when `settingsUrl` is set, but only when a report starts, for masking. The button's look and visibility must be known **before the button appears**, so:

1. `init()` with `settingsUrl` loads a small lazy chunk, `hub-settings`, which fetches the settings once (3-second timeout, `credentials: "omit"`, as today).
2. The button is mounted once the answer arrives, or the timeout expires, or the request fails; this avoids a button that shows and then disappears. The page itself is never blocked.
3. The reporter chunk reuses this answer for masking instead of fetching again.
4. On failure, the widget uses the page's `init()` options, which is today's behaviour.

**Precedence:** an option the page passes to `init()` wins over the hub's value (decision 1). The hub fills in only what the page leaves unset, so a developer keeps full control in code, and the default snippet, which sets nothing but `endpoint` and `settingsUrl`, follows the hub.

**Cost:** one request per page view at most once a minute per browser (`max-age=60`, unchanged), inside the existing limit of 60 requests a minute per address.

## 4. Display modes

| Mode | Button | Review link | Default |
|---|---|---|---|
| `always` | shown | opens a report | ✅ |
| `hidden` | never shown | opens a report | |
| `reveal` | hidden until the review link has been opened in this browser, then shown for N days | opens a report and reveals the button | |

- `FixThisPlz.open()` keeps working in every mode.
- `reveal` stores one flag in `localStorage` (`fixthisplz:reveal:<publicKey>` = expiry date), with no personal data. It is wrapped in try/catch: without storage, the link still opens a report, and only the memory is lost.
- **N** is a project setting: default 30 days, from 1 to 365.

### 4.2 The review link

- The widget opens a report when the address has the query parameter `?<name>` or the fragment `#<name>`; `<name>` is a project setting, `fixthisplz` by default, with 1 to 32 characters from `[a-z0-9-]`.
- It checks at `init()` and on `hashchange`, so a link inside a single-page app works too.
- The parameter's value is never read: the link only calls `open()`.
- After opening, the widget removes the parameter or the fragment with `history.replaceState`, so a reload does not reopen the report and the link is not kept in the context sent with the report.

## 5. Appearance settings

Every value has a default and bounds, as for every visible value in the hub (V1 spec §10.6).

| Setting | Values | Default | Widget effect |
|---|---|---|---|
| Button position | the 6 positions of `button.position` | `bottom-right` | `button.position` |
| Button label | text, 0–60 characters; empty = translated default | empty | `button.label` |
| Button icon | built-in set: `fixthisplz`, `bug`, `chat`, `flag`, `question`, `megaphone` | `fixthisplz` | `button.icon` |
| Button size | 40–64 px | 52 | `--ftp-button-size` |
| Button colour | `#rrggbb` | `#6825D5` | `--ftp-button-bg`; icon colour chosen black or white for the best contrast |
| Accent colour | `#rrggbb` | `#6825D5` | `--ftp-accent`; text on it chosen black or white |
| Dialog theme | `auto` (follows the visitor's system), `light`, `dark` | `auto` | new `theme` option (§7) |
| Corner radius | 0–24 px | 8 | `--ftp-radius` |

- Colours accept only `#rrggbb`, so nothing but a colour can reach the page's CSS.
- The text on the accent and the icon on the button are black or white, whichever contrasts more; for any colour this reaches at least 4.58:1, so no colour has to be refused. The contrast functions moved from `packages/hub/test/ui/contrast.test.ts` to shared code. The dashboard preview shows the accent in the light and the dark dialog.
- The built-in icons are SVG files in the widget's code. The hub only sends a name, and the widget ignores unknown names. No markup ever comes from the hub.

## 6. Data and API

- **Storage:** migration `0019` adds a JSON column `widget_display` to `projects`, validated by Zod (`packages/hub/src/shared/projects.ts`); `NULL` means all defaults. Defaults and bounds live in one place, shared by the API, the dashboard and the tests.
- **Management API:** `PATCH /api/v1/projects/{id}` accepts `widgetDisplay` (partial), checked against the bounds; the project answer includes it. Audit entry `project.widget_display_changed`. OpenAPI updated.
- **Public answer:** `widget-settings` adds `display` and `appearance` next to `masking`. Only values that differ from the defaults are sent.
- **Schema:** `WidgetSettings` in `@fixthisplz/schema` gains `display` and `appearance`, both optional. `parseWidgetSettings()` parses each part separately: an invalid `appearance` is dropped without losing `masking`, and the other way round. `SCHEMA_VERSION` stays 1, because the change only adds fields.

## 7. Widget changes

- New `init()` option `theme: "auto" | "light" | "dark"` (default `auto`): `light` and `dark` force one palette instead of following `prefers-color-scheme`. Available from code too.
- Built-in icon set exported for code: `button: { icon: "bug" }` accepts a built-in name as well as SVG markup or an image URL.
- The `hub-settings` chunk (§3), the review link and the reveal memory (§4).
- **Size:** the entry keeps its 10 kB gzipped budget; it has 0.44 kB left on the CDN build. The entry only decides whether to load `hub-settings` and checks the address; the rest goes in the new chunk, with its own budget of 2 kB gzipped. The icons, which are rarely all needed, stay out of the entry: each is its own small chunk.

## 8. Dashboard: Widget topic

A new section **Appearance and display** between "Sensitive data" and "Add the widget to the site":

- The display mode as three radio buttons, each with one sentence of explanation; the reveal duration only for `reveal`.
- The review link's name, and the **review links** ready to copy, one per allowed site (`https://<origin>/?fixthisplz`), with a hint: "send this link to the people who test the site".
- The appearance settings of §5, each with its bounds and a "Restore the default" button, saved as soon as they change, like masking.
- A **preview**: the button at its position and size, with its colour and icon, and a small dialog in the chosen theme and radius. It is drawn with React from the same values; no external image or `innerHTML`, so the hub's CSP stays as it is.
- A note when the site's snippet has no `settingsUrl`: these settings then have no effect.
- Checked at 390, 768 and 1280 px, in English and French.

## 9. Tests

- **Schema:** parsing of `display` and `appearance`, with invalid parts dropped without losing masking.
- **Hub:** bounds and refusals (colour format, contrast, name format), defaults, audit, OpenAPI, the public answer sending only non-default values, and the migration.
- **Widget, unit tests:**
  - precedence of `init()` options over the hub;
  - each mode;
  - the review link by parameter and by fragment, on load and on `hashchange`, and its removal from the address;
  - the reveal memory with its expiry and without storage;
  - one fetch per page;
  - unknown icon names ignored;
  - `theme`.
- **E2E** (Playwright, `examples/basic` in hub mode): settings changed in the dashboard reach the page; hidden button, review link, reveal, then reload.
- **Size budgets** (`pnpm size`) and axe on the new dashboard section.

## 10. Decisions (taken on 2026-12-09)

1. **Precedence** (§3). *Decided:* the page's `init()` options win over the hub, so code keeps control.
2. **Icons** (§5). *Decided:* built-in set only from the hub; any icon stays possible from code. Raw SVG or image URLs typed in the hub would need cleaning on both sides and a CSP change for the preview.
3. **`reveal` mode** (§4). *Decided:* yes, with a `localStorage` flag holding no personal data, set because the visitor opened the link. Duration 30 days by default (1–365).
4. **Review link name** (§4.2). *Decided:* a project setting, `fixthisplz` by default.
5. **Colours exposed** (§5). *Decided:* button colour and accent only, with the text colours computed. The other `--ftp-*` properties stay available from the site's CSS.
6. **Release** (§header). *Decided:* 0.2.0 for the three packages, through the usual flow in `RELEASING.md`.

## 11. Work order

Each step passes its tests before the next.

1. Schema: `display` and `appearance` in `WidgetSettings`, with the parser. Passes: schema tests.
2. Hub: migration 0019, defaults and bounds, Zod, the PATCH route, audit, OpenAPI, the public answer. Passes: hub tests.
3. Widget: the `hub-settings` chunk, precedence, modes, review link, reveal, `theme`, built-in icons, budgets. Passes: widget tests and `pnpm size`.
4. Dashboard: the section, the preview, the review links. Passes: UI tests, axe, 390/768/1280 in the browser.
5. E2E journeys and docs: widget README, hub README, CATALOGUE entries, changesets, notes in Tududi. Passes: full suite.
