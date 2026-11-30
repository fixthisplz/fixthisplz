import { messages } from "./messages.js";

// Checked in order: Edge's and Chrome's user agents also name Safari, Edge's names Chrome.
const BROWSERS: [RegExp, string][] = [
	[/Edg\//, "Edge"],
	[/Firefox\//, "Firefox"],
	[/Chrome\//, "Chrome"],
	[/Safari\//, "Safari"],
];

// iOS before macOS (an iPhone says "like Mac OS X"), Android before Linux.
const SYSTEMS: [RegExp, string][] = [
	[/iPhone|iPad/, "iOS"],
	[/Mac OS X/, "macOS"],
	[/Windows/, "Windows"],
	[/Android/, "Android"],
	[/Linux/, "Linux"],
];

const find = (list: [RegExp, string][], userAgent: string) => list.find(([pattern]) => pattern.test(userAgent))?.[1];

/** A short name for the device of a session, such as "Firefox on Linux", from its user agent. */
export function describeDevice(userAgent: string | null): string {
	const browser = userAgent ? find(BROWSERS, userAgent) : undefined;
	if (!userAgent || !browser) return messages.profile.unknownBrowser;
	const system = find(SYSTEMS, userAgent);
	return system ? messages.profile.deviceOn(browser, system) : browser;
}

/**
 * The locale of the date fields: the dashboard's language, for their words, with the region of the browser's
 * `language`, so the parts of a date come in the order the user is used to (`en-FR`: 25/11/2026).
 */
export function dateLocale(language: string): string {
	const { region } = new Intl.Locale(language).maximize();
	return region ? `${messages.locale}-${region}` : messages.locale;
}

const dateTime = new Intl.DateTimeFormat(messages.locale, { dateStyle: "medium", timeStyle: "short" });

/** A date and time as the dashboard shows them, in its language. */
export function formatDateTime(iso: string): string {
	return dateTime.format(new Date(iso));
}

const KB = 1024;
const inUnit = (unit: "kilobyte" | "megabyte" | "gigabyte") =>
	new Intl.NumberFormat(messages.locale, { style: "unit", unit, maximumFractionDigits: 1 });
const [kilobytes, megabytes, gigabytes] = [inUnit("kilobyte"), inUnit("megabyte"), inUnit("gigabyte")];

/** A file or disk size, in binary units: "20 kB", "5 MB", "1.5 GB" (gigabytes past that). */
export function formatSize(bytes: number): string {
	if (bytes < KB ** 2) return kilobytes.format(bytes / KB);
	if (bytes < KB ** 3) return megabytes.format(bytes / KB ** 2);
	return gigabytes.format(bytes / KB ** 3);
}

/** Up to two initials of a name, for an avatar. */
export function initials(name: string): string {
	return name
		.split(/\s+/)
		.filter(Boolean)
		.slice(0, 2)
		.map((word) => word[0]?.toUpperCase())
		.join("");
}

const relative = new Intl.RelativeTimeFormat(messages.locale, { numeric: "auto", style: "short" });
const day = new Intl.DateTimeFormat(messages.locale, { dateStyle: "medium" });
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** A day as the dashboard shows it, in its language: "Feb 25, 2027". */
export function formatDate(iso: string): string {
	return day.format(new Date(iso));
}

/** How long ago something happened, as a list row shows it: "now", "12 min. ago", "yesterday", then the date. */
export function formatAge(iso: string, now: Date = new Date()): string {
	const date = new Date(iso);
	const elapsed = now.getTime() - date.getTime();
	if (elapsed < MINUTE) return relative.format(0, "second");
	if (elapsed < HOUR) return relative.format(-Math.floor(elapsed / MINUTE), "minute");
	if (elapsed < DAY) return relative.format(-Math.floor(elapsed / HOUR), "hour");
	if (elapsed < 7 * DAY) return relative.format(-Math.floor(elapsed / DAY), "day");
	return day.format(date);
}
