# Catalogue: `@fixthisplz/widget`

See the [root catalogue](../../CATALOGUE.md) for the format and the rules.

The package started as the TypeScript port of the WordPress plugin's visitor-side code (plugin 1.2.0, step 3 of the V0 spec); step 4 replaced its WordPress assumptions with the public API below; step 5 moved the whole UI into the shadow root of a `<fixthisplz-widget>` element, with theming; step 6 added the CDN build and the size budgets.

## Public entry (`src/index.ts`)

Importing the package has no side effects and does not touch `window` or `document` (SSR-safe).

| Name | Location | What it does | When to use (or not) |
|---|---|---|---|
| `FixThisPlz.init(options)`, `FixThisPlz.open()`, `FixThisPlz.destroy()` | `src/fixthisplz.ts` | Starts the widget (validated options), starts a report, undoes `init()` | The only runtime export. One instance per page: a second `init()` throws until `destroy()` |
| `FixThisPlzOptions`, `EndpointOptions`, `CallbackOptions` | `src/options.ts` | `init()` options: exactly one of `endpoint` or `onSubmit` | Type the host's options |
| `MaskingOptions` | `src/options.ts` | The `masking` option's object form: `{ keys? }`, the words matched against query parameter names | Type the local masking rule; `masking: false` masks nothing |
| `ButtonOptions`, `ButtonPosition`, `ButtonIcon`, `DialogOptions`, `DialogTheme`, `ExportFormat`, `CollectOptions`, `CaptchaOptions`, `CaptchaProvider` | `src/options.ts` | Parts of the options | |
| `Submission`, `SubmitResult` | `src/options.ts` | What `onSubmit` receives (`context` is the schema's `ReportContext`) and returns | Type an `onSubmit` callback |
| `MessageKey`, `Messages` | `src/lib/i18n.ts` | Label keys; the `messages` option | Type label overrides |

## Loading layers (spec 6.3)

| Name | Location | What it does | When to use (or not) |
|---|---|---|---|
| `startLoader(config)`, `Loader`, `collectDiagnostics(config)`, `Diagnostics` | `src/loader.ts` → entry chunk `dist/index.js` | Adds the `<fixthisplz-widget>` host (never defined as a custom element: no global left behind; open shadow root, `data-fixthisplz-ui`, `data-theme` from `theme`) with the button, `import()`s `hub-settings` first when `settingsUrl` is set (no button and `open()` queued until it answers), and the reporter on the first open; `collectDiagnostics()` fills the console and network buffers with raw values (skipping the endpoint and internal fetches) and returns `restore()`; `stop()` undoes both and removes the host. A mount that throws restores the patches first | Called by `init()`. Keep it small: everything else loads on demand |
| `readHub(config, settingsUrl)`, `Hub`, `WidgetActions`, `withHub(config, settings)`, `appearanceCss(appearance)` | `src/hub-settings.ts` → chunk `hub-settings-*.js` | Reads the settings once (`readSettings`); `withHub` gives the page's options precedence, the hub filling in what is unset (its masking wins); `appearanceCss` turns the parsed appearance into a `:host` rule of `--ftp-*` properties with black or white text colours; `Hub.start(ui, {open, show})` applies it, shows the button per display mode, handles the review link (`?<linkName>`, `#<linkName>`, removed with `history.replaceState` before `open()`) and the `reveal` memory (`localStorage["fixthisplz:reveal:<publicKey>"]`) | Loaded by the loader only with `settingsUrl`. Never put a hub value in CSS or HTML without `parseWidgetSettings` |
| `builtInIcon(name)`, `ICON_PATHS` | `src/icons.ts` → chunk `icons-*.js` | The `<svg>` of a built-in button icon (`bug`, `chat`, `flag`, `question`, `megaphone`; original 24×24 stroke drawings), built with DOM calls; their path data by name, which the hub's `WidgetIcon` draws too | Loaded by the loader's `addIcon()` when `button.icon` names one; `fixthisplz`, the default, is in the entry. A new icon needs its name in the schema's `BUTTON_ICONS` |
| `open({config, language, diagnostics, ui})`, `close()` | `src/reporter.ts` → chunk `reporter-*.js` | Starts the inspect → dialog flow in the shadow root `ui` (one flow at a time); ends it at once, focus back on the button | Called by the loader |
| `editScreenshot({t, ui, original, shapes, signal})` | `src/lib/annotate-editor.ts` → chunk `annotate-editor-*.js` | Opens the editor; resolves to the shapes and the annotated JPEG, or `null` (cancelled or aborted) | Loaded by `shot-controller.ts` on the first click on Annotate |
| `captureVisible({mask, sensitiveSelectors})` | `src/lib/capture.ts` → chunk `capture-*.js` | Page reconstruction with `modern-screenshot` (dependency, imported lazily) | Loaded by `takeScreenshot()` when the real capture is not used |
| `renderShapes(original, shapes)` | `src/lib/annotate-render.ts` → chunk `annotate-render-*.js` | The screenshot with shapes burnt in, drawn as the editor draws them (`drawShapes()`), as a JPEG | Loaded by `shot-controller.ts` when a capture has a marker. Shapes on an image outside the editor go through it |

## Builds and budgets

| Name | Location | What it does | When to use (or not) |
|---|---|---|---|
| `svgText`, `compactPath(d)` | `tsup.config.ts` | Loads SVG files as text without title, ids, role, aria-label, xmlns, width and height, with integer M/L/Z paths made relative (lossless) | Every `.svg` import of the builds (Vitest loads them raw) |
| `dist/` | `tsup.config.ts` (first config) | Readable ESM for npm; `modern-screenshot` and `@fixthisplz/schema` stay imports | What bundlers and the WordPress plugin use |
| `dist/cdn/` | `tsup.config.ts` (second config) | The same chunks minified, dependencies bundled (`modern-screenshot` gets a chunk of its own) | `<script type="module">` from a CDN (README "From a CDN") |
| `.size-limit.js` | package root | Gzip budget per loading layer: the layer's chunk plus the shared chunks it adds; entry ≤ 10 kB | `pnpm size`. A new layer (dynamic `import()`) gets a budget here |

## Options and translations

| Name | Location | What it does | When to use (or not) |
|---|---|---|---|
| `resolveOptions(input, baseUrl)`, `WidgetConfig`, `SubmitTarget` | `src/options.ts` | Validates `init()` options (a `TypeError` naming the option), fills the defaults (except where the hub may fill in: `button.*` and `theme` stay undefined when unset) (`masking`: `DEFAULT_MASKING` of the schema, keys checked with `normalizeMaskedParam`) and makes `endpoint` and `settingsUrl` absolute against `baseUrl` | The only place options are read from the host. `init()` passes `document.baseURI` |
| `CAPTCHA_PROVIDERS` | `src/options.ts` | Allowed values | Validation and types; never repeat the list. Button positions, icon names and themes are the schema's `BUTTON_POSITIONS`, `BUTTON_ICONS` and `DIALOG_THEMES` |
| `loaderMessages`, `resolveLanguage(locale)`, `translator(catalogs, language, overrides)`, `Catalogs` | `src/lib/i18n.ts` (entry) | Button labels; locale option → `<html lang>` → `navigator.language` → `en`; lookup with per-key English fallback and host overrides | Every label goes through a `translator()` |
| `catalogs` | `src/lib/messages.ts` (reporter chunk) | Every label in English and French (the plugin's wording) | A new label gets an English and a French entry here (or in `loaderMessages` if the button shows it) |
| `__WIDGET_VERSION__` | `src/env.d.ts`, set by tsup and Vitest `define` | The package version, sent as `widget_version` | Never hard-code the version |

## Shared state

| Name | Location | What it does | When to use (or not) |
|---|---|---|---|
| `fixThisPlzInternal: true` (`InternalRequestInit`) | `src/lib/capture-fonts.ts` | Marks the capture's own fetches so the loader does not log them | Every fetch made by the widget for itself (the capture, `readSettings()`) |
| `RAW_MAX`, `cut(s)` | `src/loader.ts` (entry) | The buffers keep console messages and request URLs raw (absolute), at most 4,096 code points, without the trailing piece a cut would split | The masking rule is applied when the report is built, never at capture time |

## Masking

The rules live in `@fixthisplz/schema` (`maskText`, `maskUrl`, `truncate`, `DEFAULT_MASKING`, `normalizeMaskedParam`, `parseWidgetSettings`: see its catalogue), shared with the hub, which masks again on reception. The widget's former `lib/redact.ts` mirrored the WordPress plugin's `Redactor.php`; the plugin (1.2.0, frozen) keeps masking every query value, in the browser and on the server, until its next version, while the widget masks only the listed parameters.

| Name | Location | What it does | When to use (or not) |
|---|---|---|---|
| `readSettings(settingsUrl)`, `SETTINGS_TIMEOUT_MS` | `src/lib/settings.ts` (hub-settings chunk) | The hub's answer at `settingsUrl` (credentials omitted, internal fetch, 3 s timeout, checked by `parseWidgetSettings`); `{}` on any failure. Never rejects, no cache of its own (the hub's `max-age` is the cache) | Called once per page by `readHub()`; the reporter and the dialog use the merged `config.masking`, never a fetch of their own |

## Shared utilities

| Name | Location | What it does | When to use (or not) |
|---|---|---|---|
| `make(tag, props, children)` | `src/lib/dom.ts` | Creates an element; `text`, `class`, boolean and attribute props | All DOM building |
| `Translate` | `src/lib/dom.ts` | `t(key)`, typed by `MessageKey` | Every UI string |
| `UI_ATTR` | `src/lib/dom.ts` | `data-fixthisplz-ui`: marks widget UI so it is excluded from capture and inspection | On the host element (the capture and the masking skip it with its shadow root) and on every root element inside it (`closest()` stops at the shadow boundary) |
| `activeElementOf(node)` | `src/lib/dom.ts` | The focused element of `node`'s tree: the shadow root's `activeElement` (null when the focus is elsewhere) | Never `document.activeElement` inside the UI: it is the host element |
| `fromOwnUi(event)` | `src/lib/dom.ts` | True when the event's composed path crosses an element marked `UI_ATTR` | Document listeners: their `event.target` is retargeted to the host. For the real target, `event.composedPath()[0]` (the picker does so for page components) |
| `adoptStyles(ui, css)` | `src/lib/styles.ts` (entry) | Adds a constructed stylesheet to the shadow root once (one `CSSStyleSheet` per CSS text) | Each chunk adopts its own CSS when it shows UI; no `<style>` elements (CSP) |
| `withTimeout(promise, ms, error)` | `src/lib/async.ts` | Rejects with `error()` after `ms` and always clears the timer | Every timed wait |
| `timeoutSignal(ms)` | `src/lib/async.ts` | An `AbortSignal` aborted with a `TimeoutError` after `ms`, like `AbortSignal.timeout` (missing before Chrome 103) | Every timed `fetch` of the widget; never `AbortSignal.timeout` |
| `isEditable`, `sensitiveList`, `matchesAny`, `closestAny`, `FIELD_TAGS`, `KEEP_VALUE_TYPES`, `MASK_FILL` | `src/lib/sensitive.ts` | Rules for typed fields and sensitive areas | Masking and element description |
| `trapFocus`, `focusables`, `wrapTarget`, `isProviderFocus` | `src/lib/focus-trap.ts` | Modal focus trap that tolerates captcha iframes; works inside the shadow root | Any modal |
| `LocalError`, `serverMessage(status, body, t)`, `isFixable(status, body)` | `src/lib/dialog-errors.ts` | Dialog refusal (message, focus target, `offerDownloads`: the report may not get through, so the dialog offers it as files); maps a protocol v1 error (`errorCodes`) to a message, a 422 shows the server's; whether the form can fix a refusal (422, failed captcha) | Handling server errors in the UI. A refusal the visitor fixes in the form never offers downloads |
| `sendReport(target, submission, honeypot, t)` | `src/lib/submit.ts` | Posts protocol v1 multipart to the endpoint (success = `201` with JSON), or calls `onSubmit` (skipped when the honeypot is filled); resolves to the report number | The only place a report leaves the widget |
| `cssPath`, `describeElement`, `summarizeElement`, `ElementDescription` | `src/lib/element.ts` | Stable CSS path, bounded element description (masked later, by `buildDraft`), one-line summary | Element context |
| `buildDraft` (with the `masking` rule to apply), `readEnvironment`, `toMarkdown`, `toText`, `toJson`, `reportFileName`, `download`, `DESCRIPTION_MAX`, `Draft` | `src/lib/report.ts` | Report draft with the context v1 (`ReportContext`, bounded by the schema's `limits`); translated Markdown, text and JSON exports; file download | Building or exporting a report |

## Report flow

| Name | Location | What it does | When to use (or not) |
|---|---|---|---|
| `inspect({t, ui, sensitiveSelectors})`, `focusInspect()`, `cancelInspect()`, `InspectResult` | `src/lib/inspector.ts` | Element picker for mouse, touch and keyboard, its bar in the shadow root `ui`; refocus or cancel the active one | |
| `openDialog({config, t, ui, diagnostics, element, onRetakeElement, unsent, onClose})`, `UnsentText` | `src/lib/dialog.ts` | Report dialog in the shadow root `ui` (masked per `config.masking`); returns `{focus, close}`. Markup from `buildDialog()` (`src/lib/dialog-view.ts`), panel exposed as `part="dialog"`. Puts back `unsent` text; `onClose(unsent)` gets the text typed and not sent (null once sent) | The reporter keeps that text in memory for the next dialog, never in storage |
| `mountCaptcha(container, options)`, `CaptchaUnavailableError` | `src/lib/captcha.ts` | Mounts the provider widget (official script unless `scriptUrl`); returns `{getToken, reset, destroy}` | |

## Screenshot capture

| Name | Location | What it does | When to use (or not) |
|---|---|---|---|
| `takeScreenshot({method, mask, sensitiveSelectors, signal, highlight})`, `ScreenshotResult` | `src/lib/tab-capture.ts` | Single entry point: real tab capture, or page reconstruction as fallback; the result has `marker`, the `highlight` element's box in image pixels (null off screen, or when a window or screen was shared) | Call this, not the two methods below |
| `captureTab`, `selectMethod`, `shouldMask`, `withStream`, `CaptureDeniedError` | `src/lib/tab-capture.ts` | Real capture with `getDisplayMedia` | |
| `captureVisible`, `createCutFilter`, `rootShift`, `viewportTree` | `src/lib/capture.ts` | Page reconstruction with `modern-screenshot`; `viewportTree` walks open shadow roots except the widget's | |
| `encodeJpeg(canvas)`, `CaptureTooLargeError` | `src/lib/jpeg.ts` | JPEG of 5 MB or less | Every image sent |
| `createShotController(...)` | `src/lib/shot-controller.ts` | Screenshot state in the dialog (take, retake, annotate, drop); a capture with a marker starts with a rectangle around the picked element, an ordinary shape | |
| `listMaskTargets`, `measureTarget`, `scaleRects`, `measureMarker`, `scaleMarker` | `src/lib/mask-targets.ts` | Areas to mask on a real capture; the picked element's box (CSS pixels, then image pixels with a 4 px margin) | |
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

## CSS (inside the shadow root)

Each file is imported as text and adopted by its chunk with `adoptStyles()`; hosts load no CSS. Linted by Biome.

| Name | Location | What it does | When to use (or not) |
|---|---|---|---|
| `host.css` | `src/styles/host.css` (entry) | `:host` reset (`all: initial`), `[hidden]`, the capture-hide state and the floating button | Only what the entry shows |
| `reporter.css` | `src/styles/reporter.css` (reporter chunk) | Tokens (dark palette from `prefers-color-scheme` unless `:host([data-theme="light"])`, or forced by `:host([data-theme="dark"])`), controls, picker and dialog | Rules for the picker or the dialog |
| `annotate.css` | `src/styles/annotate.css` (annotate chunk) | Annotation editor | Rules for the editor (uses the tokens of `reporter.css`) |
| `--ftp-accent`, `-accent-fg`, `-button-bg`, `-button-fg`, `-button-size`, `-z-index`, `-bg`, `-fg`, `-muted`, `-border`, `-surface`, `-danger`, `-radius`, `-font` | read in `host.css` and `reporter.css` | Public theme, set by the page on `fixthisplz-widget`; six of them also by the hub's `:host` rule (`appearanceCss`), which the page's rules on the element override; defaults from the brand kit (README "Theming") | A new themable value gets a `--ftp-*` property and a README row |
| `--fixthisplz-bg`, `-fg`, `-muted`, `-border`, `-accent`, `-accent-fg`, `-danger`, `-surface`, `-backdrop`, `-ring-dark`, `-ring-light`, `-radius`, `-font` | `reporter.css`, on `.fixthisplz-ui` | Internal tokens: the public property, else the light or dark default | All UI colours. Never use raw colours |
| `--fixthisplz-button-bg`, `--fixthisplz-button-size` | `host.css`, on `#fixthisplz-button` | The button's resolved background and size | Button rules |
| `part="button"`, `part="dialog"` | `src/loader.ts`, `src/lib/dialog-view.ts` | Parts the page restyles with `::part()` | Add a part only for a clear need; document it in the README |
| `<slot name="icon">` | `src/loader.ts`, in the button | The page's own icon element; the option or default icon is its fallback content | |
| `.fixthisplz-ui` + `[data-fixthisplz-ui]` | every root element inside the shadow root | Carries the tokens, the font and the text colour | Wrap every overlay in it |
| `.fixthisplz-btn`, `-btn-primary`, `-btn-link` | `reporter.css` | Buttons | |
| `.fixthisplz-capture-hide` | `host.css` (`:host(...)`) | Hides the whole widget while the real tab capture grabs its frame | Set on the host by `tab-capture.ts` |

## Test helpers

| Name | Location | What it does | When to use (or not) |
|---|---|---|---|
| `fake<T>(value)` | `test/fake-dom.ts` | Hands a hand-made fake to code typed for the real DOM (the one cast of the tests) | Every fake passed to typed code |
| `doc`, `el(tag, attrs, children)`, `serialize(node)` | `test/fake-dom.ts` | Minimal fake DOM (no jsdom) for clone and mask tests | Tests that need a cloned tree |
| `// @vitest-environment happy-dom` | first line of `test/shadow.test.ts`, `test/fixthisplz.test.ts`, `test/hub-settings.test.ts`, `test/dialog.test.ts`, `test/inspector.test.ts`, `test/captcha.test.ts` | A real DOM (`happy-dom`, dev dependency) for shadow roots, slots, adopted stylesheets, composed paths, forms and events | Only where a hand-made fake cannot stand for the DOM (the dialog, the picker, the captcha loader, the shadow DOM). happy-dom does not retarget `event.target` and dispatches along `composedPath()`: a faked path must end with `document` and `window` |
