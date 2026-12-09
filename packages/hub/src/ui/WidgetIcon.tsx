import type { BUTTON_ICONS } from "@fixthisplz/schema";
import fixThisPlzIcon from "../../../../brand/svg/icons/icon-widget-currentcolor.svg?raw";
import { ICON_PATHS } from "../../../widget/src/icons.js";

// The default icon is the brand file the widget's entry inlines; only its path data is read, never its markup.
const DEFAULT_PATHS = [...fixThisPlzIcon.matchAll(/\sd="([^"]+)"/g)].map(([, d]) => d ?? "");
const DEFAULT_VIEW_BOX = /viewBox="([^"]+)"/.exec(fixThisPlzIcon)?.[1];

/**
 * A built-in icon of the widget's button, drawn with React from the widget's own path data (`ICON_PATHS`, and the
 * brand file for `fixthisplz`); decorative, in the text colour.
 */
export function WidgetIcon({ name }: { name: (typeof BUTTON_ICONS)[number] }) {
	if (name === "fixthisplz") {
		return (
			<svg className="widget-icon" aria-hidden="true" focusable="false" viewBox={DEFAULT_VIEW_BOX} fill="currentColor">
				{DEFAULT_PATHS.map((d) => (
					<path key={d} d={d} />
				))}
			</svg>
		);
	}
	return (
		<svg
			className="widget-icon"
			aria-hidden="true"
			focusable="false"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth={2}
			strokeLinecap="round"
			strokeLinejoin="round"
		>
			{ICON_PATHS[name].map((d) => (
				<path key={d} d={d} />
			))}
		</svg>
	);
}
