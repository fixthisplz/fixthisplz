/* The widget settings answer (`WidgetSettings`): its value lists, bounds and defaults in one place for the hub, the
 * widget and the tests (tests keep them equal to report.schema.json), and its parser. */

import { limits } from "./limits.js";
import { normalizeMaskedParam } from "./masking.js";
import type { AppearanceSettings, DisplaySettings, MaskingSettings, WidgetSettings } from "./report.generated.js";

/** When the button shows: always, never, or once the review link has been opened in this browser. */
export const DISPLAY_MODES = ["always", "hidden", "reveal"] as const satisfies readonly NonNullable<
	DisplaySettings["mode"]
>[];
/** Where the floating button sits. */
export const BUTTON_POSITIONS = [
	"bottom-right",
	"bottom-left",
	"top-right",
	"top-left",
	"middle-right",
	"middle-left",
] as const satisfies readonly NonNullable<AppearanceSettings["position"]>[];
/** The built-in icons a hub may name. */
export const BUTTON_ICONS = [
	"fixthisplz",
	"bug",
	"chat",
	"flag",
	"question",
	"megaphone",
] as const satisfies readonly NonNullable<AppearanceSettings["icon"]>[];
/** The dialog's palette: `auto` follows the visitor's system. */
export const DIALOG_THEMES = ["auto", "light", "dark"] as const satisfies readonly NonNullable<
	AppearanceSettings["theme"]
>[];

/** Bounds of the display and appearance settings. Lengths count code points, as JSON Schema `maxLength` does. */
export const widgetLimits = {
	revealDays: { min: 1, max: 365 },
	linkNameLength: 32,
	labelLength: 60,
	/** CSS pixels. */
	buttonSize: { min: 40, max: 64 },
	/** CSS pixels. */
	radius: { min: 0, max: 24 },
} as const;

/** A review link name: 1 to `widgetLimits.linkNameLength` characters from `[a-z0-9-]`. */
export const LINK_NAME_PATTERN = /^[a-z0-9-]{1,32}$/;
/** A colour as `#rrggbb`: nothing but a colour can reach the page's CSS. */
export const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

/** What applies to each display setting the hub does not send. */
export const DEFAULT_DISPLAY: Required<DisplaySettings> = { mode: "always", revealDays: 30, linkName: "fixthisplz" };

/** What applies to each appearance setting the hub does not send. */
export const DEFAULT_APPEARANCE: Required<AppearanceSettings> = {
	position: "bottom-right",
	label: "",
	icon: "fixthisplz",
	buttonSize: 52,
	buttonColor: "#6825D5",
	accentColor: "#6825D5",
	theme: "auto",
	radius: 8,
};

type Check = (value: unknown) => boolean;
type Checks<T> = Readonly<Record<keyof T, Check>>;

const oneOf =
	(values: readonly string[]): Check =>
	(value) =>
		typeof value === "string" && values.includes(value);
const integer =
	({ min, max }: { readonly min: number; readonly max: number }): Check =>
	(value) =>
		Number.isInteger(value) && (value as number) >= min && (value as number) <= max;
const matches =
	(pattern: RegExp): Check =>
	(value) =>
		typeof value === "string" && pattern.test(value);

const DISPLAY_CHECKS: Checks<DisplaySettings> = {
	mode: oneOf(DISPLAY_MODES),
	revealDays: integer(widgetLimits.revealDays),
	linkName: matches(LINK_NAME_PATTERN),
};

const APPEARANCE_CHECKS: Checks<AppearanceSettings> = {
	position: oneOf(BUTTON_POSITIONS),
	label: (value) => typeof value === "string" && [...value].length <= widgetLimits.labelLength,
	icon: oneOf(BUTTON_ICONS),
	buttonSize: integer(widgetLimits.buttonSize),
	buttonColor: matches(HEX_COLOR_PATTERN),
	accentColor: matches(HEX_COLOR_PATTERN),
	theme: oneOf(DIALOG_THEMES),
	radius: integer(widgetLimits.radius),
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

/** The known fields of `value` that pass their check; unknown keys and invalid fields are dropped. */
function validFields<T>(value: unknown, checks: Checks<T>): Partial<T> | undefined {
	if (!isRecord(value)) return undefined;
	const fields: Record<string, unknown> = {};
	for (const [name, check] of Object.entries<Check>(checks)) {
		if (Object.hasOwn(value, name) && check(value[name])) fields[name] = value[name];
	}
	return fields as Partial<T>;
}

function parseMasking(masking: unknown): MaskingSettings | undefined {
	if (!isRecord(masking) || typeof masking.enabled !== "boolean" || !Array.isArray(masking.keys)) return undefined;
	if (masking.keys.length > limits.maskedParams) return undefined;
	const keys: string[] = [];
	for (const key of masking.keys) {
		const normalized = typeof key === "string" ? normalizeMaskedParam(key) : null;
		if (normalized === null) return undefined;
		keys.push(normalized);
	}
	return { enabled: masking.enabled, keys };
}

/**
 * A widget settings answer (`WidgetSettings`) after a shape and bounds check, each part on its own so a bad part
 * never costs the others: `masking` (words normalized) is kept whole or dropped; `display` and `appearance` keep
 * their valid fields. Unknown keys are ignored. Empty when the body is not an object.
 */
export function parseWidgetSettings(value: unknown): Partial<WidgetSettings> {
	if (!isRecord(value)) return {};
	const masking = parseMasking(value.masking);
	const display = validFields(value.display, DISPLAY_CHECKS);
	const appearance = validFields(value.appearance, APPEARANCE_CHECKS);
	return { ...(masking && { masking }), ...(display && { display }), ...(appearance && { appearance }) };
}
