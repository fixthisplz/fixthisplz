import { emailMessages } from "./email-messages.js";

const text = emailMessages;

/** An e-mail ready to send, without its recipient. */
export interface EmailContent {
	subject: string;
	text: string;
	html: string;
	/** Extra headers: `List-Unsubscribe` on team e-mails, none on account e-mails. */
	headers: Record<string, string>;
}

/** What every e-mail names: the hub's name (Settings → General) and its public URL (`FIXTHISPLZ_URL`). */
export interface EmailHub {
	name: string;
	url: string;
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
		? [...blocks, { paragraph: text.teamFooter }, { link: unsubscribe, label: unsubscribe }]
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
	const signature = text.signature(hub.name);
	return {
		subject: `[${hub.name}] ${subject}`,
		text: `${plain.join("\n\n")}\n\n-- \n${signature}\n`,
		html: `<!doctype html><html><body style="font-family:sans-serif;line-height:1.5">${html.join("")}<p style="color:#666">${escapeHtml(signature)}</p></body></html>`,
		headers: team ? { "List-Unsubscribe": `<${unsubscribe}>` } : {},
	};
}

const reportBlocks = (hub: EmailHub, report: EmailReport): Block[] => [
	...(report.excerpt ? [{ quote: report.excerpt }] : []),
	{ paragraph: text.page(report.pageUrl) },
	{ link: reportLink(hub, report.id), label: text.openReport },
];

const formatDay = (date: Date) =>
	`${new Intl.DateTimeFormat("en", { dateStyle: "long", timeStyle: "short", timeZone: "UTC" }).format(date)} UTC`;

/** The invitation (spec §6.4): who invites, as what, the link and until when it works. */
export function invitationEmail(
	hub: EmailHub,
	invite: { inviter: string | null; role: "admin" | "member"; link: string; expiresAt: Date },
): EmailContent {
	return compose(
		hub,
		text.invitation.subject(invite.inviter),
		[
			{ paragraph: text.invitation.body(invite.inviter, hub.name, invite.role) },
			{ link: invite.link, label: text.invitation.action },
			{ paragraph: text.invitation.expires(formatDay(invite.expiresAt)) },
		],
		false,
	);
}

/** The warning after a password change, to the account's owner. */
export function passwordChangedEmail(hub: EmailHub, person: { name: string }): EmailContent {
	return compose(
		hub,
		text.passwordChanged.subject,
		[
			{ paragraph: text.passwordChanged.body(person.name, hub.name) },
			{ paragraph: text.passwordChanged.warning },
			{ link: `${hub.url}/sign-in`, label: text.passwordChanged.action },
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

function linkEmail(hub: EmailHub, texts: typeof text.passwordReset, { name, link, minutes }: EmailedLink) {
	return compose(
		hub,
		texts.subject,
		[
			{ paragraph: texts.body(name, hub.name) },
			{ link, label: texts.action },
			{ paragraph: texts.expires(text.duration(minutes)) },
		],
		false,
	);
}

/** The link to choose a new password, from "Forgot your password?". */
export function passwordResetEmail(hub: EmailHub, link: EmailedLink): EmailContent {
	return linkEmail(hub, text.passwordReset, link);
}

/** The link to sign in without a password, from "E-mail me a sign-in link". */
export function signInLinkEmail(hub: EmailHub, link: EmailedLink): EmailContent {
	return linkEmail(hub, text.signInLink, link);
}

/** Settings → E-mail's test e-mail. */
export function testEmail(hub: EmailHub): EmailContent {
	return compose(
		hub,
		text.test.subject,
		[{ paragraph: text.test.body(hub.name) }, { link: hub.url, label: text.test.action }],
		false,
	);
}

/** A new report, to those who follow the project's new reports (spec §10.1); the reporter is "a visitor". */
export function newReportEmail(hub: EmailHub, { project, report }: { project: EmailProject; report: EmailReport }) {
	return compose(
		hub,
		text.newReport.subject(report.number, project.name),
		[{ paragraph: text.newReport.body(report.number, project.name) }, ...reportBlocks(hub, report)],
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
				label: text.assigned.report(report.number),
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
		text.assigned.subject(
			actor,
			reports.map((report) => report.number),
			project.name,
		),
		[{ paragraph: text.assigned.body(actor, reports.length, project.name) }, ...blocks],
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
		text.statusChanged.subject(actor, numbers, status, project.name),
		[{ paragraph: text.statusChanged.body(actor, numbers, status, project.name) }, ...reportsBlocks(hub, reports)],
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
		text.mentioned.subject(actor, report.number, project.name),
		[
			{ paragraph: text.mentioned.body(actor, report.number, project.name) },
			...(note ? [{ quote: note }] : []),
			{ link: reportLink(hub, report.id), label: text.openReport },
		],
		true,
	);
}
