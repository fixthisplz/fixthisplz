import { and, eq } from "drizzle-orm";
import { EMAILED_LINK_PATHS, type LinkKind } from "../../shared/email-links.js";
import type { NotificationEvent } from "../../shared/notifications.js";
import type { DeliverySettings } from "../../shared/settings-values.js";
import { findOpenInvitation, hashInvitationToken, invitationLink } from "../auth/invitations.js";
import type { Config } from "../config.js";
import type { Sealer } from "../crypto.js";
import type { HubDatabase } from "../db/database.js";
import { noteMentions, reportActivity, user } from "../db/schema/index.js";
import type { JobHandler, JobOutcome } from "../jobs/worker.js";
import { gets } from "../notification-prefs.js";
import { languageFor } from "../preferences.js";
import { findReport } from "../reports.js";
import { emailHub } from "../settings.js";
import { emailMessages, type TwoFactorDisabledBy } from "./email-messages.js";
import {
	apiKeyCreatedEmail,
	assignedEmail,
	cutText,
	type EmailContent,
	type EmailHub,
	type EmailReport,
	invitationEmail,
	mentionedEmail,
	newReportEmail,
	passwordChangedEmail,
	passwordResetEmail,
	signInLinkEmail,
	statusChangedEmail,
	twoFactorDisabledEmail,
} from "./email-templates.js";
import type { EventReport, HubEvent } from "./events.js";
import { MailError, type Mailers } from "./mailer.js";

type EventOf<T extends HubEvent["type"]> = Extract<HubEvent, { type: T }>;

/**
 * An `email.send` job (spec §10.1). The recipient's address is read when it is sent, so an e-mail follows the account
 * as it is then; an invitation and an e-mailed link (spec §6.2) carry their token, sealed (`jobSealer()`), a link also
 * when it was issued (ISO). A team e-mail carries the event it comes from.
 */
export type EmailPayload =
	| { template: "invitation"; invitationId: number; sealedToken: string }
	| { template: LinkKind; userId: string; sealedToken: string; issuedAt: string }
	| { template: "passwordChanged"; userId: string }
	| { template: "apiKeyCreated"; userId: string; keyName: string; prefix: string }
	| { template: "twoFactorDisabled"; userId: string; by: TwoFactorDisabledBy }
	| { template: "newReport"; userId: string; event: EventOf<"report.created"> }
	| { template: "assigned"; userId: string; event: EventOf<"report.assigned"> }
	| { template: "mentioned"; userId: string; event: EventOf<"note.mentioned"> }
	| { template: "statusChanged"; userId: string; event: EventOf<"report.status_changed"> };

type TeamPayload = Extract<EmailPayload, { event: HubEvent }>;

/** What an e-mail job needs: the database, the hub's URL, the hub's mailers and the sealer of job payloads. */
export interface EmailJobDeps {
	db: HubDatabase;
	config: Config;
	mailers: Mailers;
	jobSealer: Sealer;
}

// A person's e-mail is in their language (their choice, else the hub's default), an invitation in the hub's default.
const inLanguageOf = (db: HubDatabase, hub: EmailHub, userId: string): EmailHub => ({
	...hub,
	language: languageFor(db, userId, undefined),
});

// The e-mail to send, with its address, or why none is sent any more.
type Prepared = { to: string; content: EmailContent } | { skip: string };

function prepareInvitation(
	{ db, config, jobSealer }: EmailJobDeps,
	hub: EmailHub,
	payload: Extract<EmailPayload, { template: "invitation" }>,
	now: Date,
): Prepared {
	const entry = findOpenInvitation(db, payload.invitationId);
	if (!entry) return { skip: "Invitation no longer open" };
	if (entry.invitation.expiresAt <= now) return { skip: "Invitation expired" };
	const token = jobSealer.open(payload.sealedToken);
	// A resent invitation has a new token: this e-mail's link no longer works, the resent one carries the new link.
	if (hashInvitationToken(token) !== entry.invitation.tokenHash) return { skip: "Invitation resent" };
	const { email, role, expiresAt } = entry.invitation;
	const link = invitationLink(config.url, token);
	return { to: email, content: invitationEmail(hub, { inviter: entry.inviter, role, link, expiresAt }) };
}

function preparePasswordChanged(db: HubDatabase, hub: EmailHub, userId: string): Prepared {
	const person = db.select({ name: user.name, email: user.email }).from(user).where(eq(user.id, userId)).get();
	if (!person) return { skip: "Recipient gone" };
	return { to: person.email, content: passwordChangedEmail(inLanguageOf(db, hub, userId), person) };
}

function prepareApiKeyCreated(
	db: HubDatabase,
	hub: EmailHub,
	{ userId, keyName, prefix }: Extract<EmailPayload, { template: "apiKeyCreated" }>,
): Prepared {
	const person = db.select({ name: user.name, email: user.email }).from(user).where(eq(user.id, userId)).get();
	if (!person) return { skip: "Recipient gone" };
	return {
		to: person.email,
		content: apiKeyCreatedEmail(inLanguageOf(db, hub, userId), { name: person.name, keyName, prefix }),
	};
}

function prepareTwoFactorDisabled(
	db: HubDatabase,
	hub: EmailHub,
	{ userId, by }: Extract<EmailPayload, { template: "twoFactorDisabled" }>,
): Prepared {
	const person = db.select({ name: user.name, email: user.email }).from(user).where(eq(user.id, userId)).get();
	if (!person) return { skip: "Recipient gone" };
	return {
		to: person.email,
		content: twoFactorDisabledEmail(inLanguageOf(db, hub, userId), { name: person.name, by }),
	};
}

// An e-mailed link, unless it expired while it waited (the lifetime as set now) or its account is gone.
function prepareLink(
	{ db, config, jobSealer }: EmailJobDeps,
	hub: EmailHub,
	payload: Extract<EmailPayload, { template: LinkKind }>,
	now: Date,
	{ authLinkMinutes }: DeliverySettings,
): Prepared {
	if (now.getTime() - Date.parse(payload.issuedAt) > authLinkMinutes * 60_000) return { skip: "Link expired" };
	const person = db.select({ name: user.name, email: user.email }).from(user).where(eq(user.id, payload.userId)).get();
	if (!person) return { skip: "Recipient gone" };
	const token = jobSealer.open(payload.sealedToken);
	const link = `${config.url}${EMAILED_LINK_PATHS[payload.template]}${encodeURIComponent(token)}`;
	const template = payload.template === "passwordReset" ? passwordResetEmail : signInLinkEmail;
	const content = template(inLanguageOf(db, hub, payload.userId), {
		name: person.name,
		link,
		minutes: authLinkMinutes,
	});
	return { to: person.email, content };
}

const EVENT_OF: Record<TeamPayload["template"], NotificationEvent> = {
	newReport: "newReports",
	assigned: "assigned",
	mentioned: "mentioned",
	statusChanged: "statusChanged",
};

// A team e-mail as things stand now (spec §10.1): none for someone who lost the right or the wish to get it, for a
// deleted report, for a report no longer theirs (assigned, or whose status changed), or for a mention since removed.
// The excerpts follow the setting.
function prepareTeam(
	db: HubDatabase,
	hubDefault: EmailHub,
	payload: TeamPayload,
	settings: DeliverySettings,
): Prepared {
	const hub = inLanguageOf(db, hubDefault, payload.userId);
	const recipient = db.select({ email: user.email }).from(user).where(eq(user.id, payload.userId)).get();
	if (!recipient) return { skip: "Recipient gone" };
	const { event, userId } = payload;
	if (!gets(db, userId, event.project.id, EVENT_OF[payload.template], "email")) {
		return { skip: "Not wanted any more" };
	}
	const excerpt = (value: string) => cutText(value, settings.emailExcerptLength);
	const asEmail = ({ id, number, pageUrl, description }: EventReport): EmailReport => ({
		id,
		number,
		pageUrl,
		excerpt: excerpt(description),
	});
	const actor = event.actor?.name ?? emailMessages(hub.language).formerMember;
	const { project } = event;
	const reports = event.reports.filter((report) => findReport(db, report.id) !== undefined);
	const [first] = reports;
	if (!first) return { skip: "Report deleted" };
	const to = recipient.email;

	if (payload.template === "newReport")
		return { to, content: newReportEmail(hub, { project, report: asEmail(first) }) };
	if (payload.template === "assigned" || payload.template === "statusChanged") {
		const still = reports.filter((report) => findReport(db, report.id)?.assigneeId === userId);
		if (still.length === 0) return { skip: "No longer assigned" };
		if (payload.template === "assigned") {
			return { to, content: assignedEmail(hub, { actor, project, reports: still.map(asEmail) }) };
		}
		const { key, label } = payload.event.change.to;
		const status = label ?? emailMessages(hub.language).statuses[key] ?? key;
		return { to, content: statusChangedEmail(hub, { actor, project, status, reports: still.map(asEmail) }) };
	}
	const noteId = payload.event.change.noteId;
	const mention = db
		.select({ body: reportActivity.body })
		.from(noteMentions)
		.innerJoin(reportActivity, eq(reportActivity.id, noteMentions.activityId))
		.where(and(eq(noteMentions.activityId, noteId), eq(noteMentions.userId, userId)))
		.get();
	if (!mention) return { skip: "Mention gone" };
	const note = excerpt(mention.body ?? "");
	return { to, content: mentionedEmail(hub, { actor, project, report: asEmail(first), note }) };
}

/**
 * The `email.send` handler: builds the e-mail as things stand now (skipped when its reason is gone), then sends it
 * with the mailer of the moment; while e-mail is off it fails ("E-mail is off"). An SMTP 5xx answer is dead at once,
 * anything else retried; errors are fixed texts (`MailError.detail`). Once done, only the template and whom it was for
 * stay; a dead one keeps all, so it can be retried.
 */
export function emailHandler(deps: EmailJobDeps): JobHandler<"email.send"> {
	return {
		async run(payload, _job, { now, settings }): Promise<JobOutcome> {
			// Dead e-mails lost their secret fields before they kept their payload: retried, they cannot be built.
			const trimmed =
				payload.template === "passwordChanged" ||
				payload.template === "apiKeyCreated" ||
				payload.template === "twoFactorDisabled"
					? false
					: "event" in payload
						? !payload.event
						: !payload.sealedToken;
			if (trimmed) {
				return { status: "fail", error: "Cannot be sent again" };
			}
			const mailer = deps.mailers.current();
			if (!mailer) return { status: "fail", error: "E-mail is off" };
			const hub = emailHub(deps.db, deps.config.url);
			const prepared =
				payload.template === "invitation"
					? prepareInvitation(deps, hub, payload, now)
					: payload.template === "passwordChanged"
						? preparePasswordChanged(deps.db, hub, payload.userId)
						: payload.template === "apiKeyCreated"
							? prepareApiKeyCreated(deps.db, hub, payload)
							: payload.template === "twoFactorDisabled"
								? prepareTwoFactorDisabled(deps.db, hub, payload)
								: "sealedToken" in payload
									? prepareLink(deps, hub, payload, now, settings)
									: prepareTeam(deps.db, hub, payload, settings);
			if ("skip" in prepared) return { status: "skip", reason: prepared.skip };
			try {
				await mailer.send({ to: prepared.to, ...prepared.content });
				return { status: "done" };
			} catch (error) {
				if (!(error instanceof MailError)) throw error;
				return error.permanent ? { status: "fail", error: error.detail } : { status: "retry", error: error.detail };
			}
		},
		finishedPayload: finishedEmail,
	};
}

// Once done, only the template and whom the e-mail was for stay.
function finishedEmail(payload: EmailPayload): object {
	return payload.template === "invitation"
		? { template: payload.template, invitationId: payload.invitationId }
		: { template: payload.template, userId: payload.userId };
}
