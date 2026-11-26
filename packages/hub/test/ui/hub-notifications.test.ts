import { describe, expect, it } from "vitest";
import type { HubNotification } from "../../src/shared/hub-notifications.js";
import { notificationHref, notificationText } from "../../src/ui/hub-notifications.js";

const base: HubNotification = {
	id: 1,
	kind: "assigned",
	createdAt: "2026-11-26T10:00:00.000Z",
	readAt: null,
	actor: { id: "u-ada", name: "Ada" },
	project: { id: 4, name: "Shop", color: "orange" },
	reports: [{ id: 40, number: 12 }],
	status: null,
};
const bulk = [
	{ id: 40, number: 12 },
	{ id: 41, number: 13 },
	{ id: 42, number: 14 },
];
const fixed = { key: "fixed", label: null };

describe("notificationText()", () => {
	it.each<[string, Partial<HubNotification>, string]>([
		["an assignment", {}, "Ada assigned you #12 · Shop"],
		["a bulk assignment", { reports: bulk }, "Ada assigned you 3 reports · Shop"],
		["a mention", { kind: "mentioned" }, "Ada mentioned you on #12 · Shop"],
		["a new report", { kind: "new_report", actor: null }, "New report #12 · Shop"],
		["a status change", { kind: "status_changed", status: fixed }, "Ada moved #12 to Fixed · Shop"],
		[
			"a bulk status change, with the hub's label",
			{ kind: "status_changed", status: { key: "qa", label: "In QA" }, reports: bulk },
			"Ada moved 3 of your reports to In QA · Shop",
		],
		["a former member's change", { actor: null }, "A former member assigned you #12 · Shop"],
	])("says %s", (_case, change, text) => {
		expect(notificationText({ ...base, ...change })).toBe(text);
	});
});

describe("notificationHref()", () => {
	it("opens the report, or the list of one's reports of the project for a bulk change", () => {
		expect(notificationHref(base, "u-me")).toBe("/reports/40");
		expect(notificationHref({ ...base, reports: bulk }, "u-me")).toBe("/reports?project=4&assignee=u-me");
	});
});
