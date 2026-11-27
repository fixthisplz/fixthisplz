// Usage: node prune-deploy.mjs DIR
// Removes from a `pnpm deploy --prod` output (DIR) the packages its production dependencies never reach. pnpm links
// the optional peers of a dependency (React, Vitest, Drizzle Kit… for Better Auth) whenever the workspace has them,
// so the deploy carries the hub's dev tools; the hub imports none of them. Run by the Dockerfile's build stage.
import { existsSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";

const root = realpathSync(process.argv[2] ?? ".");
const store = join(root, "node_modules", ".pnpm");
const reached = new Set();

/** The folder of `name` as Node resolves it from the package in `from`: the nearest `node_modules/<name>` above. */
function resolvePackage(from, name) {
	for (let folder = from; folder !== dirname(folder); folder = dirname(folder)) {
		const candidate = join(folder, "node_modules", name);
		if (existsSync(join(candidate, "package.json"))) return candidate;
	}
	return undefined;
}

/** Marks a package and, through its dependencies and required peers, every package it may import. */
function reach(folder) {
	const real = realpathSync(folder);
	if (reached.has(real)) return;
	reached.add(real);
	const pkg = JSON.parse(readFileSync(join(real, "package.json"), "utf8"));
	const peers = Object.keys(pkg.peerDependencies ?? {}).filter((name) => !pkg.peerDependenciesMeta?.[name]?.optional);
	for (const name of [
		...Object.keys(pkg.dependencies ?? {}),
		...Object.keys(pkg.optionalDependencies ?? {}),
		...peers,
	]) {
		const found = resolvePackage(real, name);
		if (found) reach(found);
	}
}

reach(root);
let removed = 0;
for (const entry of readdirSync(store, { withFileTypes: true })) {
	if (!entry.isDirectory() || entry.name === "node_modules") continue;
	const folder = join(store, entry.name);
	if ([...reached].some((path) => path.startsWith(`${folder}/`))) continue;
	rmSync(folder, { recursive: true, force: true });
	removed++;
}
console.log(`prune-deploy: removed ${removed} packages the hub never imports`);
