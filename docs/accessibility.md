# Accessibility of the hub's dashboard

The dashboard aims at WCAG 2.2 AA (spec §9). This page lists what is checked, how, and what still needs a person with a screen reader. It says plainly what was not checked.

## Checked automatically, on every change

| Check | Where | What it covers |
|---|---|---|
| axe, tags `wcag2a`, `wcag2aa`, `wcag21aa`, `wcag22aa` | `packages/hub/e2e/a11y.spec.ts` | Every page and state of `dashboardPages()` (dialogs, menus, panels open) at 1280 px in the light and dark themes, at 390 px and at 320 px (reflow) in the light theme. Any violation fails; exceptions would be listed, with why, in its `EXCEPTIONS` array, which is empty. This includes `target-size` (targets of at least 24 px, WCAG 2.5.8) |
| Keyboard | `packages/hub/e2e/keyboard.spec.ts` | The skip link comes first and moves the focus to `main`; a dialog keeps the focus inside, closes on Escape and gives the focus back; the bell, a row's ⋮ menu and a searchable select (the assignee) by keyboard; a board card picked up, moved and put back, with the live region saying so; on a phone, the focus is never under the sticky list head |
| Board by keyboard, end to end | `packages/hub/e2e/journey.spec.ts` | A card moved to In progress with Space, Right and Enter, in Chromium and Firefox, the live region saying where it went |
| Contrast table | `packages/hub/test/ui/contrast.test.ts` | Every token pair used, in both themes: text, muted text, the accent and the state colours as text at 4.5:1 on every surface; the rail's text, the text on the accent and on the unread counts at 4.5:1; the focus ring, marks and form field edges at 3:1; the system's dark theme equal to the switch's |
| Layout | `packages/hub/e2e/responsive.spec.ts` | Every page at 390, 768 and 1280 px, in English and French, without horizontal page scroll |
| Text in the code | `packages/hub/test/ui/literal-text.test.ts`, `messages.test.ts` | No text written directly in a component; every text in both languages |

## Checklist for a manual pass

What a person checks with a screen reader and the browser's own tools. "Done here" says what was actually looked at while building step 7; the rest is for the maintainer.

| Point | How to check | Done here |
|---|---|---|
| Landmarks and headings | The rail is `aside` with its `nav`s, the screen is `main` (`#main`, the skip link's target); each screen has one `h1` in the top bar, sections below are `h2` | Yes, in the accessibility tree of Chromium (Playwright snapshots) |
| Form errors | A refused form says why in a `role="alert"` region (`FormAlert`) that is always in the page; a single refused field (an allowed address, a masked name) also gets `aria-invalid="true"` and its message through `aria-describedby`. Other forms rely on the alert alone: worth hearing whether that is clear enough | Partly: the alert regions in the component tests and the axe run; not heard with a screen reader |
| Live regions | "Saved", a board move, "Copied", a note added, the bulk bar's count are announced through `role="status"` regions that stay in the page while empty | Partly: the board's text is checked by the keyboard and journey specs; not heard with a screen reader |
| QR code and recovery codes | The QR code is an image named "QR code of the secret for the authenticator app", with the key as text beside it and an `otpauth://` link; the recovery codes are a named list, copyable and downloadable | Yes in the accessibility tree; not heard |
| The code field | `autocomplete="one-time-code"`, `inputmode="numeric"`, focused when the step shows | Yes (`keys-2fa.spec.ts`, `pages.ts`) |
| Zoom 200 % and 400 % | Browser zoom on the inbox, a report, the board and a settings section: nothing cut, no sideways page scroll (400 % at 1280 px is the 320 px reflow width, which axe and the layout check cover) | 320 px only, automatically; zoom itself not tried by hand |
| Text spacing (WCAG 1.4.12) | Apply line height 1.5, paragraph spacing 2, letter spacing 0.12 and word spacing 0.16 (a bookmarklet), and check that no text is cut or overlaps | Not done |
| Reduced motion | With "reduce motion" on, the board's tilted card and transitions stop | Not done by hand |
| Forced colours | Windows High Contrast: checkboxes, radios and the date field fall back to the system's controls | Not done (no Windows display here) |

## Screen readers

None of these could be run where step 7 was built (a Linux container without a screen reader, under WSL), so none is claimed.

| Reader | Browser | Status |
|---|---|---|
| NVDA | Firefox, on Windows | Not done: for the maintainer, on the Windows host |
| Orca | Firefox, on Linux | Not done: Orca is not installed under WSLg here |
| VoiceOver | Safari, on macOS | Not done: needs a Mac |

A pass goes through: signing in (with a two-factor code), the inbox and opening a report, triaging it (status, priority, assignee, a note), the board (moving a card by keyboard), creating a project and an API key, turning two-factor on, and one settings section. Write what was heard and what went wrong in the table below, with the date and versions.

| Date | Reader, browser, versions | Findings |
|---|---|---|
| | | |
