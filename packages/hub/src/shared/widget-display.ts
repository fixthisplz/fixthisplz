import {
	type AppearanceSettings,
	BUTTON_ICONS,
	BUTTON_POSITIONS,
	DEFAULT_APPEARANCE,
	DEFAULT_DISPLAY,
	DIALOG_THEMES,
	DISPLAY_MODES,
	type DisplaySettings,
	HEX_COLOR_PATTERN,
	LINK_NAME_PATTERN,
	widgetLimits,
} from "@fixthisplz/schema";
import { z } from "zod";

// The values, bounds and defaults all come from `@fixthisplz/schema`, which the widget parses the answer with.
const between = ({ min, max }: { readonly min: number; readonly max: number }) => z.number().int().min(min).max(max);
// Uppercased like the defaults, so a default typed in lowercase is still the default.
const color = z.string().regex(HEX_COLOR_PATTERN, "A colour as #rrggbb").toUpperCase();

const displayShape = {
	mode: z.enum(DISPLAY_MODES),
	revealDays: between(widgetLimits.revealDays),
	linkName: z.string().regex(LINK_NAME_PATTERN, `1 to ${widgetLimits.linkNameLength} characters from a-z, 0-9 and -`),
};

const appearanceShape = {
	position: z.enum(BUTTON_POSITIONS),
	label: z
		.string()
		.trim()
		// Code points, as the schema's `maxLength` counts them: an emoji is one character.
		.refine((label) => [...label].length <= widgetLimits.labelLength, {
			message: `At most ${widgetLimits.labelLength} characters`,
		})
		.describe(`At most ${widgetLimits.labelLength} characters; empty: the widget's translated default`),
	icon: z.enum(BUTTON_ICONS).describe("A built-in icon of the widget"),
	buttonSize: between(widgetLimits.buttonSize).describe("CSS pixels"),
	buttonColor: color.describe("The button's background; its icon is drawn black or white, whichever contrasts more"),
	accentColor: color.describe("The dialog's accent; text on it is drawn black or white, whichever contrasts more"),
	theme: z.enum(DIALOG_THEMES).describe("`auto` follows the visitor's system"),
	radius: between(widgetLimits.radius).describe("CSS pixels"),
};

/** The display and appearance values that apply to a project's widget, every field present. */
export const widgetDisplaySchema = z.object({
	display: z.object(displayShape),
	appearance: z.object(appearanceShape),
});
export type WidgetDisplay = z.infer<typeof widgetDisplaySchema>;

/** The widget settings answer's `display`: only the values that differ from the defaults. */
export const publicDisplaySchema = z.object(displayShape).partial();
/** The widget settings answer's `appearance`: only the values that differ from the defaults. */
export const publicAppearanceSchema = z.object(appearanceShape).partial();

/** What a project stores (`widget_display`): only the values the admin set; a missing one takes its default. */
export type StoredWidgetDisplay = { display?: Partial<DisplaySettings>; appearance?: Partial<AppearanceSettings> };

// A part of a PATCH: any of its fields, each a value or `null` to return to the default; no unknown field.
const changesOf = <T extends Record<string, z.ZodType>>(shape: T) =>
	z
		.object(
			Object.fromEntries(Object.entries(shape).map(([name, field]) => [name, field.nullable().optional()])) as {
				[K in keyof T]: z.ZodOptional<z.ZodNullable<T[K]>>;
			},
		)
		.strict();

/** A change of a project's widget display and appearance, as `PATCH /api/v1/projects/{id}` takes it. */
export const widgetDisplayPatchSchema = z
	.object({ display: changesOf(displayShape).optional(), appearance: changesOf(appearanceShape).optional() })
	.strict();
export type WidgetDisplayPatch = z.output<typeof widgetDisplayPatchSchema>;

type Changes<T> = { [K in keyof T]?: T[K] | null };

function mergePart<T extends object>(stored: Partial<T> | undefined, changes: Changes<T> = {}): Partial<T> | undefined {
	const merged: Record<string, unknown> = { ...stored };
	for (const [name, value] of Object.entries(changes)) {
		if (value === null) delete merged[name];
		else merged[name] = value;
	}
	return Object.keys(merged).length > 0 ? (merged as Partial<T>) : undefined;
}

/** The stored values after a PATCH: given fields set, `null` ones removed; null once nothing is left (all defaults). */
export function mergeWidgetDisplay(
	stored: StoredWidgetDisplay | null,
	patch: WidgetDisplayPatch,
): StoredWidgetDisplay | null {
	const display = mergePart<DisplaySettings>(stored?.display, patch.display);
	const appearance = mergePart<AppearanceSettings>(stored?.appearance, patch.appearance);
	return display || appearance ? { ...(display && { display }), ...(appearance && { appearance }) } : null;
}

/** The names of the stored fields a change set, changed or removed, for the audit (field names are unique). */
export function changedWidgetDisplayFields(
	before: StoredWidgetDisplay | null,
	after: StoredWidgetDisplay | null,
): string[] {
	const fieldsOf = (stored: StoredWidgetDisplay | null): Record<string, unknown> => ({
		...stored?.display,
		...stored?.appearance,
	});
	const [from, to] = [fieldsOf(before), fieldsOf(after)];
	return [...new Set([...Object.keys(from), ...Object.keys(to)])].filter((name) => from[name] !== to[name]);
}

/** The values that apply: the defaults, under the stored ones. */
export function effectiveWidgetDisplay(stored: StoredWidgetDisplay | null): WidgetDisplay {
	return {
		display: { ...DEFAULT_DISPLAY, ...stored?.display },
		appearance: { ...DEFAULT_APPEARANCE, ...stored?.appearance },
	};
}

function differences<T extends object>(values: Partial<T> | undefined, defaults: T): Partial<T> | undefined {
	const kept = Object.entries(values ?? {}).filter(([name, value]) => value !== defaults[name as keyof T]);
	return kept.length > 0 ? (Object.fromEntries(kept) as Partial<T>) : undefined;
}

/** The widget settings answer's `display` and `appearance`: only the values that differ from the defaults, each part only when it has one. */
export function publicWidgetDisplay(stored: StoredWidgetDisplay | null): StoredWidgetDisplay {
	const display = differences(stored?.display, DEFAULT_DISPLAY);
	const appearance = differences(stored?.appearance, DEFAULT_APPEARANCE);
	return { ...(display && { display }), ...(appearance && { appearance }) };
}
