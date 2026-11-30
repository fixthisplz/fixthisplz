import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { EventReport, EventStatus } from "../src/server/notify/events.js";
import {
	signBody,
	summaryData,
	testData,
	type WebhookData,
	type WebhookSourceEvent,
	webhookBody,
	webhookData,
} from "../src/server/notify/webhook-payload.js";

const HUB = { name: "Acme bugs", url: "https://bugs.example.com", language: "en" } as const;
const AT = "2026-11-26T10:00:00.000Z";
const CONFIRMED: EventStatus = { key: "confirmed", label: null, isDone: false, isResolved: false };
const FIXED: EventStatus = { key: "fixed", label: "Shipped", isDone: true, isResolved: true };
const ADA = { id: "u-ada", name: "Ada" };

const report = (overrides: Partial<EventReport> = {}): EventReport => ({
	id: 4512,
	number: 128,
	pageUrl: "https://shop.example.com/cart",
	description: "The pay button does nothing.",
	status: FIXED,
	priority: { key: "high", label: null },
	assignee: ADA,
	...overrides,
});

const statusEvent = (reports: EventReport[]): WebhookSourceEvent => ({
	id: "evt_abc",
	type: "report.status_changed",
	at: AT,
	actor: ADA,
	project: { id: 3, name: "Shop" },
	reports: reports.map((entry) => ({ ...entry, from: CONFIRMED })),
	change: { to: FIXED },
});

const GENERIC: WebhookData = {
	version: 1,
	id: "evt_abc",
	event: "report.status_changed",
	hub: { name: HUB.name, url: HUB.url },
	project: { id: 3, name: "Shop" },
	report: {
		id: 4512,
		number: 128,
		url: "https://bugs.example.com/reports/4512",
		pageUrl: "https://shop.example.com/cart",
		excerpt: "The pay button does nothing.",
		status: { key: "fixed", label: "Shipped", isDone: true, isResolved: true },
		priority: { key: "high", label: "High" },
		assignee: { name: "Ada" },
	},
	change: { field: "status", from: { key: "confirmed", label: "Confirmed" }, to: { key: "fixed", label: "Shipped" } },
	actor: { name: "Ada" },
};

describe("webhookData()", () => {
	it("builds the generic payload of one report of an event, labels filled with the dashboard's names", () => {
		const event = statusEvent([report()]);

		expect(webhookData(event, event.reports[0] as EventReport, HUB, 140)).toEqual(GENERIC);
	});

	it("cuts the excerpt at the setting, and leaves it empty at 0", () => {
		const event = statusEvent([report({ description: "x".repeat(300) })]);
		const first = event.reports[0] as EventReport;

		expect(webhookData(event, first, HUB, 140).report?.excerpt).toBe(`${"x".repeat(139)}…`);
		expect(webhookData(event, first, HUB, 0).report?.excerpt).toBe("");
	});

	it("names the old and new assignee of an assignment, and no actor for a new report", () => {
		const assigned: WebhookSourceEvent = {
			...statusEvent([]),
			type: "report.assigned",
			reports: [{ ...report(), from: null }],
			change: { to: ADA },
		};
		const created: WebhookSourceEvent = {
			...statusEvent([]),
			type: "report.created",
			actor: null,
			reports: [report()],
			change: null,
		};

		expect(webhookData(assigned, report(), HUB, 140).change).toEqual({
			field: "assignee",
			from: null,
			to: { name: "Ada" },
		});
		expect(webhookData(created, report(), HUB, 140)).toMatchObject({
			event: "report.created",
			change: null,
			actor: null,
		});
	});

	it("never carries reporter data", () => {
		const event = statusEvent([report()]);
		const text = JSON.stringify(webhookData(event, event.reports[0] as EventReport, HUB, 140));

		expect(text).not.toMatch(/email|screenshot|context|reporter/i);
	});
});

describe("webhookBody()", () => {
	it("writes the chat messages in the given language, the generic payload without any", () => {
		const french = JSON.parse(webhookBody("slack", GENERIC, AT, "fr"));

		expect(french.text).toBe("Statut modifié\u202f: Signalement #128");
		expect(french.blocks[0].text.text).toContain("*Priorité:* Haute");
		expect(french.blocks[0].text.text).toContain("Confirmé → Shipped");
		expect(webhookBody("json", GENERIC, AT, "fr")).toBe(webhookBody("json", GENERIC, AT, "en"));
	});

	it("keeps the payload's labels and hub without a language, and writes a summary in the hub's", () => {
		const event = statusEvent([report(), report({ id: 4513, number: 129 })]);

		expect(webhookData(event, event.reports[0] as EventReport, { ...HUB, language: "fr" }, 160)).toMatchObject({
			hub: { name: HUB.name, url: HUB.url },
			report: { priority: { key: "high", label: "High" } },
		});
		expect(summaryData(event, { ...HUB, language: "fr" }).summary?.text).toBe("2 signalements\u202f: statut → Shipped");
	});

	it("adds the timestamp after the event in the generic format", () => {
		expect(JSON.parse(webhookBody("json", GENERIC, AT, "en"))).toEqual({ ...GENERIC, timestamp: AT });
		expect(Object.keys(JSON.parse(webhookBody("json", GENERIC, AT, "en"))).slice(0, 4)).toEqual([
			"version",
			"id",
			"event",
			"timestamp",
		]);
	});

	it("writes a Slack message with its reserved characters escaped", () => {
		const data = {
			...GENERIC,
			report: { ...(GENERIC.report as NonNullable<WebhookData["report"]>), excerpt: "a < b & c > d" },
		};

		expect(JSON.parse(webhookBody("slack", data, AT, "en"))).toEqual({
			text: "Status changed: Report #128",
			blocks: [
				{
					type: "section",
					text: {
						type: "mrkdwn",
						text: [
							"*Status changed: Report #128*",
							"*Project:* Shop",
							"*Description:* a &lt; b &amp; c &gt; d",
							"*Page:* https://shop.example.com/cart",
							"*Status:* Shipped",
							"*Priority:* High",
							"*Assigned to:* Ada",
							"*Change:* Status: Confirmed → Shipped",
							"*By:* Ada",
							"<https://bugs.example.com/reports/4512|Open the report>",
						].join("\n"),
					},
				},
			],
		});
	});

	it("writes a Discord message whose mentions never ping and whose Markdown is escaped", () => {
		const data = {
			...GENERIC,
			report: { ...(GENERIC.report as NonNullable<WebhookData["report"]>), excerpt: "@everyone *bold* [x](y)" },
		};
		const body = JSON.parse(webhookBody("discord", data, AT, "en"));

		expect(body).toMatchObject({
			content: "Status changed: Report #128",
			allowed_mentions: { parse: [] },
			embeds: [{ title: "Report #128", url: "https://bugs.example.com/reports/4512", timestamp: AT }],
		});
		expect(body.embeds[0].fields).toContainEqual({ name: "Description", value: "@everyone \\*bold\\* \\[x\\]\\(y\\)" });
		expect(body.embeds[0].fields).toContainEqual({ name: "By", value: "Ada" });
	});

	it("cuts a Discord field at 1024 characters", () => {
		const data = {
			...GENERIC,
			report: { ...(GENERIC.report as NonNullable<WebhookData["report"]>), excerpt: "y".repeat(2000) },
		};
		const fields = JSON.parse(webhookBody("discord", data, AT, "en")).embeds[0].fields as { value: string }[];

		expect(fields.every((field) => field.value.length <= 1024)).toBe(true);
	});

	it("writes a Teams Adaptive Card wrapped in a message", () => {
		const body = JSON.parse(webhookBody("teams", GENERIC, AT, "en"));

		expect(body).toMatchObject({
			type: "message",
			attachments: [{ contentType: "application/vnd.microsoft.card.adaptive", contentUrl: null }],
		});
		const card = body.attachments[0].content;
		expect(card).toMatchObject({ type: "AdaptiveCard", version: "1.4" });
		expect(card.body[0]).toMatchObject({ type: "TextBlock", text: "Status changed: Report #128" });
		expect(card.body[1].facts).toContainEqual({ title: "Assigned to", value: "Ada" });
		expect(card.actions).toEqual([
			{ type: "Action.OpenUrl", title: "Open the report", url: "https://bugs.example.com/reports/4512" },
		]);
	});

	it("leaves the description out of chat messages when the excerpt is empty", () => {
		const data = { ...GENERIC, report: { ...(GENERIC.report as NonNullable<WebhookData["report"]>), excerpt: "" } };

		expect(webhookBody("slack", data, AT, "en")).not.toContain("Description");
	});
});

describe("summaryData() and testData()", () => {
	it("sums a bulk status change up in one message leading to the list", () => {
		const event = statusEvent([report(), report({ id: 4513, number: 129 }), report({ id: 4514, number: 130 })]);
		const data = summaryData(event, HUB);

		expect(data).toMatchObject({
			event: "report.status_changed",
			report: null,
			summary: { count: 3, text: "3 reports: status → Shipped", url: "https://bugs.example.com/reports" },
		});
		expect(JSON.parse(webhookBody("slack", data, AT, "en")).text).toBe("3 reports: status → Shipped");
		expect(webhookBody("slack", data, AT, "en")).toContain("<https://bugs.example.com/reports|Open the list>");
	});

	it("sums a bulk assignment up with the assignee's name", () => {
		const event: WebhookSourceEvent = {
			...statusEvent([]),
			type: "report.assigned",
			reports: [
				{ ...report(), from: null },
				{ ...report({ id: 2 }), from: null },
			],
			change: { to: ADA },
		};

		expect(summaryData(event, HUB).summary?.text).toBe("2 reports assigned to Ada");
	});

	it("escapes a name in the Slack fallback text, so it cannot ping the channel", () => {
		const event: WebhookSourceEvent = {
			...statusEvent([]),
			type: "report.assigned",
			reports: [
				{ ...report(), from: null },
				{ ...report({ id: 2 }), from: null },
			],
			change: { to: { ...ADA, name: "<!channel>" } },
		};

		const body = JSON.parse(webhookBody("slack", summaryData(event, HUB), AT, "en"));

		expect(body.text).toBe("2 reports assigned to &lt;!channel&gt;");
	});

	it("names the hub in a test message", () => {
		const data = testData("evt_test", HUB, { id: 3, name: "Shop" });

		expect(data).toMatchObject({ event: "test", report: null, change: null, actor: null });
		expect(JSON.parse(webhookBody("discord", data, AT, "en"))).toEqual({
			content: "Test message from Acme bugs. The webhook works.",
			allowed_mentions: { parse: [] },
			embeds: [],
		});
	});
});

describe("signBody()", () => {
	it("signs the raw body with HMAC-SHA256 of the webhook's secret", () => {
		expect(signBody("key", "The quick brown fox jumps over the lazy dog")).toBe(
			"sha256=f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8",
		);
		expect(signBody("s3cret", "{}")).toBe(`sha256=${createHmac("sha256", "s3cret").update("{}").digest("hex")}`);
	});
});
