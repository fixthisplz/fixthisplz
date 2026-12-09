import { readFileSync } from "node:fs";
import { defineConfig, type Options } from "tsup";

/** Path data with shorter numbers: integer polygons (M, L, Z only, as in the brand icons) become relative line-tos,
 * lossless; any other path only loses the spaces around its commands. */
function compactPath(d: string): string {
	if (!/^[MLZ\d\s,-]*$/.test(d)) return d.replace(/\s*([A-Za-z])\s*/g, "$1");
	let [x, y, startX, startY, previous] = [0, 0, 0, 0, ""];
	return d
		.replace(/([MLZ])([^MLZ]*)/g, (_, command: string, args: string) => {
			const after = previous;
			previous = command;
			if (command === "Z") {
				[x, y] = [startX, startY];
				return "z";
			}
			const [nx = 0, ny = 0] = args
				.trim()
				.split(/[\s,]+/)
				.map(Number);
			// A line-to right after another one needs no command letter (after M, a bare pair would be absolute).
			const segment = command === "M" ? `M${nx} ${ny}` : `${after === "L" ? " " : "l"}${nx - x} ${ny - y}`;
			if (command === "M") [startX, startY] = [nx, ny];
			[x, y] = [nx, ny];
			return segment;
		})
		.replace(/ -/g, "-");
}

/** SVG files as text, without what the button does not need (title, ids, role, aria-label: loader.ts addIcon() drops
 * them; xmlns, width, height: the HTML parser and host.css give them) and with compact path data. The default icon is
 * part of the entry, which has a 10 kB budget. */
const svgText: NonNullable<Options["esbuildPlugins"]>[number] = {
	name: "svg-text",
	setup(build) {
		build.onLoad({ filter: /\.svg$/ }, ({ path }) => ({
			loader: "text",
			contents: readFileSync(path, "utf8")
				.replace(/<title>[^<]*<\/title>|\s(?:id|role|aria-label|xmlns|width|height)="[^"]*"/g, "")
				.replace(/\sd="([^"]*)"/g, (_, d: string) => ` d="${compactPath(d)}"`),
		}));
	},
};

const { version } = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };

// Each dynamic import() becomes its own chunk (spec 6.3): reporter (picker, dialog, context, captcha),
// annotate-editor, capture (DOM reconstruction, which imports modern-screenshot), hub-settings (read when settingsUrl
// is set), icons (built-in button icons). Declarations come from tsc (see the build script): tsup's own `dts` needs
// the TypeScript compiler API, which TypeScript 7 no longer ships.
const common: Options = {
	entry: ["src/index.ts"],
	format: ["esm"],
	splitting: true,
	define: { __WIDGET_VERSION__: JSON.stringify(version) },
	loader: { ".css": "text" },
	esbuildPlugins: [svgText],
};

export default defineConfig([
	// npm (spec 6.5): readable ESM; bundlers minify for their users. modern-screenshot and @fixthisplz/schema stay
	// imports, resolved by the user's bundler. The CDN build has its own folder, cleaned by its own config.
	{ ...common, outDir: "dist", minify: false, clean: ["!cdn/**"] },
	// CDN (spec 6.5): minified ESM for <script type="module">, with its dependencies bundled since a page has no
	// bundler; the chunks load from the same folder.
	{ ...common, outDir: "dist/cdn", minify: true, clean: true, noExternal: ["@fixthisplz/schema", "modern-screenshot"] },
]);
