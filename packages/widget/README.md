# @fixthisplz/widget

The [FixThisPlz](https://github.com/fixthisplz/fixthisplz) reporting widget: a button, an element picker, a report form, an optional screenshot with annotation, and the technical context collected automatically.

> **Work in progress.** This is the TypeScript port of the WordPress plugin's visitor-side code, unchanged in behaviour: it still reads `window.fixThisPlzConfig` and posts to the plugin's REST route. The public API (`FixThisPlz.init()`, an endpoint or an `onSubmit` callback) arrives in step 4 of the [V0 design](../../docs/specs/2026-11-24-v0-extract-design.md). Do not use it on a site yet.

## What is inside

- **ESM, not minified**, split into chunks loaded on demand: the entry (loader and button), the reporter (picker and dialog), the annotation editor, and the page reconstruction (which imports [`modern-screenshot`](https://github.com/qq15725/modern-screenshot)).
- `front.css`, the widget's stylesheet (`@fixthisplz/widget/front.css`).

See [`CATALOGUE.md`](CATALOGUE.md) for the modules.

## Licence

[MIT](LICENSE)
