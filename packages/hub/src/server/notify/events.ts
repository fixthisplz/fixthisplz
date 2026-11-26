import { randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { HubDatabase } from "../db/database.js";
import { priorities, projects, type reports, statuses, user } from "../db/schema/index.js";
import { enqueue } from "../jobs/queue.js";

/** A status as it was when the event happened; `label` null is the dashboard's own name of its key. */
export interface EventStatus {
	key: string;
	label: string | null;
	isDone: boolean;
	isResolved: boolean;
}

/** A priority as it was when the event happened. */
export interface EventPriority {
	key: string;
	label: string | null;
}

/** Someone of the team, by name: never their e-mail. */
export interface EventPerson {
	id: string;
	name: string;
}

/** The longest description an event keeps: the highest excerpt bound (spec §10.4); each sender cuts to its setting. */
const EVENT_DESCRIPTION_LENGTH = 1000;

/** A report as it was right after the event: no reporter data (spec §10.2), the description cut. */
export interface EventReport {
	id: number;
	number: number;
	pageUrl: string;
	description: string;
	status: EventStatus;
	priority: EventPriority;
	assignee: EventPerson | null;
}

type ReportEvent<Type extends string, From, Change> = {
	/** `evt_` and 128 random bits, so receivers drop duplicates (at least once, spec §10.3). */
	id: string;
	type: Type;
	at: string;
	/** Who caused it; null for the reporter (a new report) or a former member. */
	actor: EventPerson | null;
	project: { id: number; name: string };
	reports: (EventReport & From)[];
	change: Change;
};

/**
 * What a domain change tells the team (spec §10), with the labels and excerpt of that moment: a new report; a status
 * change (each report with its `from`, never New → Seen); an assignment (`to` null unassigns); a note's new mentions.
 * One event covers every report of one call on one project (a bulk action).
 */
export type HubEvent =
	| ReportEvent<"report.created", unknown, null>
	| ReportEvent<"report.status_changed", { from: EventStatus }, { to: EventStatus }>
	| ReportEvent<"report.assigned", { from: EventPerson | null }, { to: EventPerson | null }>
	| ReportEvent<"note.mentioned", unknown, { noteId: number; mentioned: string[] }>;

/** A new event id: `evt_` and 128 random bits in base64url. */
export function eventId(): string {
	return `evt_${randomBytes(16).toString("base64url")}`;
}

type ReportRow = typeof reports.$inferSelect;

const person = (db: HubDatabase, id: string | null): EventPerson | null =>
	id === null ? null : (db.select({ id: user.id, name: user.name }).from(user).where(eq(user.id, id)).get() ?? null);

function statusOf(db: HubDatabase, projectId: number, key: string): EventStatus {
	const found = db
		.select({ key: statuses.key, label: statuses.label, isDone: statuses.isDone, isResolved: statuses.isResolved })
		.from(statuses)
		.where(and(eq(statuses.projectId, projectId), eq(statuses.key, key)))
		.get();
	if (!found) throw new Error("A report's status is missing from its project");
	return found;
}

function snapshot(db: HubDatabase, row: ReportRow): EventReport {
	const priority = db
		.select({ key: priorities.key, label: priorities.label })
		.from(priorities)
		.where(and(eq(priorities.projectId, row.projectId), eq(priorities.key, row.priority)))
		.get();
	return {
		id: row.id,
		number: row.number,
		pageUrl: row.pageUrl,
		description: row.description.slice(0, EVENT_DESCRIPTION_LENGTH),
		status: statusOf(db, row.projectId, row.status),
		priority: priority ?? { key: row.priority, label: null },
		assignee: person(db, row.assigneeId),
	};
}

function base(db: HubDatabase, actorId: string | null, projectId: number) {
	const project = db
		.select({ id: projects.id, name: projects.name })
		.from(projects)
		.where(eq(projects.id, projectId))
		.get();
	if (!project) throw new Error("The event's project is missing");
	return { id: eventId(), at: new Date().toISOString(), actor: person(db, actorId), project };
}

/** Queues one event's `notify.fan_out` job; call it in the transaction of the change, so a refused one queues nothing. */
function queueEvent(db: HubDatabase, event: HubEvent): void {
	enqueue(db, { kind: "notify.fan_out", payload: { event } });
}

/** Queues `report.created` for a report just stored, in the transaction that stores it. */
export function queueReportCreated(db: HubDatabase, row: ReportRow): void {
	queueEvent(db, {
		...base(db, null, row.projectId),
		type: "report.created",
		reports: [snapshot(db, row)],
		change: null,
	});
}

/**
 * Queues the events of reports changed by one call, in its transaction: per project, one `report.status_changed`
 * for the reports whose status changed (New → Seen left out) and one `report.assigned` for those whose assignee did.
 */
export function queueReportChanges(
	db: HubDatabase,
	actorId: string | null,
	changed: { before: ReportRow; after: ReportRow }[],
): void {
	for (const projectId of new Set(changed.map(({ after }) => after.projectId))) {
		const ofProject = changed.filter(({ after }) => after.projectId === projectId);
		const moved = ofProject.filter(
			({ before, after }) => before.status !== after.status && !(before.status === "new" && after.status === "seen"),
		);
		const [firstMoved] = moved;
		if (firstMoved) {
			queueEvent(db, {
				...base(db, actorId, projectId),
				type: "report.status_changed",
				reports: moved.map(({ before, after }) => ({
					...snapshot(db, after),
					from: statusOf(db, projectId, before.status),
				})),
				change: { to: statusOf(db, projectId, firstMoved.after.status) },
			});
		}
		const reassigned = ofProject.filter(({ before, after }) => before.assigneeId !== after.assigneeId);
		const [firstReassigned] = reassigned;
		if (firstReassigned) {
			queueEvent(db, {
				...base(db, actorId, projectId),
				type: "report.assigned",
				reports: reassigned.map(({ before, after }) => ({
					...snapshot(db, after),
					from: person(db, before.assigneeId),
				})),
				change: { to: person(db, firstReassigned.after.assigneeId) },
			});
		}
	}
}

/** Queues `note.mentioned` for the people a note newly mentions (its author left out), in the note's transaction. */
export function queueMentions(db: HubDatabase, row: ReportRow, authorId: string, noteId: number, mentions: string[]) {
	const mentioned = mentions.filter((id) => id !== authorId);
	if (mentioned.length === 0) return;
	queueEvent(db, {
		...base(db, authorId, row.projectId),
		type: "note.mentioned",
		reports: [snapshot(db, row)],
		change: { noteId, mentioned },
	});
}
