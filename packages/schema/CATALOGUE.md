# Catalogue: `@fixthisplz/schema`

See the [root catalogue](../../CATALOGUE.md) for the format and the rules.

## Constants

| Name | Location | What it does | When to use (or not) |
|---|---|---|---|
| `SCHEMA_VERSION` | `src/index.ts` | Version of the report context format, `1` | Set `context.schema_version`; branch on it when reading stored contexts |
| `limits` | `src/index.ts` | Every size limit of a report (lengths, entry counts, bytes, pixels) | Bound input in the widget and check it on servers; never hard-code a limit. Tests keep it equal to the schema |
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
| `ErrorCode` | `src/index.ts` | Union of the `errorCodes` code strings | Type a known code; a backend may send others |

## Files

| Name | Location | What it does | When to use (or not) |
|---|---|---|---|
| `report.schema.json` | `report.schema.json`, exported as `@fixthisplz/schema/report.schema.json` | JSON Schema 2020-12 of the context and the protocol bodies, `$id` `https://raw.githubusercontent.com/fixthisplz/fixthisplz/main/packages/schema/report.schema.json` | Validate on a server with your own validator; edit it, never the generated types |
