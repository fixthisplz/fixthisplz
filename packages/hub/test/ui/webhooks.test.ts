import { describe, expect, it } from "vitest";
import { messages } from "../../src/ui/messages.js";
import { eventsText, isFinished, withEvent } from "../../src/ui/webhooks.js";

const names = messages.webhooks.eventNames;

describe("withEvent", () => {
	it("adds an event in the order of the form, in a new array", () => {
		const events = ["report.assigned"] as const;
		expect(withEvent(events, "report.created", true)).toEqual(["report.created", "report.assigned"]);
		expect(events).toEqual(["report.assigned"]);
	});

	it("removes an event, and adds none twice", () => {
		expect(withEvent(["report.created", "report.assigned"], "report.created", false)).toEqual(["report.assigned"]);
		expect(withEvent(["report.created"], "report.created", true)).toEqual(["report.created"]);
	});
});

describe("eventsText", () => {
	it("names the events in the order of the form", () => {
		expect(eventsText(["report.assigned", "report.created"])).toBe(
			`${names["report.created"]}, ${names["report.assigned"]}`,
		);
	});
});

describe("isFinished", () => {
	it.each([
		["succeeded", true],
		["failed", true],
		["skipped", true],
		["pending", false],
		["retrying", false],
	] as const)("%s → %s", (state, finished) => {
		expect(isFinished(state)).toBe(finished);
	});
});
