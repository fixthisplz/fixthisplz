---
"@fixthisplz/widget": minor
---

With `settingsUrl`, the widget follows the display mode and the appearance chosen in the hub. The button can be always shown, hidden, or shown only after the review link, for a number of days in the browser that opened it. The review link, `?fixthisplz` or `#fixthisplz` in a page's address, opens a report on that page even with the button hidden, and is removed from the address before the report starts. Options passed to `init()` and the page's own CSS on `fixthisplz-widget` win over the hub.

The settings are now read once when the page loads, in a small `hub-settings` chunk, instead of when a report starts, and the report reuses that answer. The button shows once the answer arrives, or after 3 seconds without one. Without `settingsUrl`, nothing changes and no request is made.

New `theme` option (`auto`, `light` or `dark`), and built-in icons for `button.icon`: `bug`, `chat`, `flag`, `question` and `megaphone`, loaded together in one small chunk only when a built-in icon is used.
