---
"@fixthisplz/schema": minor
---

`WidgetSettings` gains `display` (the button's display mode, the reveal duration and the review link's name) and `appearance` (the button's position, label, built-in icon, size and colour, the accent colour, the dialog theme and the corner radius), both optional, with their defaults and bounds (`DEFAULT_DISPLAY`, `DEFAULT_APPEARANCE`, `widgetLimits`). `parseWidgetSettings()` parses each part separately: an invalid `appearance` is dropped without losing `masking`, and the other way round. `SCHEMA_VERSION` stays 1.
