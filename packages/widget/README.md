# @fixthisplz/widget

The [FixThisPlz](https://github.com/fixthisplz/fixthisplz) reporting widget: a button, an element picker, a report form, an optional screenshot with annotation, and the technical context collected automatically. It works on any website, with no framework.

> **Early version (`0.x`).** The API may still change before `1.0`.

## Install

```sh
npm install @fixthisplz/widget
```

```js
import { FixThisPlz } from "@fixthisplz/widget";
```

There is no stylesheet to load: the widget brings its own styles inside its shadow root (see [Theming](#theming)).

Importing the package does nothing by itself and never touches `window` or `document`, so it is safe in server-side rendering. Everything starts with `FixThisPlz.init()`, in the browser.

### From a CDN, without a bundler

The package also ships a minified build in `dist/cdn/`, with its dependencies included, for a plain `<script type="module">`. Pin an exact version: the chunks loaded on demand come from the same folder.

```html
<script type="module">
	import { FixThisPlz } from "https://cdn.jsdelivr.net/npm/@fixthisplz/widget@0.1.0/dist/cdn/index.js";
	// or https://unpkg.com/@fixthisplz/widget@0.1.0/dist/cdn/index.js
	FixThisPlz.init({ endpoint: "/api/reports" });
</script>
```

With a Content-Security-Policy, `script-src` must allow the CDN. To serve it yourself, copy `dist/cdn/` as is to your server and import its `index.js`.

### Browser support

Any browser with Shadow DOM and constructable stylesheets (Chrome 73+, Firefox 101+, Safari 16.4+). Elsewhere `init()` throws an `Error` and changes nothing on the page. The end-to-end tests run on Chromium and Firefox; Safari is not tested automatically yet. The real tab capture needs `getDisplayMedia()` on a device with a mouse or trackpad; elsewhere the screenshot is a reconstruction of the page.

## Usage

[`examples/basic`](../../examples/basic) in the repository is a runnable page that uses the `onSubmit` and the endpoint modes.

### Receive reports in your own code (`onSubmit`)

No backend needed: you get each report and send it wherever you want.

```js
FixThisPlz.init({
	onSubmit: async (submission) => {
		// submission: { description, context, reporterEmail?, screenshot?: Blob, captchaToken? }
		const body = new FormData();
		body.append("report", JSON.stringify({ description: submission.description, context: submission.context }));
		if (submission.screenshot) body.append("screenshot", submission.screenshot, "capture.jpg");
		const response = await fetch("/my/api/bugs", { method: "POST", body });
		if (!response.ok) throw new Error("not saved"); // the reporter sees a generic error and keeps the text
		const { id } = await response.json();
		return { number: `#${id}` }; // shown to the reporter; may be ''
	},
});
```

### Send reports to an endpoint

The endpoint must speak the [submission protocol v1](../schema/README.md#submission-protocol-v1): a `multipart/form-data` `POST` with `description`, `context`, `reporter_email`, `website` (honeypot), `captcha_token` and `screenshot`, answered by `201 { "id": 42, "number": "#42" }` or by an error `{ "code", "message" }`. Only a `201` with a JSON body counts as stored; any other answer, even a `200` (a login page after a redirect, for example), shows an error. A `422` shows its `message` to the reporter; other errors show a translated message.

```js
FixThisPlz.init({
	endpoint: "/api/reports",
	headers: { "X-CSRF-Token": token },
	credentials: "same-origin",
	metadata: { app_version: "2.3.1" },
});
```

### Your own button

```js
FixThisPlz.init({ onSubmit, button: false });
document.querySelector("#report").addEventListener("click", () => FixThisPlz.open());
```

### Remove it

```js
FixThisPlz.destroy(); // removes the widget and any open dialog, restores console, fetch and XMLHttpRequest
```

`init()` may run again after `destroy()`. A second `init()` without `destroy()` throws.

## API

| Method | What it does |
|---|---|
| `FixThisPlz.init(options)` | Validates the options (a wrong one throws a `TypeError` naming it), records console errors and failed requests from now on, and adds the button (with `settingsUrl`, once the hub's settings are read). Throws an `Error` in a browser without Shadow DOM or constructable stylesheets |
| `FixThisPlz.open()` | Starts a report, as a click on the button does. Throws before `init()` |
| `FixThisPlz.destroy()` | Undoes `init()` |

The widget emits no events.

## Options

Exactly one of `endpoint` or `onSubmit` is required.

| Option | Type | Default | What it does |
|---|---|---|---|
| `endpoint` | `string` | | URL that speaks the submission protocol v1. A relative URL is resolved once, by `init()`, against `document.baseURI`. Requests to it are never recorded as failed requests |
| `onSubmit` | `(submission) => { number } \| Promise<{ number }>` | | Receives each report instead of an endpoint. Throwing shows a generic error. A submission caught by the honeypot never reaches it: the reporter sees a success, as with an endpoint |
| `headers` | `Record<string, string>` | `{}` | Extra request headers (endpoint only). `Content-Type` is refused: the browser sets it with the multipart boundary |
| `credentials` | `'omit' \| 'same-origin' \| 'include'` | `'same-origin'` | `fetch` credentials (endpoint only) |
| `locale` | `string` | `<html lang>`, then `navigator.language` | Language of the UI. English and French ship; any other language gets English |
| `messages` | `{ [key]: string }` | | Overrides any label, in every language. Keys are typed (`MessageKey`); a label missing in a language falls back to English |
| `button` | `{ position?, label?, icon? } \| false` | | `false`: no button (the `<fixthisplz-widget>` element is still added: the picker and the dialog open in it). `position`: `bottom-right` (default), `bottom-left`, `top-right`, `top-left`, `middle-right`, `middle-left`. `label`: accessible name and tooltip (default "Report a bug", translated). `icon`: a [built-in icon](#icon)'s name, SVG markup, inserted as is (pass trusted markup only), or an image URL (default: `fixthisplz`, the FixThisPlz icon); see [Icon](#icon) for an element of your own |
| `theme` | `'auto' \| 'light' \| 'dark'` | `'auto'` | Palette of the picker, the dialog and the editor. `auto` follows the visitor's `prefers-color-scheme`; `light` and `dark` force one |
| `dialog.title` | `string` | "Bug report", translated | Dialog title |
| `dialog.instructions` | `string` | | Text above the form |
| `dialog.privacyText`, `dialog.privacyUrl` | `string` | | Privacy notice and link |
| `dialog.askEmail` | `boolean` | `false` | Ask for an optional contact e-mail |
| `dialog.screenshot` | `boolean` | `true` | Offer to attach a screenshot |
| `dialog.captureMethod` | `'tab' \| 'dom'` | `'tab'` | `tab`: real capture of the tab where the browser allows it, else a reconstruction of the page; `dom`: always the reconstruction |
| `dialog.maskCapture` | `boolean` | `false` | Mask fields and sensitive areas on the screenshot |
| `dialog.exportFormats` | `('md' \| 'json' \| 'txt')[]` | all three | Download buttons, offered after sending and when sending fails |
| `collect.console` | `boolean` | `true` | Record the last 20 console errors and warnings |
| `collect.network` | `boolean` | `true` | Record the last 20 failed requests |
| `sensitiveSelectors` | `string[]` | `[]` | Areas never described and masked on screenshots, in addition to form fields and `[data-ftp-mask]` |
| `captcha` | `{ provider, siteKey, scriptUrl? }` | | `turnstile`, `hcaptcha`, `recaptcha_v2` or `recaptcha_v3`; the provider's script loads when the dialog opens |
| `metadata` | `Record<string, string>` | | Host strings sent as `context.metadata`: at most 20 keys of 1 to 64 characters; values longer than 500 characters are cut |
| `masking` | `false \| { keys?: string[] }` | enabled, with the suggested words | How collected texts and URLs are masked (see [Masking](#masking)). `false`: nothing is masked. `keys`: the words matched against URL query parameter names (at most 50, each 1 to 64 characters without spaces or `& = # ?`; trimmed and lowercased). Used when no hub setting is read |
| `settingsUrl` | `string` | | A hub's widget settings URL, given by its snippet (`<hub>/api/v1/projects/<key>/widget-settings`), read once at page load: see [Hub settings](#hub-settings). A relative URL is resolved once against `document.baseURI` |

The context is the [report context v1](../schema/README.md#report-context-v1) of `@fixthisplz/schema`.

### Masking

FixThisPlz is a debugging tool: reports go to the site's own developers. What the widget collects is masked in the browser before it is shown or sent, by the rule of the site:

- **Enabled** (the default): in every URL of the context (the page, the failed requests, URLs inside texts), the values of the query parameters whose name **contains** one of the listed words become `…`, case-insensitive and after percent-decoding (`access_token`, `api_key`, `X-Auth-Token` are masked by `token`, `key`, `auth`); other values stay readable (`?mode=hub` is kept), but a value that carries its own query or fragment, such as a return URL (`?next=/reset?token=…`, `redirect_uri=`, `state=`), has its listed values masked too. Credentials and fragments are dropped from every URL, those inside texts included. Bearer tokens, JWTs, e-mail addresses and runs of 32 or more token characters are masked in every text.
- The suggested words are `token`, `key`, `secret`, `password`, `session`, `auth`, `code`, `email`. Matching by "contains" errs on the safe side: `author`, `keyword` or `zipcode` are masked too; remove `auth`, `key` or `code` from the list to keep them readable.
- **Disabled** (`masking: false`, or unchecked in the hub): nothing is masked, by the widget or the hub.

With `settingsUrl`, the widget reads the project's setting from the hub at page load ([Hub settings](#hub-settings)), so a change in the hub applies to the site without redeploying it (within about a minute: the hub's answer is cached for 60 seconds). The hub's setting wins over the `masking` option; when it cannot be read (no answer within 3 seconds, an error, an invalid body), the `masking` option applies. The hub masks again on reception with the project's setting.

The buffers keep console messages and request URLs as they were (at most 4,096 characters, cut before the piece they would split), so the rule applies when the report is built. Fields typed by the visitor are never read, and screenshots are masked separately (`dialog.maskCapture`).

The WordPress plugin (1.2.0) keeps its own copy of the earlier rule, which masks every query value, in the browser and on the server, until its next version.

## Hub settings

With `settingsUrl` (the hub's snippet sets it), the widget reads the project's settings **once per page**, at load, in a small chunk of its own: the masking rule, when the button shows, and how it looks, all chosen in the hub under Projects → project → Widget. The button appears once the answer arrives, or after 3 seconds without one, or when the request fails; the page itself never waits. The report reuses that answer: there is no second request. Without `settingsUrl` nothing of this runs and no request is made.

**Precedence.** An option the page passes to `init()` wins over the hub's value; the hub fills in only what the page left unset (`button.position`, `button.label`, `button.icon`, `theme`). `button: false` stays without a button. Masking is the exception: the hub's setting wins over the `masking` option, which applies when the hub sends none. The hub's colours, size and radius become custom properties that the page's own CSS on `fixthisplz-widget` overrides (see [Custom properties](#custom-properties)).

When the hub cannot be read, the `init()` options alone apply, as without `settingsUrl`.

### Display modes

| Mode | Button | Review link |
|---|---|---|
| `always` (default) | shown | opens a report |
| `hidden` | never shown | opens a report |
| `reveal` | hidden until the review link is opened in this browser, then shown for the project's number of days (30 by default) | opens a report and shows the button |

`FixThisPlz.open()` works in every mode. `reveal` remembers the link in `localStorage` (`fixthisplz:reveal:<publicKey>` = the expiry time, nothing personal). Without storage (blocked, private mode) the link still opens a report; only the memory is lost.

### Review link

With `settingsUrl`, an address with the query parameter `?fixthisplz` or the fragment `#fixthisplz` opens a report on that page, even when the button is hidden: `https://site.example/page?fixthisplz`. The name is a project setting (`fixthisplz` by default). The widget checks the address when it starts and on `hashchange`, so a link works inside a single-page app too. It never reads the parameter's value, and it removes the parameter or the fragment with `history.replaceState` before the report starts: a reload does not reopen it, and the address sent with the report does not contain it.

## Theming

`init()` adds one element at the end of `<body>`: `<fixthisplz-widget>`. The button, the element picker, the dialog and the annotation editor all live in its **open shadow root**, so the page's CSS cannot break them and theirs cannot leak into the page. The element carries `data-fixthisplz-ui`: the picker never offers it and screenshots never show it. `destroy()` removes it.

### Custom properties

Set them on `fixthisplz-widget` (or on any ancestor, such as `:root`): custom properties cross the shadow boundary. The hub's appearance settings (with `settingsUrl`) set `--ftp-button-size`, `--ftp-button-bg`, `--ftp-button-fg`, `--ftp-accent`, `--ftp-accent-fg` and `--ftp-radius` inside the widget, on its host: **a value you set on `fixthisplz-widget` itself wins over the hub's**, while a value set only on an ancestor, such as `:root`, loses against it. The hub's text colours on the button and on the accent are black or white, whichever contrasts more; if you override a hub colour, set its `-fg` property too.

```css
fixthisplz-widget {
	--ftp-accent: #0a7d33;
	--ftp-button-size: 64px;
}
```

| Property | Default (light / dark) | What it styles |
|---|---|---|
| `--ftp-accent` | `#6825D5` / `#B696FF` | Primary buttons, links, focus rings, the picker's highlight, the editor's selected tool. Also the button's default background (always `#6825D5`, whatever the scheme) |
| `--ftp-accent-fg` | `#fff` / `#1B1530` | Text on the accent |
| `--ftp-button-bg` | `--ftp-accent`, else `#6825D5` | Background of the floating button (hover darkens it by 15%) |
| `--ftp-button-fg` | `#fff` | Icon colour of the floating button (the default icon follows it) |
| `--ftp-button-size` | `52px` | Width and height of the floating button; the icon is 46% of it |
| `--ftp-z-index` | `99999` | Stacking level of the floating button. The picker, the dialog and the editor are modal and always sit on top of the page |
| `--ftp-bg` | `#fff` / `#1B1530` | Background of the dialog, the picker bar and the editor |
| `--ftp-fg` | `#21153E` / `#F2EEFF` | Their text |
| `--ftp-muted` | `#5B5270` / `#C4BCD9` | Secondary text (hints, counter, status) |
| `--ftp-border` | `#8A82A0` | Borders of fields, buttons and separators |
| `--ftp-surface` | `#F2EEFF` / `#2A2245` | Soft panels: selected element, technical details, alerts, hover |
| `--ftp-danger` | `#C8282B` / `#FF6565` | Errors and the required mark |
| `--ftp-radius` | `8px` | Corner radius of the dialog and the picker bar |
| `--ftp-font` | `system-ui, -apple-system, "Segoe UI", Roboto, sans-serif` | Font of the whole UI |

The defaults come from the FixThisPlz brand kit and meet WCAG AA: text on its background is at least 4.5:1 (button icon 7.5:1, dialog text 16.9:1, muted text 6.4:1, links 6.6:1, errors 4.9:1; in dark mode 15.4:1, 8.2:1, 6.2:1 and 5.2:1), borders 3.6:1. The dialog follows `prefers-color-scheme` unless the `theme` option (or the hub's dialog theme) forces `light` or `dark`; the widget then carries `data-theme="light"` or `data-theme="dark"`. A property you set applies to both schemes, so set the background and text colours together, or inside your own `@media (prefers-color-scheme: dark)` rule.

### Parts

For anything the properties do not cover, two parts can be styled from the page with `::part()`. Your rules win over the widget's.

| Part | Element |
|---|---|
| `button` | The floating button (`#fixthisplz-button`; its `data-position` attribute holds `button.position`) |
| `dialog` | The report dialog's panel (`role="dialog"`) |

```css
fixthisplz-widget::part(button) {
	border-radius: 12px;
	box-shadow: none;
}
fixthisplz-widget::part(button):hover {
	background: #4c1a9e;
}
@media (max-width: 600px) {
	fixthisplz-widget::part(button) {
		display: none;
	}
}
```

### Icon

`button.icon` takes the name of a built-in icon, SVG markup (inlined, so it follows `--ftp-button-fg`) or an image URL. The built-in icons are `fixthisplz` (the default), `bug`, `chat`, `flag`, `question` and `megaphone`; they follow `--ftp-button-fg` too, and all but the default load in a small chunk of their own the first time one is used (the button shows once its icon is there). The hub only ever sends one of these names; the widget ignores any other. To use any other element, an icon font for example, put it in the button's **`icon` slot** after `init()`: it keeps the page's styles, so the icon font's stylesheet does not have to reach the shadow root.

```js
FixThisPlz.init({ onSubmit });
const icon = document.createElement("span");
icon.slot = "icon";
icon.className = "dashicons dashicons-flag";
document.querySelector("fixthisplz-widget").append(icon);
```

The widget exists as soon as `init()` returns when the DOM is ready, as it is for a module script; otherwise on `DOMContentLoaded`.

### Content-Security-Policy

The styles are constructed stylesheets, which a `style-src` without `'unsafe-inline'` does not block. The page reconstruction used for screenshots when the real tab capture is not available or not chosen (`dialog.captureMethod`) still needs `style-src 'unsafe-inline'`; without it the dialog says that the screenshot could not be taken and the report goes without it.

## What is inside

- **`dist/`: ESM, not minified**, for bundlers. It is split into chunks loaded on demand: the entry (`init()`, the buffers, the host and the button), the hub settings, the built-in icons, the reporter (picker and dialog), the annotation editor, and the page reconstruction (which imports [`modern-screenshot`](https://github.com/qq15725/modern-screenshot)). Each chunk carries its own CSS. `modern-screenshot` and `@fixthisplz/schema` are dependencies, resolved by your bundler.
- **`dist/cdn/`: the same chunks, minified**, with `modern-screenshot` and `@fixthisplz/schema` bundled in (see [From a CDN](#from-a-cdn-without-a-bundler)).

### Size

What a page pays up front is the entry, **under 10 kB gzipped**; the rest loads when it is first needed. Measured with gzip, each layer counting only what the previous ones have not loaded yet; the npm build's figures leave out its dependencies, which your bundler adds. CI fails when a layer outgrows its budget (`pnpm size`).

| Layer | Loaded | npm build | CDN build |
|---|---|---|---|
| Entry | On page load | 8.8 kB | 9.7 kB |
| Hub settings | On page load, with `settingsUrl` | 1.9 kB | 1.3 kB |
| Built-in icons | When `button.icon` names one other than `fixthisplz` | 0.7 kB | 0.6 kB |
| Reporter (picker, dialog, context, captcha) | First open | 24.9 kB | 19.4 kB |
| Element marker (the frame around the picked element) | After a screenshot | 4.9 kB | 3.1 kB |
| Annotation editor | First click on Annotate | 6.0 kB | 4.6 kB |
| Page reconstruction | First screenshot without the real tab capture | 5.5 kB | 4.0 kB, plus 10.2 kB of `modern-screenshot` |

See [`CATALOGUE.md`](CATALOGUE.md) for the modules.

## Licence

[MIT](LICENSE)
