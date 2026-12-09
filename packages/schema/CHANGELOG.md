# @fixthisplz/schema

## 0.2.0

### Minor Changes

- [`75c2bcc`](https://github.com/fixthisplz/fixthisplz/commit/75c2bcc6bda7a4763c3580afa63901efc75e302f) - `WidgetSettings` gains `display` (the button's display mode, the reveal duration and the review link's name) and `appearance` (the button's position, label, built-in icon, size and colour, the accent colour, the dialog theme and the corner radius), both optional, with their defaults and bounds (`DEFAULT_DISPLAY`, `DEFAULT_APPEARANCE`, `widgetLimits`). `parseWidgetSettings()` parses each part separately: an invalid `appearance` is dropped without losing `masking`, and the other way round. `SCHEMA_VERSION` stays 1.

## 0.1.0

### Minor Changes

- [`732b446`](https://github.com/fixthisplz/fixthisplz/commit/732b4463a0559f9dfde9831e18328fd8ad27b651) - First release of `@fixthisplz/schema`: the report context v1 and the submission protocol v1 as a JSON Schema 2020-12 (`report.schema.json`), with generated TypeScript types, `limits`, `errorCodes` and `SCHEMA_VERSION`.
