/* Styles of the widget's shadow root (spec 6.2): each chunk adds its own. Constructed stylesheets, not <style>
 * elements, which a style-src without 'unsafe-inline' blocks. */

const sheets = new Map<string, CSSStyleSheet>();

/** Adds css to ui once (the same CSSStyleSheet for every root and every init()). */
export function adoptStyles(ui: ShadowRoot, css: string): void {
	let sheet = sheets.get(css);
	if (!sheet) {
		sheet = new CSSStyleSheet();
		sheet.replaceSync(css);
		sheets.set(css, sheet);
	}
	if (!ui.adoptedStyleSheets.includes(sheet)) {
		ui.adoptedStyleSheets = [...ui.adoptedStyleSheets, sheet];
	}
}
