/** The package version, injected at build time (tsup and Vitest `define`). */
declare const __WIDGET_VERSION__: string;

/** SVG files are imported as their markup (tsup and Vitest load them as text). */
declare module "*.svg" {
	const markup: string;
	export default markup;
}

/** CSS files are imported as their text, adopted into the widget's shadow root (tsup and Vitest load them as text). */
declare module "*.css" {
	const css: string;
	export default css;
}
