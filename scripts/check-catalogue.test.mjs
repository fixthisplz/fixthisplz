import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { checkCatalogue } from "./check-catalogue.mjs";

const script = join(dirname(fileURLToPath(import.meta.url)), "check-catalogue.mjs");

let root;

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "ftp-catalogue-"));
});

afterEach(() => {
	rmSync(root, { recursive: true, force: true });
});

function write(path, content) {
	const file = join(root, path);
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, content);
}

/** A package that passes every check, so each test breaks exactly one thing. */
function addPackage(name, { index, catalogue } = {}) {
	write(`packages/${name}/package.json`, JSON.stringify({ name: `@fixthisplz/${name}` }));
	write(`packages/${name}/src/index.ts`, index ?? "export function greet() {}\n");
	if (catalogue !== null) {
		write(`packages/${name}/CATALOGUE.md`, catalogue ?? "| `greet` | src/index.ts | Says hello | Always |\n");
	}
}

function rootCatalogue(...names) {
	write("CATALOGUE.md", names.map((name) => `- \`packages/${name}/CATALOGUE.md\`\n`).join(""));
}

describe("checkCatalogue", () => {
	test("passes when there are no packages", () => {
		rootCatalogue();
		expect(checkCatalogue(root)).toEqual({ packages: [], exportCount: 0, problems: [] });
	});

	test("passes when every package and export is catalogued", () => {
		addPackage("schema");
		rootCatalogue("schema");
		expect(checkCatalogue(root)).toEqual({ packages: ["schema"], exportCount: 1, problems: [] });
	});

	test("reports a package without a CATALOGUE.md", () => {
		addPackage("schema", { catalogue: null });
		rootCatalogue("schema");
		expect(checkCatalogue(root).problems).toEqual(["packages/schema: missing packages/schema/CATALOGUE.md"]);
	});

	test("reports a package catalogue not linked from the root CATALOGUE.md", () => {
		addPackage("schema");
		rootCatalogue();
		expect(checkCatalogue(root).problems).toEqual([
			"packages/schema: the root CATALOGUE.md does not mention packages/schema/CATALOGUE.md",
		]);
	});

	test("reports exports missing from the package catalogue", () => {
		addPackage("schema", {
			index: [
				"export function greet() {}",
				"export const limits = {};",
				"export class Widget {}",
				"export interface Report {}",
				"export enum Level { Low }",
				"// export const commented = 1;",
			].join("\n"),
		});
		rootCatalogue("schema");
		expect(checkCatalogue(root).problems).toEqual([
			"packages/schema: `limits` is exported but missing from packages/schema/CATALOGUE.md",
			"packages/schema: `Widget` is exported but missing from packages/schema/CATALOGUE.md",
			"packages/schema: `Report` is exported but missing from packages/schema/CATALOGUE.md",
			"packages/schema: `Level` is exported but missing from packages/schema/CATALOGUE.md",
		]);
	});

	test("does not accept a name that only appears in prose", () => {
		addPackage("schema", { index: "export const limits = {};\n", catalogue: "The limits are documented elsewhere.\n" });
		rootCatalogue("schema");
		expect(checkCatalogue(root).problems).toHaveLength(1);
	});

	test("uses the exported name of `export { a as b }`", () => {
		addPackage("schema", {
			index: "const a = 1;\nconst c = 2;\nexport {\n\ta as b,\n\tc,\n};\n",
			catalogue: "| `b` | | | |\n| `c` | | | |\n",
		});
		rootCatalogue("schema");
		expect(checkCatalogue(root)).toMatchObject({ exportCount: 2, problems: [] });
	});

	test("checks `export type` names, including re-exports", () => {
		addPackage("schema", {
			index: "export type Level = 'low';\nexport type { Report, Context as ReportContext } from './types';\n",
			catalogue: "| `Level` | | | |\n| `Report` | | | |\n",
		});
		rootCatalogue("schema");
		expect(checkCatalogue(root).problems).toEqual([
			"packages/schema: `ReportContext` is exported but missing from packages/schema/CATALOGUE.md",
		]);
	});

	test("follows `export * from` a relative module", () => {
		addPackage("schema", {
			index: "export * from './limits.js';\nexport * as protocol from './protocol';\n",
			catalogue: "| `MAX_DESCRIPTION` | | | |\n| `protocol` | | | |\n",
		});
		write("packages/schema/src/limits.ts", "export const MAX_DESCRIPTION = 5000;\nexport const MAX_CONTEXT = 65536;\n");
		rootCatalogue("schema");
		expect(checkCatalogue(root).problems).toEqual([
			"packages/schema: `MAX_CONTEXT` is exported but missing from packages/schema/CATALOGUE.md",
		]);
	});

	test("asks to list names explicitly when `export * from` cannot be followed", () => {
		addPackage("schema", { index: "export * from 'some-package';\n" });
		write("packages/schema/src/nested.ts", "export * from './deeper';\n");
		write("packages/widget/package.json", "{}");
		write("packages/widget/src/index.ts", "export * from './nested';\n");
		write("packages/widget/src/nested.ts", "export * from './deeper';\n");
		write("packages/widget/CATALOGUE.md", "");
		rootCatalogue("schema", "widget");
		expect(checkCatalogue(root).problems).toEqual([
			"packages/schema: cannot follow `export * from 'some-package'` in src/index.ts; list the names explicitly",
			"packages/widget: cannot follow `export * from './deeper'` in src/nested.ts; list the names explicitly",
		]);
	});

	test("reports a package without src/index.ts", () => {
		write("packages/schema/package.json", "{}");
		write("packages/schema/CATALOGUE.md", "");
		rootCatalogue("schema");
		expect(checkCatalogue(root).problems).toEqual(["packages/schema: missing entry src/index.ts"]);
	});
});

describe("command line", () => {
	function run() {
		return spawnSync(process.execPath, [script], { cwd: root, encoding: "utf8" });
	}

	test("exits 0 with a summary when everything is catalogued", () => {
		addPackage("schema");
		rootCatalogue("schema");
		const result = run();
		expect(result.status).toBe(0);
		expect(result.stdout).toBe("Catalogue check passed: 1 package(s), 1 export(s).\n");
	});

	test("exits 1 with the list of problems", () => {
		addPackage("schema", { catalogue: null });
		rootCatalogue();
		const result = run();
		expect(result.status).toBe(1);
		expect(result.stderr).toBe(
			[
				"Catalogue check failed:",
				"  - packages/schema: missing packages/schema/CATALOGUE.md",
				"  - packages/schema: the root CATALOGUE.md does not mention packages/schema/CATALOGUE.md",
				"",
				"See CATALOGUE.md for the format.",
				"",
			].join("\n"),
		);
	});
});
