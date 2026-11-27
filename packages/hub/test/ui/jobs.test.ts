import { describe, expect, it } from "vitest";
import { canCancel, canRetry, jobSummaryText, jobsSearch, parseJobFilters } from "../../src/ui/jobs.js";

describe("jobSummaryText", () => {
	it.each([
		[{ kind: "email", template: "assigned", recipient: "Ada" }, "E-mail · Assigned → Ada"],
		[{ kind: "email", template: "invitation", recipient: null }, "E-mail · Invitation"],
		[{ kind: "email", template: "passwordChanged", recipient: null }, "E-mail · Password changed → deleted account"],
		[
			{ kind: "webhook", format: "slack", project: "Shop", event: "report.created" },
			"Webhook Slack · Shop · report.created",
		],
		[{ kind: "webhook", format: null, project: null, event: null }, "Webhook · deleted webhook"],
		[{ kind: "event", type: "report.created", project: "Shop" }, "Event · report.created · Shop"],
		[{ kind: "event", type: "note.mentioned", project: null }, "Event · note.mentioned · deleted project"],
		[{ kind: "maintenance", task: "maintenance" }, "Maintenance"],
		[{ kind: "maintenance", task: "reseal" }, "Maintenance · Secret rotation"],
		[{ kind: "maintenance", task: "sealScreenshots" }, "Maintenance · Screenshot sealing"],
		[{ kind: "maintenance", task: "retention" }, "Maintenance · Retention"],
		[{ kind: "maintenance", task: "backup" }, "Maintenance · Backup"],
	] as const)("writes %j as %s", (summary, expected) => {
		expect(jobSummaryText(summary)).toBe(expected);
	});
});

describe("parseJobFilters and jobsSearch", () => {
	it("reads the state and kind of the address, leaving unknown values out", () => {
		expect(parseJobFilters(new URLSearchParams("state=dead&kind=email"))).toEqual({ state: "dead", kind: "email" });
		expect(parseJobFilters(new URLSearchParams("state=done&kind=sms"))).toEqual({});
	});

	it("writes them back, nothing without filters", () => {
		expect(jobsSearch({ state: "dead", kind: "email" })).toBe("?state=dead&kind=email");
		expect(jobsSearch({ kind: "webhook" })).toBe("?kind=webhook");
		expect(jobsSearch({})).toBe("");
	});
});

describe("canRetry and canCancel", () => {
	it("retries dead and scheduled jobs, cancels pending and scheduled ones", () => {
		expect(["pending", "running", "retrying", "dead"].filter((state) => canRetry(state as never))).toEqual([
			"retrying",
			"dead",
		]);
		expect(["pending", "running", "retrying", "dead"].filter((state) => canCancel(state as never))).toEqual([
			"pending",
			"retrying",
		]);
	});
});
