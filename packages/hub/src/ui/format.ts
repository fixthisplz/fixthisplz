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

const dateTime = new Intl.DateTimeFormat(messages.locale, { dateStyle: "medium", timeStyle: "short" });

/** A date and time as the dashboard shows them, in its language. */
export function formatDateTime(iso: string): string {
	return dateTime.format(new Date(iso));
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
