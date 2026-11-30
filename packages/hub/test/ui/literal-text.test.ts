import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { parseAst } from "vite";
import { describe, expect, it } from "vitest";

const UI = new URL("../../src/ui/", import.meta.url).pathname;
// The attributes a person reads or hears.
const READ_ATTRIBUTES = new Set(["aria-label", "aria-description", "title", "placeholder", "alt"]);
// Names that stay as they are in every language.
const ALLOWED = new Set(["FixThisPlz"]);

const sources = (folder: string, extension: RegExp): string[] =>
	readdirSync(folder, { withFileTypes: true }).flatMap((entry) =>
		entry.isDirectory()
			? sources(join(folder, entry.name), extension)
			: extension.test(entry.name)
				? [join(folder, entry.name)]
				: [],
	);
const components = (folder: string) => sources(folder, /\.tsx$/);

type Node = { type: string; [key: string]: unknown };

const isNode = (value: unknown): value is Node =>
	typeof value === "object" && value !== null && typeof (value as Node).type === "string";

/** The texts written in a component itself instead of the messages: JSX text, and read attributes given a string. */
function literalTexts(file: string): string[] {
	const found: string[] = [];
	const visit = (node: Node): void => {
		const text = node.type === "JSXText" ? String(node.value).trim() : "";
		if (/\p{L}/u.test(text) && !ALLOWED.has(text)) found.push(text);
		const { name, value } = node as { name?: Node; value?: Node };
		if (
			node.type === "JSXAttribute" &&
			READ_ATTRIBUTES.has(String(name?.name)) &&
			value?.type === "Literal" &&
			/\p{L}/u.test(String(value.value))
		) {
			found.push(`${String(name?.name)}="${String(value.value)}"`);
		}
		for (const child of Object.values(node).flat()) if (isNode(child)) visit(child);
	};
	visit(parseAst(readFileSync(file, "utf8"), { lang: "tsx" }) as unknown as Node);
	return found.map((text) => `${relative(UI, file)}: ${text}`);
}

describe("the dashboard's components", () => {
	it("take every text a person reads from the messages, so it is translated", () => {
		expect(components(UI).flatMap(literalTexts)).toEqual([]);
	});
});

describe("the dashboard's sources outside the messages", () => {
	// French puts a narrow no-break space before ":" (docs/glossary-fr.md): a label and its value go through
	// `messages.labelled()`, never a ": " written in code.
	it("never join a label and its value with a colon of their own", () => {
		const joined = sources(UI, /\.tsx?$/)
			.filter((file) => !/messages(\.fr)?\.ts$/.test(file))
			.flatMap((file) =>
				readFileSync(file, "utf8")
					.split("\n")
					// In a template literal, or between two JSX expressions.
					.filter((line) => /\$\{[^}]+\}: |\}: \{[a-z]/.test(line))
					.map((line) => `${relative(UI, file)}: ${line.trim()}`),
			);

		expect(joined).toEqual([]);
	});

	it("give the stacked tables' cell labels the French colon too", () => {
		const css = readFileSync(join(UI, "styles.css"), "utf8");

		expect(css).toMatch(/:lang\(fr\) \.team td\[data-label\]::before \{\s*content: attr\(data-label\) "\\202F: ";/);
	});
});
