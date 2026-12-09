// Size budgets on the built chunks (spec 6.6), gzipped, run by `pnpm size` after `pnpm build`. Chunk names carry a
// content hash, so each budget is computed from the chunk graph: a loading layer (spec 6.3) costs its chunk plus the
// shared chunks it imports statically that the previous layers have not loaded yet. The entry is what every page
// pays: 10 kB at most (spec). The other layers: the size measured when the budgets were set (step 6), plus 10%; the
// element marker (and the editor, which now shares its drawing code) were measured when the marker was added. The hub
// settings layer has the 2 kB of its spec (2026-12-09 §7); the built-in icons, their size when they were added, plus 10%.

import { readdirSync, readFileSync } from "node:fs";

/** Files of a build folder that start a layer: the entry and each dynamic import() target. */
function layer(dir, name) {
	const file = readdirSync(dir).find((f) => f === `${name}.js` || f.startsWith(`${name}-`));
	if (!file) throw new Error(`.size-limit.js: no ${name} chunk in ${dir}; run pnpm build, or update the layer names`);
	return file;
}

/** The file and every chunk it imports statically (`from "./x.js"`), recursively. */
function closure(dir, file, seen = new Set()) {
	if (seen.has(file)) return seen;
	seen.add(file);
	const code = readFileSync(`${dir}/${file}`, "utf8");
	for (const [, chunk] of code.matchAll(/from\s*"\.\/([^"]+\.js)"/g)) closure(dir, chunk, seen);
	return seen;
}

/** One budget per layer, in loading order: each one counts only what is new. */
function budgets(build, dir, layers) {
	const loaded = new Set();
	return layers.map(([name, label, limit]) => {
		const files = [...closure(dir, layer(dir, name))].filter((file) => !loaded.has(file));
		for (const file of files) loaded.add(file);
		return { name: `${build}: ${label}`, path: files.map((file) => `${dir}/${file}`), gzip: true, limit };
	});
}

export default [
	...budgets("npm", "dist", [
		["index", "entry (page load)", "10 kB"],
		// Page load too, when settingsUrl is set.
		["hub-settings", "hub settings", "2 kB"],
		// When button.icon names a built-in icon other than the default.
		["icons", "built-in icons", "0.75 kB"],
		["reporter", "reporter (first open)", "27.7 kB"],
		// modern-screenshot is a dependency here, resolved and counted by the user's bundler.
		["capture", "page reconstruction", "6.1 kB"],
		// After a capture: the rectangle around the picked element, drawn with the editor's own drawing code.
		["annotate-render", "element marker", "5.4 kB"],
		["annotate-editor", "annotation editor", "6.7 kB"],
	]),
	...budgets("cdn", "dist/cdn", [
		["index", "entry (page load)", "10 kB"],
		["hub-settings", "hub settings", "2 kB"],
		["icons", "built-in icons", "0.65 kB"],
		["reporter", "reporter (first open)", "21.4 kB"],
		["capture", "page reconstruction", "4.4 kB"],
		// modern-screenshot, bundled: its own chunk, imported by the capture chunk on first use.
		["dist", "modern-screenshot", "11.2 kB"],
		["annotate-render", "element marker", "3.4 kB"],
		["annotate-editor", "annotation editor", "5.1 kB"],
	]),
];
