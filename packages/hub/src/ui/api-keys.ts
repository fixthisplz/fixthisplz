const DAY_MS = 86_400_000;
const PRESETS = ["30", "90", "365"] as const;

/** An expiry the *Create a key* dialog offers (spec §6.5): a number of days, a date, or never. */
export type ExpiryChoice = (typeof PRESETS)[number] | "date" | "never";

/** The expiries offered under the longest lifetime (`null`: no limit, the only case *never* is offered). */
export function expiryChoices(maxLifetimeDays: number | null): ExpiryChoice[] {
	const presets = PRESETS.filter((days) => maxLifetimeDays === null || Number(days) <= maxLifetimeDays);
	return [...presets, "date", ...(maxLifetimeDays === null ? (["never"] as const) : [])];
}

// The end of a day `YYYY-MM-DD`, in the browser's time zone.
const endOfDay = (day: string) => {
	const [year = 0, month = 1, date = 1] = day.split("-").map(Number);
	return new Date(year, month - 1, date, 23, 59, 59, 999);
};

const dayOf = (date: Date) =>
	`${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

/** The `expiresAt` a choice sends: days from now, the end of the chosen day (which `date` needs), or null for never. */
export function expiresAtOf(choice: ExpiryChoice, day: string | null, now = new Date()): string | null {
	if (choice === "never") return null;
	if (choice === "date") {
		if (!day) throw new Error("A date expiry needs its day");
		return endOfDay(day).toISOString();
	}
	return new Date(now.getTime() + Number(choice) * DAY_MS).toISOString();
}

/** The last day a chosen date may be, its end within the longest lifetime; null without one. */
export function latestExpiryDay(maxLifetimeDays: number | null, now = new Date()): string | null {
	if (maxLifetimeDays === null) return null;
	const cap = new Date(now.getTime() + maxLifetimeDays * DAY_MS);
	const day = dayOf(cap);
	return endOfDay(day) <= cap ? day : dayOf(new Date(endOfDay(day).getTime() - DAY_MS));
}

/** Today, as a `DateField` takes it: the first day a key may end. */
export function today(now = new Date()): string {
	return dayOf(now);
}
