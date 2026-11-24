#!/usr/bin/env node
// Checks that every package has a CATALOGUE.md, linked from the root CATALOGUE.md,
// that lists every name exported from the package entry (src/index.ts).
// Usage: node scripts/check-catalogue.mjs (from the repository root)

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ENTRY = "src/index.ts";

/**
 * @param {string} root Repository root.
 * @returns {{ packages: string[], exportCount: number, problems: string[] }}
 */
export function checkCatalogue(root) {
	const packagesDir = join(root, "packages");
	const packages = existsSync(packagesDir)
		? readdirSync(packagesDir)
				.filter((name) => existsSync(join(packagesDir, name, "package.json")))
				.sort()
		: [];
	const rootCatalogue = readFileSync(join(root, "CATALOGUE.md"), "utf8");
	const problems = [];
	let exportCount = 0;

	for (const name of packages) {
		const report = (message) => problems.push(`packages/${name}: ${message}`);
		const catalogueRef = `packages/${name}/CATALOGUE.md`;
		const cataloguePath = join(root, catalogueRef);
		const catalogue = existsSync(cataloguePath) ? readFileSync(cataloguePath, "utf8") : null;

		if (catalogue === null) report(`missing ${catalogueRef}`);
		if (!rootCatalogue.includes(catalogueRef)) report(`the root CATALOGUE.md does not mention ${catalogueRef}`);
		if (catalogue === null) continue;

		const packageDir = join(packagesDir, name);
		if (!existsSync(join(packageDir, ENTRY))) {
			report(`missing entry ${ENTRY}`);
			continue;
		}

		const names = collectExports(packageDir, join(packageDir, ENTRY), true, report);
		exportCount += names.length;
		for (const exported of names) {
			if (!isCatalogued(catalogue, exported)) report(`\`${exported}\` is exported but missing from ${catalogueRef}`);
		}
	}

	return { packages, exportCount, problems };
}

/** A name counts as catalogued when a code span starts with it: `name`, `name()`, `name.method`. */
function isCatalogued(catalogue, name) {
	return new RegExp(`\`${name.replaceAll("$", "\\$")}\\b`).test(catalogue);
}

/** Exported names of a module, following relative `export * from` one level deep. */
function collectExports(packageDir, file, followStars, report) {
	const source = readFileSync(file, "utf8")
		.replace(/\/\*[\s\S]*?\*\//g, "")
		.replace(/\/\/.*$/gm, "");
	const names = [];

	const declaration =
		/^\s*export\s+(?:declare\s+)?(?:async\s+)?(?:abstract\s+)?(?:const\s+enum|function\*?|const|let|var|class|type|interface|enum|namespace)\s+([\w$]+)/gm;
	for (const match of source.matchAll(declaration)) names.push(match[1]);

	for (const match of source.matchAll(/^\s*export\s+(?:type\s+)?\{([^}]*)\}/gm)) {
		for (const item of match[1].split(",")) {
			const parts = item.trim().split(/\s+/);
			if (parts[0] === "type") parts.shift();
			if (parts.length > 0 && parts[0] !== "") names.push(parts.at(-1));
		}
	}

	for (const match of source.matchAll(/^\s*export\s+(?:type\s+)?\*\s+(?:as\s+([\w$]+)\s+)?from\s+["']([^"']+)["']/gm)) {
		const [, namespace, specifier] = match;
		if (namespace) {
			names.push(namespace);
			continue;
		}
		const target = followStars && specifier.startsWith(".") ? resolveModule(dirname(file), specifier) : null;
		if (target) {
			names.push(...collectExports(packageDir, target, false, report));
		} else {
			const where = relative(packageDir, file).split(sep).join("/");
			report(`cannot follow \`export * from '${specifier}'\` in ${where}; list the names explicitly`);
		}
	}

	return names;
}

function resolveModule(fromDir, specifier) {
	const base = resolve(fromDir, specifier).replace(/\.js$/, "");
	return [`${base}.ts`, join(base, "index.ts")].find((candidate) => existsSync(candidate)) ?? null;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const { packages, exportCount, problems } = checkCatalogue(process.cwd());
	if (problems.length > 0) {
		console.error(
			["Catalogue check failed:", ...problems.map((p) => `  - ${p}`), "", "See CATALOGUE.md for the format."].join(
				"\n",
			),
		);
		process.exit(1);
	}
	console.log(`Catalogue check passed: ${packages.length} package(s), ${exportCount} export(s).`);
}
