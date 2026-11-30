import type { Language } from "../../shared/languages.js";
import { type EmailMessages, emailMessages, type TwoFactorDisabledBy } from "./email-messages.js";

/** An e-mail ready to send, without its recipient. */
export interface EmailContent {
	subject: string;
	text: string;
	html: string;
	/** Extra headers: `List-Unsubscribe` on team e-mails, none on account e-mails. */
	headers: Record<string, string>;
}

/**
 * What every e-mail names: the hub's name (Settings → General) and its public URL (`FIXTHISPLZ_URL`), and the
 * language it is written in (the recipient's, or the hub's default; spec §10.1).
 */
export interface EmailHub {
	name: string;
	url: string;
	language: Language;
}

/** A report as a team e-mail shows it; the excerpt is already cut (`cutText()`), empty for none. */
export interface EmailReport {
	id: number;
	number: number;
	pageUrl: string;
	excerpt: string;
}

/** The project a team e-mail is about. */
export interface EmailProject {
	id: number;
	name: string;
}

const HTML_ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/** A text safe to put in HTML, in an element or a quoted attribute. */
export function escapeHtml(value: string): string {
	return value.replace(/[&<>"']/g, (character) => HTML_ESCAPES[character] ?? character);
}

/** A text cut to `length` characters, `…` included; nothing at 0 (spec §10.4: no description). */
export function cutText(value: string, length: number): string {
	if (value.length <= length) return value;
	return length === 0 ? "" : `${value.slice(0, length - 1)}…`;
}

// One piece of an e-mail's body, written once for both parts.
type Block =
	| { paragraph: string }
	| { quote: string }
	| { link: string; label: string }
	| { links: { href: string; label: string }[] };

const reportLink = (hub: EmailHub, id: number) => `${hub.url}/reports/${id}`;

function compose(hub: EmailHub, subject: string, blocks: Block[], team: boolean): EmailContent {
	const unsubscribe = `${hub.url}/profile/notifications`;
	const all: Block[] = team
		? [...blocks, { paragraph: emailMessages(hub.language).teamFooter }, { link: unsubscribe, label: unsubscribe }]
		: blocks;
	const plain = all.map((block) => {
		if ("paragraph" in block) return block.paragraph;
		if ("quote" in block) return block.quote.replace(/^/gm, "> ");
		if ("link" in block) return `${block.label}: ${block.link}`;
		return block.links.map((link) => `- ${link.label}: ${link.href}`).join("\n");
	});
	const html = all.map((block) => {
		if ("paragraph" in block) return `<p>${escapeHtml(block.paragraph)}</p>`;
		if ("quote" in block) {
			return `<blockquote style="white-space:pre-wrap;border-left:3px solid #ccc;margin:0;padding-left:12px">${escapeHtml(block.quote)}</blockquote>`;
		}
		if ("link" in block) return `<p><a href="${escapeHtml(block.link)}">${escapeHtml(block.label)}</a></p>`;
		const items = block.links.map(
			(link) => `<li><a href="${escapeHtml(link.href)}">${escapeHtml(link.label)}</a></li>`,
		);
		return `<ul>${items.join("")}</ul>`;
	});
	const signature = emailMessages(hub.language).signature(hub.name);
	return {
		subject: `[${hub.name}] ${subject}`,
		text: `${plain.join("\n\n")}\n\n-- \n${signature}\n`,
		html: `<!doctype html><html><body style="font-family:sans-serif;line-height:1.5">${html.join("")}<p style="color:#666">${escapeHtml(signature)}</p></body></html>`,
		headers: team ? { "List-Unsubscribe": `<${unsubscribe}>` } : {},
	};
}

const reportBlocks = (hub: EmailHub, report: EmailReport): Block[] => [
	...(report.excerpt ? [{ quote: report.excerpt }] : []),
	{ paragraph: emailMessages(hub.language).page(report.pageUrl) },
	{ link: reportLink(hub, report.id), label: emailMessages(hub.language).openReport },
];

const formatDay = (language: Language, date: Date) =>
	`${new Intl.DateTimeFormat(language, { dateStyle: "long", timeStyle: "short", timeZone: "UTC" }).format(date)} UTC`;

/** The invitation (spec §6.4): who invites, as what, the link and until when it works. */
export function invitationEmail(
	hub: EmailHub,
	invite: { inviter: string | null; role: "admin" | "member"; link: string; expiresAt: Date },
): EmailContent {
	return compose(
		hub,
		emailMessages(hub.language).invitation.subject(invite.inviter),
		[
			{ paragraph: emailMessages(hub.language).invitation.body(invite.inviter, hub.name, invite.role) },
			{ link: invite.link, label: emailMessages(hub.language).invitation.action },
			{ paragraph: emailMessages(hub.language).invitation.expires(formatDay(hub.language, invite.expiresAt)) },
		],
		false,
	);
}

/** The warning after a password change, to the account's owner. */
export function passwordChangedEmail(hub: EmailHub, person: { name: string }): EmailContent {
	return compose(
		hub,
		emailMessages(hub.language).passwordChanged.subject,
		[
			{ paragraph: emailMessages(hub.language).passwordChanged.body(person.name, hub.name) },
			{ paragraph: emailMessages(hub.language).passwordChanged.warning },
			{ link: `${hub.url}/sign-in`, label: emailMessages(hub.language).passwordChanged.action },
		],
		false,
	);
}

/** The warning after a new API key, to its owner (spec §10.1): its name and prefix, never the key. */
export function apiKeyCreatedEmail(
	hub: EmailHub,
	{ name, keyName, prefix }: { name: string; keyName: string; prefix: string },
): EmailContent {
	const texts = emailMessages(hub.language).apiKeyCreated;
	return compose(
		hub,
		texts.subject,
		[
			{ paragraph: texts.body(name, hub.name, keyName, `${prefix}…`) },
			{ paragraph: texts.warning },
			{ link: `${hub.url}/profile/keys`, label: texts.action },
		],
		false,
	);
}

/** The warning after two-factor was turned off on an account (spec §10.1), saying who turned it off. */
export function twoFactorDisabledEmail(
	hub: EmailHub,
	{ name, by }: { name: string; by: TwoFactorDisabledBy },
): EmailContent {
	const texts = emailMessages(hub.language).twoFactorDisabled;
	return compose(
		hub,
		texts.subject,
		[
			{ paragraph: texts.body(name, hub.name, by) },
			{ paragraph: texts.warning },
			{ link: `${hub.url}/sign-in`, label: texts.action },
		],
		false,
	);
}

/** An e-mailed link (spec §6.2): the link, how long it works, and what to do when one did not ask for it. */
export interface EmailedLink {
	name: string;
	link: string;
	minutes: number;
}

function linkEmail(hub: EmailHub, texts: EmailMessages["passwordReset"], { name, link, minutes }: EmailedLink) {
	return compose(
		hub,
		texts.subject,
		[
			{ paragraph: texts.body(name, hub.name) },
			{ link, label: texts.action },
			{ paragraph: texts.expires(emailMessages(hub.language).duration(minutes)) },
		],
		false,
	);
}

/** The link to choose a new password, from "Forgot your password?". */
export function passwordResetEmail(hub: EmailHub, link: EmailedLink): EmailContent {
	return linkEmail(hub, emailMessages(hub.language).passwordReset, link);
}

/** The link to sign in without a password, from "E-mail me a sign-in link". */
export function signInLinkEmail(hub: EmailHub, link: EmailedLink): EmailContent {
	return linkEmail(hub, emailMessages(hub.language).signInLink, link);
}

/** Settings → E-mail's test e-mail. */
export function testEmail(hub: EmailHub): EmailContent {
	return compose(
		hub,
		emailMessages(hub.language).test.subject,
		[
			{ paragraph: emailMessages(hub.language).test.body(hub.name) },
			{ link: hub.url, label: emailMessages(hub.language).test.action },
		],
		false,
	);
}

/** A new report, to those who follow the project's new reports (spec §10.1); the reporter is "a visitor". */
export function newReportEmail(hub: EmailHub, { project, report }: { project: EmailProject; report: EmailReport }) {
	return compose(
		hub,
		emailMessages(hub.language).newReport.subject(report.number, project.name),
		[
			{ paragraph: emailMessages(hub.language).newReport.body(report.number, project.name) },
			...reportBlocks(hub, report),
		],
		true,
	);
}

// One report with its excerpt, or the links of the reports of one bulk action.
function reportsBlocks(hub: EmailHub, reports: EmailReport[]): Block[] {
	const [only] = reports;
	if (reports.length === 1 && only) return reportBlocks(hub, only);
	return [
		{
			links: reports.map((report) => ({
				href: reportLink(hub, report.id),
				label: emailMessages(hub.language).assigned.report(report.number),
			})),
		},
	];
}

/** Reports given to someone by `actor`: one, or several from one bulk action. */
export function assignedEmail(
	hub: EmailHub,
	{ actor, project, reports }: { actor: string; project: EmailProject; reports: EmailReport[] },
): EmailContent {
	const blocks = reportsBlocks(hub, reports);
	return compose(
		hub,
		emailMessages(hub.language).assigned.subject(
			actor,
			reports.map((report) => report.number),
			project.name,
		),
		[{ paragraph: emailMessages(hub.language).assigned.body(actor, reports.length, project.name) }, ...blocks],
		true,
	);
}

/**
 * The status `actor` gave to reports assigned to the recipient (spec §10.1): one, or several from one bulk action;
 * `status` is its name.
 */
export function statusChangedEmail(
	hub: EmailHub,
	{ actor, project, status, reports }: { actor: string; project: EmailProject; status: string; reports: EmailReport[] },
): EmailContent {
	const numbers = reports.map((report) => report.number);
	return compose(
		hub,
		emailMessages(hub.language).statusChanged.subject(actor, numbers, status, project.name),
		[
			{ paragraph: emailMessages(hub.language).statusChanged.body(actor, numbers, status, project.name) },
			...reportsBlocks(hub, reports),
		],
		true,
	);
}

/** A note of `actor` mentioning the recipient, with the note cut as the excerpt (empty for none). */
export function mentionedEmail(
	hub: EmailHub,
	{ actor, project, report, note }: { actor: string; project: EmailProject; report: EmailReport; note: string },
): EmailContent {
	return compose(
		hub,
		emailMessages(hub.language).mentioned.subject(actor, report.number, project.name),
		[
			{ paragraph: emailMessages(hub.language).mentioned.body(actor, report.number, project.name) },
			...(note ? [{ quote: note }] : []),
			{ link: reportLink(hub, report.id), label: emailMessages(hub.language).openReport },
		],
		true,
	);
}
