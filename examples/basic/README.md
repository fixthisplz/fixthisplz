# Basic example

A plain HTML page that uses [`@fixthisplz/widget`](../../packages/widget) with no framework, under a deliberately hostile stylesheet ([`hostile.css`](hostile.css): global `!important` fonts, colours, borders and resets). The end-to-end tests run on it.

```sh
pnpm install
pnpm build                          # the widget's dist/, which the page imports
pnpm --filter examples-basic dev    # then open the URL Vite prints
```

| URL | What happens to a report |
|---|---|
| `/` | `onSubmit` receives it and the page shows it: description, context JSON, screenshot. The screenshot is a real capture of the tab where the browser allows it |
| `/?capture=dom` | The same, with the page reconstruction instead of the tab capture |
| `/?mode=endpoint` | It is posted to `/api/reports`, a minimal [submission protocol v1](../../packages/schema/README.md#submission-protocol-v1) endpoint served by the dev server ([`endpoint.js`](endpoint.js)). It refuses descriptions under 10 characters with a `422`, to show how the widget displays the server's message, and shows what it stored at `/api/reports/<id>` |
| `/?mode=hub` | It is posted to a running [hub](../../packages/hub), at the `FIXTHISPLZ_HUB_ENDPOINT` the page was started with (see below); the widget reads the project's masking setting from the `widget-settings` URL beside it. Without that variable the page throws at start-up |

### Hub mode

1. In the hub, create a project and add this page's origin to its allowed origins: the address `dev` prints (`http://localhost:5173`, or the next port when the hub's own dashboard dev server already has it), `http://localhost:4173` for `preview` and the end-to-end tests. The hub refuses other origins with `403 fixthisplz_not_allowed`.
2. Copy the project's endpoint from its Widget topic (`<hub URL>/api/v1/projects/pk_…/reports`).
3. Start the page with it, then open `/?mode=hub`:

```sh
FIXTHISPLZ_HUB_ENDPOINT=http://localhost:3000/api/v1/projects/pk_…/reports pnpm --filter examples-basic dev
```

Vite writes the URL into the page when it serves or builds it ([`vite.config.js`](vite.config.js)): restart the server after changing it. From it, it also derives the project's widget settings URL (`…/pk_…/widget-settings`), passed as `settingsUrl`: the masking setting of the project's Widget topic applies without rebuilding the page. The other modes are unchanged.

`window.FixThisPlz` is exposed for the browser console (`FixThisPlz.destroy()`, `FixThisPlz.open()`).

## End-to-end tests

[Playwright](https://playwright.dev) runs [`e2e/`](e2e) in Chromium and Firefox against the production build of this page (`vite build` then `vite preview`, started by [`playwright.config.ts`](playwright.config.ts)), so the widget goes through a real bundler. The CDN build (`dist/cdn/`) is tested on a page of its own, without a bundler.

```sh
pnpm --filter examples-basic exec playwright install chromium firefox   # once
pnpm e2e                                                                 # from the repository root: builds, then runs them
```

| File | What it covers |
|---|---|
| `report.spec.ts` | Pick an element, DOM capture, annotation, submit; the context `onSubmit` gets validates against `report.schema.json` and the screenshot is a JPEG `Blob`. Real capture with `getDisplayMedia()`. Keyboard: Escape, focus trap. `destroy()` |
| `isolation.spec.ts` | The hostile stylesheet reaches the page but not the widget's button, dialog and fields (computed styles) |
| `endpoint.spec.ts` | Endpoint mode: the multipart fields the server reads, the `201` number, a `422` message |
| `hub.spec.ts` | Hub mode: the report goes to `FIXTHISPLZ_HUB_ENDPOINT`, the `201` number is shown, and the page URL in the context keeps its unlisted parameters readable (`?mode=hub&capture=dom`). Set to a hub project's endpoint (with `http://localhost:4173` allowed), it sends a real report to that hub; unset, [`playwright.config.ts`](playwright.config.ts) points it at this server's own `/api/reports` |
| `cdn.spec.ts` | The CDN build from a `<script type="module">`, in French, with the bundled `modern-screenshot` |

The real capture runs in both browsers without a prompt: Chromium shares this tab (`--auto-accept-this-tab-capture`), Firefox the whole screen (`media.navigator.permission.disabled`). Firefox takes that screen from the display server even when headless, so on Linux without one (CI, a container) run the tests under Xvfb: `xvfb-run -a pnpm e2e`; otherwise that test fails with "The screenshot could not be taken". Headless Chromium only sends a captured frame when the page repaints, so that test animates the page.
