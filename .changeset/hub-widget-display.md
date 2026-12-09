---
"@fixthisplz/hub": minor
---

New *Appearance and display* section in each project's Widget topic, with a preview. Admins choose when the button shows (always, hidden, or only after the review link) and how it looks (position, label, built-in icon, size, colours, dialog theme, corner radius), and copy a review link for each allowed address. Sites whose snippet sets `settingsUrl` follow a change within about a minute. The management API takes it as `widgetDisplay` in `PATCH /api/v1/projects/{id}`, the audit records it, and `GET …/widget-settings` sends the values that differ from the defaults.
