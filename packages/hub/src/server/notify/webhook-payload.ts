import { createHmac } from "node:crypto";
import type { Language } from "../../shared/languages.js";
import type { WebhookEvent, WebhookFormat } from "../../shared/webhooks.js";
import { type EmailMessages, emailMessages } from "./email-messages.js";
import { cutText, type EmailHub } from "./email-templates.js";
import type { EventPerson, EventReport, EventStatus, HubEvent } from "./events.js";

// The generic payload names statuses and priorities in English, whatever the hub's language (spec §10.1).
const english = emailMessages("en");

/** A status or priority as a payload names it: its key and its label (the dashboard's name when left to it). */
interface Named {
	key: string;
	label: string;
}

/** A report in a webhook payload (spec §10.2): no reporter data, no screenshot, no context. */
export interface WebhookReport {
	id: number;
	number: number;
	url: string;
	pageUrl: string;
	/** The description cut at the webhook excerpt setting; empty at 0. */
	excerpt: string;
	status: Named & { isDone: boolean; isResolved: boolean };
	priority: Named;
	assignee: { name: string } | null;
}

/** What changed: a status, or an assignee (null: unassigned). */
export type WebhookChange =
	| { field: "status"; from: Named; to: Named }
	| { field: "assignee"; from: { name: string } | null; to: { name: string } | null };

/**
 * The generic payload, version 1, without its `timestamp` (added at each send): what `webhook_deliveries.data_json`
 * keeps. A bulk summary, for the chat formats only, has no `report` and a `summary`. Fields may be added within
 * version 1; removing or renaming one is version 2.
 */
export interface WebhookData {
	version: 1;
	/** The event's id, the same for every delivery and redelivery of it, so receivers drop duplicates. */
	id: string;
	event: WebhookEvent | "test";
	hub: { name: string; url: string };
	project: { id: number; name: string };
	report: WebhookReport | null;
	change: WebhookChange | null;
	actor: { name: string } | null;
	summary?: { count: number; text: string; url: string };
}

type Labelled = Pick<EventStatus, "key" | "label">;
const statusName = ({ key, label }: Labelled, texts = english) => label ?? texts.statuses[key] ?? key;
const named = (status: Labelled): Named => ({ key: status.key, label: statusName(status) });
const priorityNamed = ({ key, label }: Labelled): Named => ({
	key,
	label: label ?? english.priorities[key] ?? key,
});
const byName = (person: EventPerson | null) => (person ? { name: person.name } : null);

/** An event webhooks receive: a new report, a status change, an assignment. */
export type WebhookSourceEvent = Extract<HubEvent, { type: WebhookEvent }>;

function changeOf(event: WebhookSourceEvent, report: EventReport): WebhookChange | null {
	if (event.type === "report.status_changed") {
		const { from } = report as EventReport & { from: EventStatus };
		return { field: "status", from: named(from), to: named(event.change.to) };
	}
	if (event.type === "report.assigned") {
		const { from } = report as EventReport & { from: EventPerson | null };
		return { field: "assignee", from: byName(from), to: byName(event.change.to) };
	}
	return null;
}

const base = (event: WebhookSourceEvent, { name, url }: EmailHub) => ({
	version: 1 as const,
	id: event.id,
	event: event.type,
	hub: { name, url },
	project: event.project,
});

/** The generic payload of one report of an event, its description cut to `excerptLength` characters. */
export function webhookData(
	event: WebhookSourceEvent,
	report: EventReport,
	hub: EmailHub,
	excerptLength: number,
): WebhookData {
	return {
		...base(event, hub),
		report: {
			id: report.id,
			number: report.number,
			url: `${hub.url}/reports/${report.id}`,
			pageUrl: report.pageUrl,
			excerpt: cutText(report.description, excerptLength),
			status: { ...named(report.status), isDone: report.status.isDone, isResolved: report.status.isResolved },
			priority: priorityNamed(report.priority),
			assignee: byName(report.assignee),
		},
		change: changeOf(event, report),
		actor: byName(event.actor),
	};
}

/** One chat message for every report of a bulk status change or assignment, leading to the list. */
export function summaryData(event: WebhookSourceEvent, hub: EmailHub): WebhookData {
	const count = event.reports.length;
	const texts = emailMessages(hub.language);
	const text = texts.webhook;
	const summaryText =
		event.type === "report.assigned"
			? text.bulkAssigned(count, event.change.to?.name ?? text.unassigned)
			: event.type === "report.status_changed"
				? text.bulkStatus(count, statusName(event.change.to, texts))
				: "";
	return {
		...base(event, hub),
		report: null,
		change: null,
		actor: byName(event.actor),
		summary: { count, text: summaryText, url: `${hub.url}/reports` },
	};
}

/** The payload of the Test button. */
export function testData(id: string, { name, url }: EmailHub, project: { id: number; name: string }): WebhookData {
	return { version: 1, id, event: "test", hub: { name, url }, project, report: null, change: null, actor: null };
}

const DISCORD_FIELD_MAX = 1024;

function headline(data: WebhookData, texts: EmailMessages): string {
	const text = texts.webhook;
	if (data.summary) return data.summary.text;
	const title = data.report ? text.report(data.report.number) : "";
	if (data.event === "report.created") return text.created(title);
	if (data.event === "report.status_changed") return text.statusChanged(title);
	if (data.event === "report.assigned") return text.assigned(title);
	return text.test(data.hub.name);
}

// A default status's or priority's English name in the message's language; a label someone chose stays as it is.
function translated(named: Named, kind: "statuses" | "priorities", texts: EmailMessages): string {
	return named.label === english[kind][named.key] ? (texts[kind][named.key] ?? named.label) : named.label;
}

function changeText(change: WebhookChange, texts: EmailMessages): string {
	const text = texts.webhook;
	if (change.field === "status") {
		return text.change(
			text.status,
			translated(change.from, "statuses", texts),
			translated(change.to, "statuses", texts),
		);
	}
	return text.change(text.assignee, change.from?.name ?? text.unassigned, change.to?.name ?? text.unassigned);
}

// Label and value lines of a chat message; none for a test or a summary.
function facts(data: WebhookData, texts: EmailMessages): [string, string][] {
	const text = texts.webhook;
	const report = data.report;
	if (!report) return [];
	const lines: [string, string][] = [[text.project, data.project.name]];
	if (report.excerpt) lines.push([text.description, report.excerpt]);
	lines.push(
		[text.page, report.pageUrl || "—"],
		[text.status, translated(report.status, "statuses", texts)],
		[text.priority, translated(report.priority, "priorities", texts)],
		[text.assignee, report.assignee?.name ?? text.unassigned],
	);
	if (data.change) lines.push([text.changed, changeText(data.change, texts)]);
	if (data.actor) lines.push([text.by, data.actor.name]);
	return lines;
}

function link(data: WebhookData, texts: EmailMessages): { title: string; url: string; label: string } | null {
	const text = texts.webhook;
	if (data.report) return { title: text.report(data.report.number), url: data.report.url, label: text.openReport };
	if (data.summary) return { title: data.summary.text, url: data.summary.url, label: text.openList };
	return null;
}

// Slack reads &, < and > as markup.
const slackEscape = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// Discord and Teams read Markdown: a backslash keeps \ * _ [ ] ( ) < > ` as typed.
const markdownEscape = (value: string) => value.replace(/[\\*_[\]()<>`]/g, "\\$&");

function slack(data: WebhookData, texts: EmailMessages): object {
	// The fallback `text` is mrkdwn too, read for notifications.
	const title = slackEscape(headline(data, texts));
	let mrkdwn = `*${title}*`;
	for (const [label, value] of facts(data, texts)) mrkdwn += `\n*${slackEscape(label)}:* ${slackEscape(value)}`;
	const target = link(data, texts);
	if (target) mrkdwn += `\n<${slackEscape(target.url)}|${slackEscape(target.label)}>`;
	return { text: title, blocks: [{ type: "section", text: { type: "mrkdwn", text: mrkdwn } }] };
}

function discord(data: WebhookData, timestamp: string, texts: EmailMessages): object {
	const body = {
		content: markdownEscape(headline(data, texts)),
		allowed_mentions: { parse: [] },
		embeds: [] as object[],
	};
	const target = link(data, texts);
	if (!target) return body;
	const fields = facts(data, texts).map(([name, value]) => ({
		name,
		value: cutText(markdownEscape(value), DISCORD_FIELD_MAX),
	}));
	body.embeds.push({ title: target.title, url: target.url, fields, timestamp });
	return body;
}

// An Adaptive Card wrapped in a "message", the format of the Teams "Workflows" webhooks.
function teams(data: WebhookData, texts: EmailMessages): object {
	const lines = facts(data, texts).map(([title, value]) => ({ title, value: markdownEscape(value) }));
	const card: Record<string, unknown> = {
		$schema: "http://adaptivecards.io/schemas/adaptive-card.json",
		type: "AdaptiveCard",
		version: "1.4",
		body: [
			{ type: "TextBlock", text: markdownEscape(headline(data, texts)), weight: "Bolder", size: "Medium", wrap: true },
			...(lines.length > 0 ? [{ type: "FactSet", facts: lines }] : []),
		],
	};
	const target = link(data, texts);
	if (target) card.actions = [{ type: "Action.OpenUrl", title: target.label, url: target.url }];
	return {
		type: "message",
		attachments: [{ contentType: "application/vnd.microsoft.card.adaptive", contentUrl: null, content: card }],
	};
}

/**
 * The JSON body sent in a format, at `timestamp` (ISO): the generic payload, or a chat message built from it in
 * `language` (the hub's default).
 */
export function webhookBody(format: WebhookFormat, data: WebhookData, timestamp: string, language: Language): string {
	const texts = emailMessages(language);
	if (format === "slack") return JSON.stringify(slack(data, texts));
	if (format === "discord") return JSON.stringify(discord(data, timestamp, texts));
	if (format === "teams") return JSON.stringify(teams(data, texts));
	const { version, id, event, ...rest } = data;
	return JSON.stringify({ version, id, event, timestamp, ...rest });
}

/** `X-FixThisPlz-Signature`: `sha256=` and the hex HMAC-SHA256 of the raw body with the webhook's secret. */
export function signBody(secret: string, body: string): string {
	return `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
}
