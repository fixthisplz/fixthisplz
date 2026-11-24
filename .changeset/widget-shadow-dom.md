---
"@fixthisplz/widget": minor
---

The widget now renders inside a `<fixthisplz-widget>` element with an open shadow root: the page's CSS can no longer break it, and its styles no longer reach the page. There is no stylesheet to load any more: `@fixthisplz/widget/front.css` is removed, and each chunk brings its own CSS as a constructed stylesheet (allowed by a `style-src` without `'unsafe-inline'`).

Theming: custom properties set on the element (`--ftp-accent`, `--ftp-button-bg`, `--ftp-button-fg`, `--ftp-button-size`, `--ftp-z-index`, and `--ftp-bg`, `--ftp-fg`, `--ftp-muted`, `--ftp-border`, `--ftp-surface`, `--ftp-danger`, `--ftp-radius`, `--ftp-font` for the dialog), and the `button` and `dialog` parts for `::part()`. The defaults now come from the FixThisPlz brand kit (purple `#6825D5` button and accent, ink text) instead of the WordPress plugin's colours. The button has an `icon` slot for an element of the page's own, such as an icon font.

**Breaking:** a page that styled `#fixthisplz-button` or the dialog's classes must move to the custom properties or to `::part()`.
