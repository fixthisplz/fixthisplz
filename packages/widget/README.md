# @fixthisplz/widget

The [FixThisPlz](https://github.com/fixthisplz/fixthisplz) reporting widget: a button, an element picker, a report form, an optional screenshot with annotation, and the technical context collected automatically. It works on any website, with no framework.

> **Early version (`0.x`).** The widget does not use Shadow DOM yet: load `front.css` on the page. Isolation and theming arrive in step 5 of the [V0 design](../../docs/specs/2026-11-24-v0-extract-design.md).

## Install

```sh
npm install @fixthisplz/widget
```

```js
import { FixThisPlz } from "@fixthisplz/widget";
import "@fixthisplz/widget/front.css"; // or a <link> to it
```

Importing the package does nothing by itself and never touches `window` or `document`, so it is safe in server-side rendering. Everything starts with `FixThisPlz.init()`, in the browser.

## Usage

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
FixThisPlz.destroy(); // removes the button and any open dialog, restores console, fetch and XMLHttpRequest
```

`init()` may run again after `destroy()`. A second `init()` without `destroy()` throws.

## API

| Method | What it does |
|---|---|
| `FixThisPlz.init(options)` | Validates the options (a wrong one throws a `TypeError` naming it), records console errors and failed requests from now on, and adds the button |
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
| `button` | `{ position?, label?, icon? } \| false` | | `false`: no button. `position`: `bottom-right` (default), `bottom-left`, `top-right`, `top-left`, `middle-right`, `middle-left`. `label`: accessible name and tooltip (default "Report a bug", translated). `icon`: SVG markup, inserted as is (pass trusted markup only), or an image URL (default: the FixThisPlz icon) |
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

Every text collected from the page is redacted in the browser before it is shown or sent (tokens, e-mail addresses, URL query values). The context is the [report context v1](../schema/README.md#report-context-v1) of `@fixthisplz/schema`.

## What is inside

- **ESM, not minified**, split into chunks loaded on demand: the entry (`init()`, the buffers and the button), the reporter (picker and dialog), the annotation editor, and the page reconstruction (which imports [`modern-screenshot`](https://github.com/qq15725/modern-screenshot)).
- `front.css`, the widget's stylesheet (`@fixthisplz/widget/front.css`).

See [`CATALOGUE.md`](CATALOGUE.md) for the modules.

## Licence

[MIT](LICENSE)
