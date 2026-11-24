---
"@fixthisplz/widget": minor
---

New CDN build in `dist/cdn/`: the same chunks, minified, with `modern-screenshot` and `@fixthisplz/schema` bundled in, for a plain `<script type="module">` from jsDelivr or unpkg (see the README). The entry chunk, what every page loads, is 9.0 kB gzipped in the npm build and 7.9 kB in the CDN build; CI now enforces a size budget on each loading layer. The widget is tested end to end in Chromium and Firefox.
