import reporterCss from "../../../widget/src/styles/reporter.css?raw";

/** The colours of the widget's dialog in one theme. */
export interface WidgetPalette {
	bg: string;
	fg: string;
	muted: string;
	border: string;
	accent: string;
	"accent-fg": string;
	surface: string;
}

// The fallbacks of `--fixthisplz-<name>: var(--ftp-<name>, #hex)` in a part of the widget's stylesheet.
function fallbacks(css: string): Partial<WidgetPalette> {
	return Object.fromEntries(
		[...css.matchAll(/--fixthisplz-([a-z-]+):\s*var\(--ftp-[a-z-]+,\s*(#[0-9a-f]{3,6})\)/gi)].map(([, name, hex]) => [
			name,
			hex,
		]),
	);
}

// The first rule starting with `selector`, up to its closing brace (the tokens hold no nested block).
const rule = (selector: string) => {
	const start = reporterCss.indexOf(`${selector} {`);
	return reporterCss.slice(start, reporterCss.indexOf("}", start));
};
const light = fallbacks(rule(".fixthisplz-ui"));
const dark = fallbacks(rule(':host([data-theme="dark"]) .fixthisplz-ui'));

/**
 * The widget's light and dark dialog palettes, read from its own stylesheet (`reporter.css`) so they are written once;
 * the dark one keeps the light values it does not change (the border).
 */
export const WIDGET_PALETTES = {
	light: light as WidgetPalette,
	dark: { ...light, ...dark } as WidgetPalette,
};
