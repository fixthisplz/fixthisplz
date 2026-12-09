# @fixthisplz/widget

## 0.2.0

### Minor Changes

- [`75c2bcc`](https://github.com/fixthisplz/fixthisplz/commit/75c2bcc6bda7a4763c3580afa63901efc75e302f) - With `settingsUrl`, the widget follows the display mode and the appearance chosen in the hub. The button can be always shown, hidden, or shown only after the review link, for a number of days in the browser that opened it. The review link, `?fixthisplz` or `#fixthisplz` in a page's address, opens a report on that page even with the button hidden, and is removed from the address before the report starts. Options passed to `init()` and the page's own CSS on `fixthisplz-widget` win over the hub.
  
  The settings are now read once when the page loads, in a small `hub-settings` chunk, instead of when a report starts, and the report reuses that answer. The button shows once the answer arrives, or after 3 seconds without one. Without `settingsUrl`, nothing changes and no request is made.
  
  New `theme` option (`auto`, `light` or `dark`), and built-in icons for `button.icon`: `bug`, `chat`, `flag`, `question` and `megaphone`, loaded together in one small chunk only when a built-in icon is used.

### Patch Changes

- Updated dependencies [[`75c2bcc`](https://github.com/fixthisplz/fixthisplz/commit/75c2bcc6bda7a4763c3580afa63901efc75e302f)]:
  - @fixthisplz/schema@0.2.0

## 0.1.0

### Minor Changes

- [`4fd439e`](https://github.com/fixthisplz/fixthisplz/commit/4fd439e1aa672a1bbec9b9ad38145504a58324d6) - New CDN build in `dist/cdn/`: the same chunks, minified, with `modern-screenshot` and `@fixthisplz/schema` bundled in, for a plain `<script type="module">` from jsDelivr or unpkg (see the README). The entry chunk, what every page loads, is 9.0 kB gzipped in the npm build and 7.9 kB in the CDN build; CI now enforces a size budget on each loading layer. The widget is tested end to end in Chromium and Firefox.

- [`18a5bc6`](https://github.com/fixthisplz/fixthisplz/commit/18a5bc6fc874ad1f079c3589b966846a4010b865) - Public API: `FixThisPlz.init(options)`, `FixThisPlz.open()` and `FixThisPlz.destroy()`. Importing the package no longer does anything (it is safe in server-side rendering) and no longer reads `window.fixThisPlzConfig`. Reports go to an `endpoint` that speaks the submission protocol v1 (with `headers` and `credentials`) or to an `onSubmit` callback that receives the typed submission. The widget ships English and French labels, picks the language from `locale`, `<html lang>` or the browser, falls back to English per label, and lets `messages` override any label. New `button` (`position`, `label`, `icon`, or `false`), `metadata` and default captcha scripts.
  
  **Breaking against the WordPress plugin 1.2.0:** the report context is now `@fixthisplz/schema`'s context v1: it adds `schema_version` and `widget_version`, drops `plugin_version`, and moves `wp_page` to `metadata.wp_page`. `captcha_token` is only sent when there is a token, and exported files are named `bug-report-…` (`signalement-…` in French) instead of always `signalement-…`.
  
  In endpoint mode, only a `201` with a JSON body counts as stored, and a relative `endpoint` is resolved once by `init()`. In `onSubmit` mode, a submission caught by the honeypot is dropped with a silent success, as the protocol does.

- [`0b567a5`](https://github.com/fixthisplz/fixthisplz/commit/0b567a5a5fa51b3ed57a0284f1a79e4db9cb29af) - The widget now renders inside a `<fixthisplz-widget>` element with an open shadow root: the page's CSS can no longer break it, and its styles no longer reach the page. There is no stylesheet to load any more: `@fixthisplz/widget/front.css` is removed, and each chunk brings its own CSS as a constructed stylesheet (allowed by a `style-src` without `'unsafe-inline'`).
  
  Theming: custom properties set on the element (`--ftp-accent`, `--ftp-button-bg`, `--ftp-button-fg`, `--ftp-button-size`, `--ftp-z-index`, and `--ftp-bg`, `--ftp-fg`, `--ftp-muted`, `--ftp-border`, `--ftp-surface`, `--ftp-danger`, `--ftp-radius`, `--ftp-font` for the dialog), and the `button` and `dialog` parts for `::part()`. The defaults now come from the FixThisPlz brand kit (purple `#6825D5` button and accent, ink text) instead of the WordPress plugin's colours. The button has an `icon` slot for an element of the page's own, such as an icon font.
  
  **Breaking:** a page that styled `#fixthisplz-button` or the dialog's classes must move to the custom properties or to `::part()`.

- [`bc88f63`](https://github.com/fixthisplz/fixthisplz/commit/bc88f638bf673ae3e745240f59bb3e960d44bcda) - First version of `@fixthisplz/widget`: the WordPress plugin's visitor-side code (button, element picker, report dialog, screenshot, annotation editor, automatic context) ported to TypeScript, unchanged in behaviour, with lazy chunks for the reporter, the annotation editor and the page reconstruction. It still reads `window.fixThisPlzConfig`; the public API comes next.

### Patch Changes

- Updated dependencies [[`732b446`](https://github.com/fixthisplz/fixthisplz/commit/732b4463a0559f9dfde9831e18328fd8ad27b651)]:
  - @fixthisplz/schema@0.1.0
