# @fixthisplz/schema

What a [FixThisPlz](https://github.com/fixthisplz/fixthisplz) report is and how it is sent: the **submission protocol v1**.

- [`report.schema.json`](report.schema.json) (JSON Schema 2020-12) is the single source of truth for the report context and the protocol bodies.
- TypeScript types generated from it at build time, so they cannot drift.
- `limits` and `errorCodes`, shared by the widget and by any backend.

There is no runtime validator: pick the one your backend already uses (for example [Ajv](https://ajv.js.org) with its 2020-12 build).

## Install

```sh
npm install @fixthisplz/schema
```

## Usage

```ts
import { errorCodes, limits, type SubmissionError } from "@fixthisplz/schema";
import schema from "@fixthisplz/schema/report.schema.json" with { type: "json" };

// Validate contexts with the validator of your choice, for example: new Ajv2020().compile(schema).

// On a server: refuse a description over the limit (limits count characters, not UTF-16 units).
if ([...description.trim()].length > limits.descriptionLength) {
	const body: SubmissionError = { code: errorCodes.invalid.code, message: "The description is too long." };
	return Response.json(body, { status: errorCodes.invalid.status });
}
```

## Submission protocol v1

**Request:** `POST <endpoint>` as `multipart/form-data`:

| Field | Required | Content |
|---|---|---|
| `description` | yes | What the reporter wrote, 1 to 5,000 characters (blank is refused) |
| `context` | yes | JSON of the report context (`ReportContext`), at most 64 KiB |
| `reporter_email` | no | Contact e-mail of an anonymous reporter, at most 254 characters |
| `website` | no | Honeypot: must be empty |
| `captcha_token` | no | Captcha token, when a captcha is configured |
| `screenshot` | no | JPEG file, at most 5 MiB and 40 megapixels |

**Success:** `201` with `{ "id": 42, "number": "#42" }` (`SubmissionSuccess`). `number` is what the reporter sees. A filled honeypot gets the same status with `{ "id": 0, "number": "" }`, and the report is dropped.

**Failure:** an HTTP status with `{ "code": "…", "message": "…" }` (`SubmissionError`; backends may add keys). Clients rely on the status first, and on the code only where the table says so:

| Status | Code (`errorCodes`) | Meaning |
|---|---|---|
| 403 | `fixthisplz_not_allowed` (`notAllowed`) | The reporter may not report |
| 403 | `fixthisplz_captcha_failed` (`captchaFailed`) | The captcha check failed |
| 404 | `fixthisplz_disabled` (`disabled`) | Reporting is switched off |
| 413 | `fixthisplz_too_large` (`tooLarge`) | The payload is too large |
| 422 | `fixthisplz_invalid`, `fixthisplz_invalid_context`, `fixthisplz_bad_type`, `fixthisplz_upload_failed` | Invalid field. **`message` is shown to the reporter**, so it must be human-readable and translated |
| 429 | `fixthisplz_rate_limited` (`rateLimited`) | Rate limited |
| 500 | `fixthisplz_store_failed`, `fixthisplz_save_failed` | The server could not store the report |
| 503 | `fixthisplz_captcha_unavailable` (`captchaUnavailable`) | The captcha provider is unavailable |

## Report context v1

Snake_case JSON with a closed list of keys; see the descriptions in [`report.schema.json`](report.schema.json). Every text is redacted in the browser before sending, and again on the server.

`schema_version` (always `1`), `widget_version`, `url`, `title`, `locale`, `timezone`, `user_agent`, `viewport`, `element` (or `null` for the whole page), `console`, `network`, and the optional `capture` and `metadata` (a flat map of host strings: at most 20 keys, 64 characters per key, 500 per value).

## Licence

[MIT](LICENSE)
