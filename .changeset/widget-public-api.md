---
"@fixthisplz/widget": minor
---

Public API: `FixThisPlz.init(options)`, `FixThisPlz.open()` and `FixThisPlz.destroy()`. Importing the package no longer does anything (it is safe in server-side rendering) and no longer reads `window.fixThisPlzConfig`. Reports go to an `endpoint` that speaks the submission protocol v1 (with `headers` and `credentials`) or to an `onSubmit` callback that receives the typed submission. The widget ships English and French labels, picks the language from `locale`, `<html lang>` or the browser, falls back to English per label, and lets `messages` override any label. New `button` (`position`, `label`, `icon`, or `false`), `metadata` and default captcha scripts.

**Breaking against the WordPress plugin 1.2.0:** the report context is now `@fixthisplz/schema`'s context v1: it adds `schema_version` and `widget_version`, drops `plugin_version`, and moves `wp_page` to `metadata.wp_page`. `captcha_token` is only sent when there is a token, and exported files are named `bug-report-…` (`signalement-…` in French) instead of always `signalement-…`.

In endpoint mode, only a `201` with a JSON body counts as stored, and a relative `endpoint` is resolved once by `init()`. In `onSubmit` mode, a submission caught by the honeypot is dropped with a silent success, as the protocol does.
