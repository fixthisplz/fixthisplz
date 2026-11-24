# Catalogue: `@fixthisplz/widget`

See the [root catalogue](../../CATALOGUE.md) for the format and the rules.

The package started as the TypeScript port of the WordPress plugin's visitor-side code (plugin 1.2.0, step 3 of the V0 spec); step 4 replaced its WordPress assumptions with the public API below.

## Public entry (`src/index.ts`)

Importing the package has no side effects and does not touch `window` or `document` (SSR-safe).

| Name | Location | What it does | When to use (or not) |
|---|---|---|---|
| `FixThisPlz.init(options)`, `FixThisPlz.open()`, `FixThisPlz.destroy()` | `src/fixthisplz.ts` | Starts the widget (validated options), starts a report, undoes `init()` | The only runtime export. One instance per page: a second `init()` throws until `destroy()` |
| `FixThisPlzOptions`, `EndpointOptions`, `CallbackOptions` | `src/options.ts` | `init()` options: exactly one of `endpoint` or `onSubmit` | Type the host's options |
| `ButtonOptions`, `ButtonPosition`, `DialogOptions`, `ExportFormat`, `CollectOptions`, `CaptchaOptions`, `CaptchaProvider` | `src/options.ts` | Parts of the options | |
| `Submission`, `SubmitResult` | `src/options.ts` | What `onSubmit` receives (`context` is the schema's `ReportContext`) and returns | Type an `onSubmit` callback |
| `MessageKey`, `Messages` | `src/lib/i18n.ts` | Label keys; the `messages` option | Type label overrides |

## Loading layers (spec 6.3)

| Name | Location | What it does | When to use (or not) |
|---|---|---|---|
| `startLoader(config)`, `Loader`, `collectDiagnostics(config)`, `Diagnostics` | `src/loader.ts` → entry chunk `dist/index.js` | Adds the button and `import()`s the reporter on the first open; `collectDiagnostics()` fills the console and network buffers (skipping the endpoint) and returns `restore()`; `stop()` undoes both | Called by `init()`. Keep it small: everything else loads on demand |
| `open({config, language, diagnostics})`, `close()` | `src/reporter.ts` → chunk `reporter-*.js` | Starts the inspect → dialog flow (one flow at a time); ends it at once | Called by the loader |
| `editScreenshot({t, original, shapes, signal})` | `src/lib/annotate-editor.ts` → chunk `annotate-editor-*.js` | Opens the editor; resolves to the shapes and the annotated JPEG, or `null` (cancelled or aborted) | Loaded by `shot-controller.ts` on the first click on Annotate |
| `captureVisible({mask, sensitiveSelectors})` | `src/lib/capture.ts` → chunk `capture-*.js` | Page reconstruction with `modern-screenshot` (dependency, imported lazily) | Loaded by `takeScreenshot()` when the real capture is not used |

## Options and translations

| Name | Location | What it does | When to use (or not) |
|---|---|---|---|
| `resolveOptions(input, baseUrl)`, `WidgetConfig`, `SubmitTarget` | `src/options.ts` | Validates `init()` options (a `TypeError` naming the option), fills the defaults and makes `endpoint` absolute against `baseUrl` | The only place options are read from the host. `init()` passes `document.baseURI` |
| `BUTTON_POSITIONS`, `CAPTCHA_PROVIDERS` | `src/options.ts` | Allowed values | Validation and types; never repeat the lists |
| `loaderMessages`, `resolveLanguage(locale)`, `translator(catalogs, language, overrides)`, `Catalogs` | `src/lib/i18n.ts` (entry) | Button labels; locale option → `<html lang>` → `navigator.language` → `en`; lookup with per-key English fallback and host overrides | Every label goes through a `translator()` |
| `catalogs` | `src/lib/messages.ts` (reporter chunk) | Every label in English and French (the plugin's wording) | A new label gets an English and a French entry here (or in `loaderMessages` if the button shows it) |
| `__WIDGET_VERSION__` | `src/env.d.ts`, set by tsup and Vitest `define` | The package version, sent as `widget_version` | Never hard-code the version |

## Shared state

| Name | Location | What it does | When to use (or not) |
|---|---|---|---|
| `fixThisPlzInternal: true` (`InternalRequestInit`) | `src/lib/capture-fonts.ts` | Marks the capture's own fetches so the loader does not log them | Every fetch made by the widget for itself |

## Shared utilities

| Name | Location | What it does | When to use (or not) |
|---|---|---|---|
| `make(tag, props, children)` | `src/lib/dom.ts` | Creates an element; `text`, `class`, boolean and attribute props | All DOM building |
| `Translate` | `src/lib/dom.ts` | `t(key)`, typed by `MessageKey` | Every UI string |
| `UI_ATTR` | `src/lib/dom.ts` | `data-fixthisplz-ui`: marks widget UI so it is excluded from capture and inspection | Put it on every widget root element |
| `withTimeout(promise, ms, error)` | `src/lib/async.ts` | Rejects with `error()` after `ms` and always clears the timer | Every timed wait |
| `truncate`, `redactText`, `redactUrl` | `src/lib/redact.ts` | Truncation that never splits a code point; redaction that fails closed. Mirrors the plugin's `Redactor.php` | Every text collected from the page. The loader keeps its own copy of the text rules (tested equal) |
| `isEditable`, `sensitiveList`, `matchesAny`, `closestAny`, `FIELD_TAGS`, `KEEP_VALUE_TYPES`, `MASK_FILL` | `src/lib/sensitive.ts` | Rules for typed fields and sensitive areas | Masking and element description |
| `trapFocus`, `focusables`, `wrapTarget`, `isProviderFocus` | `src/lib/focus-trap.ts` | Modal focus trap that tolerates captcha iframes | Any modal |
| `LocalError`, `serverMessage(status, body, t)` | `src/lib/dialog-errors.ts` | Dialog refusal; maps a protocol v1 error (`errorCodes`) to a message, a 422 shows the server's | Handling server errors in the UI |
| `sendReport(target, submission, honeypot, t)` | `src/lib/submit.ts` | Posts protocol v1 multipart to the endpoint (success = `201` with JSON), or calls `onSubmit` (skipped when the honeypot is filled); resolves to the report number | The only place a report leaves the widget |
| `cssPath`, `describeElement`, `summarizeElement`, `ElementDescription` | `src/lib/element.ts` | Stable CSS path, redacted element description, one-line summary | Element context |
| `buildDraft`, `readEnvironment`, `toMarkdown`, `toText`, `toJson`, `reportFileName`, `download`, `DESCRIPTION_MAX`, `Draft` | `src/lib/report.ts` | Report draft with the context v1 (`ReportContext`, bounded by the schema's `limits`); translated Markdown, text and JSON exports; file download | Building or exporting a report |

## Report flow

| Name | Location | What it does | When to use (or not) |
|---|---|---|---|
| `inspect({t, sensitiveSelectors})`, `focusInspect()`, `cancelInspect()`, `InspectResult` | `src/lib/inspector.ts` | Element picker for mouse, touch and keyboard; refocus or cancel the active one | |
| `openDialog({config, t, diagnostics, element, onRetakeElement, onClose})` | `src/lib/dialog.ts` | Report dialog; returns `{focus, close}`. Markup from `buildDialog()` (`src/lib/dialog-view.ts`) | |
| `mountCaptcha(container, options)`, `CaptchaUnavailableError` | `src/lib/captcha.ts` | Mounts the provider widget (official script unless `scriptUrl`); returns `{getToken, reset, destroy}` | |

## Screenshot capture

| Name | Location | What it does | When to use (or not) |
|---|---|---|---|
| `takeScreenshot({method, mask, sensitiveSelectors, signal})` | `src/lib/tab-capture.ts` | Single entry point: real tab capture, or page reconstruction as fallback | Call this, not the two methods below |
| `captureTab`, `selectMethod`, `shouldMask`, `withStream`, `CaptureDeniedError` | `src/lib/tab-capture.ts` | Real capture with `getDisplayMedia` | |
| `captureVisible`, `createCutFilter`, `rootShift` | `src/lib/capture.ts` | Page reconstruction with `modern-screenshot` | |
| `encodeJpeg(canvas)`, `CaptureTooLargeError` | `src/lib/jpeg.ts` | JPEG of 5 MB or less | Every image sent |
| `createShotController(...)` | `src/lib/shot-controller.ts` | Screenshot state in the dialog (take, retake, annotate, drop) | |
| `listMaskTargets`, `measureTarget`, `scaleRects` | `src/lib/mask-targets.ts` | Areas to mask on a real capture | |
| `cloneMasker`, `important` | `src/lib/clone-mask.ts` | Masking on the reconstructed clone; inline `!important` style | |
| `createPseudoRepair` | `src/lib/pseudo-repair.ts` | Fixes `::before`/`::after` in the clone | |
| `addFamilies`, `crossOriginSheets`, `embedCrossOriginFonts` | `src/lib/capture-fonts.ts` | Embeds cross-origin web fonts in the reconstruction | |

## Annotation editor

| Name | Location | What it does | When to use (or not) |
|---|---|---|---|
| `ANNOTATION_COLOR`, `colorOf`, `SIZES`, `DEFAULT_SIZE`, `sizeOf`, `withStrokeSize`, `within`, `normalizeRect`, `inBox`, `distanceToSegment`, `boxHandles` | `src/lib/annotate-common.ts` | Shared geometry and defaults. `within(v, min, max)` is the clamp helper | Before writing any geometry or clamp helper |
| `SHAPES`, `Shape`, `handles`, `shapeBounds`, `isTiny`, `hitTest`, `handleAt`, `moveShape`, `moveHandle`, `recolor`, `setSize`, `replaceShape`, `deleteShape`, `startHistory`, `record`, `undo` | `src/lib/annotate-shapes.ts` | Shape registry, immutable list operations, undo history | A new shape type gets an entry in `SHAPES` |
| `RECT`, `MASK`, `ARROW`, `arrowHead`; `PEN`, `smoothPath`; `TEXT`, `makeText`, `fontFor`, `fontSizeFor`, `textPadding`, `TEXT_MAX_LENGTH` | `src/lib/annotate-boxes.ts`, `annotate-pen.ts`, `annotate-text.ts` | Shape type implementations | |
| `lineWidthFor`, `fitSize`, `toNative`, `drawShapes`, `drawSelection` | `src/lib/annotate-draw.ts` | Canvas drawing and coordinate mapping | |
| `beginDraw`, `beginSelect`, `moveGesture`, `gestureShapes`, `endGesture`, `commitText` | `src/lib/annotate-gesture.ts` | Pointer gesture state machine | |
| `buildEditorView`, `pressOnly`; `openTextField` | `src/lib/annotate-view.ts`; `src/lib/annotate-text-field.ts` | Editor markup and the inline text input | |

## CSS

| Name | Location | What it does | When to use (or not) |
|---|---|---|---|
| `front.css` | `front.css`, exported as `@fixthisplz/widget/front.css` | The plugin's front stylesheet, with the button's default look and positions added (not linted) | Load it on the page for now; it moves into the Shadow DOM in step 5 |
| `#fixthisplz-button[data-position]` | `front.css` | Button placement for each `ButtonPosition` | Set by the loader from `button.position` |
| `--fixthisplz-bg`, `-fg`, `-muted`, `-border`, `-accent`, `-accent-fg`, `-danger`, `-surface`, `-focus`, `-backdrop`, `-ring-dark`, `-ring-light`, `-radius`, `-font` | `front.css` | Design tokens, scoped to `.fixthisplz-ui` | All widget UI colors. Never use raw colors |
| `.fixthisplz-ui` + `[data-fixthisplz-ui]` | `front.css` | Root that resets the page's styles (`all:initial`) | Wrap every overlay in it |
| `.fixthisplz-btn`, `-btn-primary`, `-btn-link` | `front.css` | Buttons | |
| `.fixthisplz-capture-hide` | `front.css` | Hides the widget UI during a real capture | |

## Test helpers

| Name | Location | What it does | When to use (or not) |
|---|---|---|---|
| `fake<T>(value)` | `test/fake-dom.ts` | Hands a hand-made fake to code typed for the real DOM (the one cast of the tests) | Every fake passed to typed code |
| `doc`, `el(tag, attrs, children)`, `serialize(node)` | `test/fake-dom.ts` | Minimal fake DOM (no jsdom) for clone and mask tests | Tests that need a cloned tree |
