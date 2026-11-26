import { describe, expect, it } from "vitest";
import type { Priority, ReportActivityEntry, Status } from "../../src/shared/reports.js";
import {
	activityOfTab,
	activityText,
	describeElement,
	formatViewport,
	pageHref,
	screenshotUrl,
	statusTrack,
} from "../../src/ui/report.js";

function status(key: string, position: number, isDone = false): Status {
	const isLocked = key === "new" || key === "seen";
	return { projectId: 1, key, label: null, color: "grey", position, isDone, isLocked, isResolved: key === "fixed" };
}

const STATUSES: Status[] = [
	status("new", 0),
	status("seen", 1),
	status("confirmed", 2),
	status("in_progress", 3),
	status("fixed", 4, true),
	status("wont_fix", 5, true),
	status("duplicate", 6, true),
];

const PRIORITIES: Priority[] = [
	{ projectId: 1, key: "normal", label: null, color: "grey", position: 1, isDefault: true },
	{ projectId: 1, key: "high", label: "Urgent", color: "red", position: 2, isDefault: false },
];

const states = (steps: { status: Status; state: string }[]) =>
	steps.map(({ status, state }) => `${status.key}:${state}`);

describe("statusTrack", () => {
	it("runs the flow up to the first done status and sets the other done statuses apart", () => {
		const track = statusTrack(STATUSES, "confirmed");
		expect(states(track.flow)).toEqual([
			"new:passed",
			"seen:passed",
			"confirmed:here",
			"in_progress:ahead",
			"fixed:ahead",
		]);
		expect(states(track.ends)).toEqual(["wont_fix:ahead", "duplicate:ahead"]);
	});

	it("marks every step before a first done status as passed when the report reached it", () => {
		const track = statusTrack(STATUSES, "fixed");
		expect(states(track.flow)).toEqual([
			"new:passed",
			"seen:passed",
			"confirmed:passed",
			"in_progress:passed",
			"fixed:here",
		]);
	});

	it("passes no flow step for a report set apart, since it left the flow wherever it was", () => {
		const track = statusTrack(STATUSES, "duplicate");
		expect(states(track.flow)).toEqual([
			"new:ahead",
			"seen:ahead",
			"confirmed:ahead",
			"in_progress:ahead",
			"fixed:ahead",
		]);
		expect(states(track.ends)).toEqual(["wont_fix:ahead", "duplicate:here"]);
	});

	it("marks nothing as here for a status the hub no longer has", () => {
		const track = statusTrack(STATUSES, "gone");
		expect([...track.flow, ...track.ends].every(({ state }) => state === "ahead")).toBe(true);
	});

	it("keeps every status in the flow when none is done", () => {
		const track = statusTrack(STATUSES.slice(0, 3), "new");
		expect(states(track.flow)).toEqual(["new:here", "seen:ahead", "confirmed:ahead"]);
		expect(track.ends).toEqual([]);
	});

	it("follows the hub's order, not the order of the list", () => {
		const track = statusTrack([...STATUSES].reverse(), "seen");
		expect(track.flow.map(({ status }) => status.key)).toEqual(["new", "seen", "confirmed", "in_progress", "fixed"]);
	});
});

describe("pageHref", () => {
	it("links http and https addresses", () => {
		expect(pageHref("https://shop.example.com/cart?coupon=…")).toBe("https://shop.example.com/cart?coupon=…");
		expect(pageHref("http://localhost:5173/")).toBe("http://localhost:5173/");
	});

	it("never links another scheme or something that is not an address", () => {
		expect(pageHref("javascript:alert(1)")).toBeNull();
		expect(pageHref("data:text/html,<b>x</b>")).toBeNull();
		expect(pageHref("file:///etc/passwd")).toBeNull();
		expect(pageHref("not a url")).toBeNull();
		expect(pageHref("")).toBeNull();
	});
});

describe("formatViewport", () => {
	it("writes the size with a multiplication sign", () => {
		expect(formatViewport("1280x720")).toBe("1280 × 720");
	});

	it("keeps any other text as it is", () => {
		expect(formatViewport("")).toBe("");
		expect(formatViewport("wide")).toBe("wide");
	});
});

describe("describeElement", () => {
	const rect = { x: 0, y: 0, width: 10, height: 10 };

	it("names the element by its accessible name, else its text", () => {
		const base = { selector: "#buy", tag: "button", role: "button", rect };
		expect(describeElement({ ...base, name: "Pay", text: "Pay now" })).toBe("button “Pay”");
		expect(describeElement({ ...base, name: "", text: "Pay now" })).toBe("button “Pay now”");
	});

	it("gives the tag alone when the element has no name or text", () => {
		expect(describeElement({ selector: "div:nth-of-type(2)", tag: "div", role: "", name: "", text: "", rect })).toBe(
			"div",
		);
	});

	it("shortens a long text with an ellipsis", () => {
		const text = "a".repeat(200);
		const described = describeElement({ selector: "p", tag: "p", role: "", name: "", text, rect });
		expect(described).toBe(`p “${"a".repeat(79)}…”`);
	});
});

describe("activityText", () => {
	const entry = (fields: Partial<ReportActivityEntry>): ReportActivityEntry => ({
		id: 1,
		at: "2026-11-25T10:00:00.000Z",
		kind: "created",
		user: null,
		fromValue: null,
		toValue: null,
		body: null,
		editedAt: null,
		mentions: [],
		...fields,
	});
	const alice = { id: "u1", name: "Alice" };

	it("says the reporter sent it, without an author", () => {
		expect(activityText(entry({}), STATUSES, PRIORITIES, [])).toEqual({ author: null, text: "Reported" });
	});

	it("names the status change with the statuses' names", () => {
		const changed = entry({ kind: "status", user: alice, fromValue: "new", toValue: "seen" });
		expect(activityText(changed, STATUSES, PRIORITIES, [])).toEqual({ author: "Alice", text: "Status: New → Seen" });
	});

	it("names the priority change with the hub's labels", () => {
		const changed = entry({ kind: "priority", user: alice, fromValue: "normal", toValue: "high" });
		expect(activityText(changed, STATUSES, PRIORITIES, [])).toEqual({
			author: "Alice",
			text: "Priority: Normal → Urgent",
		});
	});

	it("shows a deleted author as a former member", () => {
		const changed = entry({ kind: "status", fromValue: "seen", toValue: "fixed" });
		expect(activityText(changed, STATUSES, PRIORITIES, []).author).toBe("Former member");
	});

	it("names the assignees, nobody for none, and someone without access for an id no longer listed", () => {
		const assignees = [alice, { id: "u2", name: "Inès" }];
		const given = entry({ kind: "assignee", user: alice, fromValue: null, toValue: "u2" });
		expect(activityText(given, STATUSES, PRIORITIES, assignees)).toEqual({
			author: "Alice",
			text: "Assignee: Nobody → Inès",
		});
		const taken = entry({ kind: "assignee", user: alice, fromValue: "u9", toValue: null });
		expect(activityText(taken, STATUSES, PRIORITIES, assignees).text).toBe(
			"Assignee: No longer on the project → Nobody",
		);
	});

	it("gives a note's text as it was written", () => {
		const note = entry({ kind: "note", user: alice, body: "Same 502 as #104.\nCheck the provider." });
		expect(activityText(note, STATUSES, PRIORITIES, [])).toEqual({
			author: "Alice",
			text: "Same 502 as #104.\nCheck the provider.",
		});
	});

	it("tells where a deleted note was", () => {
		const deleted = entry({ kind: "note_deleted", user: alice });
		expect(activityText(deleted, STATUSES, PRIORITIES, [])).toEqual({ author: "Alice", text: "Note deleted" });
	});

	it("keeps a key the hub no longer has", () => {
		const changed = entry({ kind: "status", user: alice, fromValue: "gone", toValue: "seen" });
		expect(activityText(changed, STATUSES, PRIORITIES, []).text).toBe("Status: gone → Seen");
	});
});

describe("activityOfTab", () => {
	const entries = (["created", "status", "note", "note_deleted", "note"] as const).map(
		(kind, index): ReportActivityEntry => ({
			id: index + 1,
			at: "2026-11-25T10:00:00.000Z",
			kind,
			user: null,
			fromValue: null,
			toValue: null,
			body: null,
			editedAt: null,
			mentions: [],
		}),
	);
	const ids = (tab: "all" | "activity" | "notes") => activityOfTab(entries, tab).map(({ id }) => id);

	it("keeps every entry on All, the notes on Notes, the rest on Activity, in their order", () => {
		expect(ids("all")).toEqual([1, 2, 3, 4, 5]);
		expect(ids("notes")).toEqual([3, 5]);
		expect(ids("activity")).toEqual([1, 2, 4]);
	});
});

describe("screenshotUrl", () => {
	it("points at the private route of the management API", () => {
		expect(screenshotUrl(12)).toBe("/api/v1/reports/12/screenshot.jpg");
	});
});
