# Catalogue: `@fixthisplz/schema`

See the [root catalogue](../../CATALOGUE.md) for the format and the rules.

## Constants

| Name | Location | What it does | When to use (or not) |
|---|---|---|---|
| `SCHEMA_VERSION` | `src/index.ts` | Version of the report context format, `1` | Set `context.schema_version`; branch on it when reading stored contexts |
| `limits` | `src/limits.ts`, exported from `src/index.ts` | Every size limit of a report (lengths, entry counts, bytes, pixels) | Bound input in the widget and check it on servers; never hard-code a limit. Tests keep it equal to the schema |
| `DEFAULT_MASKED_PARAMS`, `DEFAULT_MASKING` | `src/masking.ts` | The suggested words (`token`, `key`, `secret`, `password`, `session`, `auth`, `code`, `email`); masking enabled with them | The default of the widget's `masking` option, of the hub's new projects, and the widget's fallback when the hub cannot be read |
| `errorCodes` | `src/index.ts` | Protocol v1 error codes, each with its HTTP status | Build or map error responses; clients branch on the status first |

## Types

Generated from `report.schema.json` into `src/report.generated.ts` by `pnpm generate` (not committed, never edited by hand).

| Name | Location | What it does | When to use (or not) |
|---|---|---|---|
| `ReportContext` | `report.schema.json` (root) | The report context v1 sent as the `context` field | Build or read a context |
| `ReportElement` | `report.schema.json#/$defs/ReportElement` | The picked element, without any field value | Part of `ReportContext` |
| `ElementRect` | `report.schema.json#/$defs/ElementRect` | Integer bounding box of the picked element | Part of `ReportElement` |
| `ConsoleEntry` | `report.schema.json#/$defs/ConsoleEntry` | One console error or warning | Part of `ReportContext` |
| `NetworkEntry` | `report.schema.json#/$defs/NetworkEntry` | One failed request | Part of `ReportContext` |
| `ReportCapture` | `report.schema.json#/$defs/ReportCapture` | How the screenshot was made (`tab` or `dom`, masked or not) | Only with a screenshot |
| `ReportMetadata` | `report.schema.json#/$defs/ReportMetadata` | Flat map of host-supplied strings | Host data such as `wp_page`; not for anything the widget collects |
| `SubmissionFields` | `report.schema.json#/$defs/SubmissionFields` | Text fields of the multipart submission | Build or read a submission (the `screenshot` file part is described, not typed) |
| `SubmissionSuccess` | `report.schema.json#/$defs/SubmissionSuccess` | Body of the `201` answer | Read or send a success |
| `SubmissionError` | `report.schema.json#/$defs/SubmissionError` | Body of a refused submission | Read or send an error |
| `MaskingSettings` | `report.schema.json#/$defs/MaskingSettings` | `{ enabled, keys }`: a site's masking setting | The widget's resolved rule, a hub project's setting |
| `WidgetSettings` | `report.schema.json#/$defs/WidgetSettings` | `{ masking }`: body of the optional widget settings answer | Send or read the settings answer |
| `ErrorCode` | `src/index.ts` | Union of the `errorCodes` code strings | Type a known code; a backend may send others |

## Masking rules

One place for both sides: the widget masks with them before sending, a server masks again on reception. They started as the port of the WordPress plugin's `Redactor.php`; the frozen plugin still masks every query value.

| Name | Location | What it does | When to use (or not) |
|---|---|---|---|
| `maskText(value, max, masking)` | `src/masking.ts` | A free text masked, then truncated: each embedded absolute URL rewritten like `maskUrl` (credentials and fragment dropped, listed values masked, nested ones too; host kept as written), then Bearer tokens, JWTs, e-mail addresses, 32+ token runs. Disabled: lone surrogates only. Fails closed | Every text collected from a page |
| `maskUrl(value, max, masking)` | `src/masking.ts` | A URL masked, then truncated: scheme and host required, credentials and fragment dropped, listed parameter values become `…`, others decoded and kept (a readable value that holds pairs of its own (a return URL in `next=`, `redirect_uri=`, `state=`…) has its listed values masked too, at any depth up to 4 (deeper: the whole value)); a decoded name keeps `% & = #` encoded, a decoded path `% ? #`. Disabled: the URL as given, without control characters | Every URL collected from a page |
| `maskContext(context, masking)` | `src/masking.ts` | A `ReportContext` with `maskText`/`maskUrl` applied again to every field the widget masks, bounded by `limits`; metadata and capture untouched; idempotent | A server, on reception, with the project's setting |
| `isMaskedParam(name, keys)` | `src/masking.ts` | Whether a query parameter is sensitive: its name, decoded as it is written out (control characters and spaces dropped), lowercased, contains one of the words | Inside the rules; a UI that previews the rule |
| `normalizeMaskedParam(name)` | `src/masking.ts` | A word as a setting stores it (trimmed, lowercased), or null when it is empty, too long or holds whitespace or `& = # ?` | Validate every word of a setting (widget option, hub form and API) |
| `parseWidgetSettings(value)` | `src/masking.ts` | A `WidgetSettings` answer after a shape and bounds check, its words normalized; null when invalid | The widget, on the hub's answer |
| `truncate(s, max)` | `src/masking.ts` | First `max` code points, never splitting a surrogate pair | Every bound on a text |

## Files

| Name | Location | What it does | When to use (or not) |
|---|---|---|---|
| `report.schema.json` | `report.schema.json`, exported as `@fixthisplz/schema/report.schema.json` | JSON Schema 2020-12 of the context and the protocol bodies, `$id` `https://raw.githubusercontent.com/fixthisplz/fixthisplz/main/packages/schema/report.schema.json` | Validate on a server with your own validator; edit it, never the generated types |
