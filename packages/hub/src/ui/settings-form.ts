import type { DeliverySettings, SettingBounds } from "../shared/settings-values.js";
import { messages } from "./messages.js";

/**
 * Which delivery values each settings section shows (spec §9), in their order there. Every value is in exactly one;
 * each section saves its own with one `PATCH /settings/delivery`.
 */
export const DELIVERY_SECTIONS = {
	email: ["emailsPerMinute", "emailExcerptLength", "authLinkMinutes"],
	webhooks: [
		"maxWebhooksPerProject",
		"webhookExcerptLength",
		"webhookTimeoutSeconds",
		"deliveriesKept",
		"deliveryRetentionDays",
	],
	jobs: ["maxAttempts", "retryDelaysSeconds", "concurrency", "jobsRetentionDays"],
} as const satisfies Record<string, readonly (keyof DeliverySettings)[]>;

/**
 * A value's bounds and default, compactly: "1-20 · default 6", "1-365 days · default 30 days · or keep forever".
 * The unit follows the bounds and a number default; `forever` says what `null` does where the bounds allow it.
 */
export function boundsText(
	{ min, max, orForever }: SettingBounds,
	defaultValue: number | string,
	unit = "",
	forever: string = messages.deliverySettings.orKeepForever,
): string {
	const withUnit = (value: number | string) => (unit ? `${value} ${unit}` : String(value));
	const shownDefault = typeof defaultValue === "number" ? withUnit(defaultValue) : defaultValue;
	return [withUnit(`${min}-${max}`), messages.deliverySettings.byDefault(shownDefault), orForever ? forever : null]
		.filter(Boolean)
		.join(" · ");
}

/** The units a retry delay is typed in. */
export type DelayUnit = "s" | "min" | "h";

const UNIT_SECONDS: Record<DelayUnit, number> = { s: 1, min: 60, h: 3600 };

/**
 * The retry delays once there are `attempts`, one fewer than them (spec §10.4): copies of the last delay added (`first`
 * when there is none), or the last ones dropped; a new array. Delays are seconds, or the rows of a form.
 */
export function resizeDelays<T>(delays: readonly T[], attempts: number, first: T): T[] {
	const length = Math.max(attempts - 1, 0);
	const last = delays.at(-1) ?? first;
	return Array.from({ length }, (_, index) => delays[index] ?? last);
}

/** A delay typed in `unit`, in seconds. */
export function toSeconds(value: number, unit: DelayUnit): number {
	return value * UNIT_SECONDS[unit];
}

/** A delay in the largest unit it is a whole number of: 7200 → 2 h, 5400 → 90 min. */
export function fromSeconds(seconds: number): { value: number; unit: DelayUnit } {
	const unit = (["h", "min"] as const).find((larger) => seconds % UNIT_SECONDS[larger] === 0) ?? "s";
	return { value: seconds / UNIT_SECONDS[unit], unit };
}

/** A delay written short in its largest whole unit: "1 min", "12 h". */
export function delayText(seconds: number): string {
	const { value, unit } = fromSeconds(seconds);
	return `${value} ${messages.deliverySettings.shortUnits[unit]}`;
}

/** The values of `draft` that differ from `current` (lists compared by content): what a `PATCH` sends. */
export function changedFields(current: DeliverySettings, draft: DeliverySettings): Partial<DeliverySettings> {
	const fields = Object.keys(draft) as (keyof DeliverySettings)[];
	return Object.fromEntries(
		fields
			.filter((field) => JSON.stringify(draft[field]) !== JSON.stringify(current[field]))
			.map((field) => [field, draft[field]]),
	);
}
