import { and, asc, eq, type SQL } from "drizzle-orm";
import type { Assignee, ReportActivityEntry } from "../shared/reports.js";
import type { HubDatabase } from "./db/database.js";
import { noteMentions, reportActivity, user } from "./db/schema/index.js";
import { queueMentions } from "./notify/events.js";
import type { ReportRow } from "./reports.js";
import { listProjectMembers } from "./team.js";

/** A note as written or edited: its body, already trimmed and bounded, and the ids of the people it mentions. */
export interface NoteContent {
	body: string;
	mentions: string[];
}

/** A `report_activity` row. */
export type ActivityRow = typeof reportActivity.$inferSelect;

function selectActivity(db: HubDatabase, condition: SQL): ReportActivityEntry[] {
	const mentions = db
		.select({ activityId: noteMentions.activityId, id: user.id, name: user.name })
		.from(noteMentions)
		.innerJoin(reportActivity, eq(reportActivity.id, noteMentions.activityId))
		.innerJoin(user, eq(user.id, noteMentions.userId))
		.where(condition)
		.orderBy(asc(user.name), asc(user.id))
		.all();
	return db
		.select({
			id: reportActivity.id,
			at: reportActivity.at,
			kind: reportActivity.kind,
			userId: user.id,
			userName: user.name,
			fromValue: reportActivity.fromValue,
			toValue: reportActivity.toValue,
			body: reportActivity.body,
			editedAt: reportActivity.editedAt,
		})
		.from(reportActivity)
		.leftJoin(user, eq(user.id, reportActivity.userId))
		.where(condition)
		.orderBy(asc(reportActivity.at), asc(reportActivity.id))
		.all()
		.map(({ at, userId, userName, editedAt, ...entry }) => ({
			...entry,
			at: at.toISOString(),
			user: userId === null || userName === null ? null : { id: userId, name: userName },
			editedAt: editedAt?.toISOString() ?? null,
			mentions: mentions.flatMap(({ activityId, id, name }) => (activityId === entry.id ? [{ id, name }] : [])),
		}));
}

function entryOf(db: HubDatabase, id: number): ReportActivityEntry {
	const [entry] = selectActivity(db, eq(reportActivity.id, id));
	if (!entry) throw new Error("The note just written is missing");
	return entry;
}

/** A report's history, oldest first, with each author's name (a deleted author shows as none) and each note's mentions. */
export function listReportActivity(db: HubDatabase, reportId: number): ReportActivityEntry[] {
	return selectActivity(db, eq(reportActivity.reportId, reportId));
}

/** Who a note on the project's reports can mention: the people who read them, in `listProjectMembers()` order. */
export function listMentionable(db: HubDatabase, projectId: number): Assignee[] {
	return listProjectMembers(db, projectId).flatMap(({ id, name, rights }) =>
		rights.reports === "none" ? [] : [{ id, name }],
	);
}

// Whether every mentioned person reads the project's reports (a deleted account is no one), or is in `kept`: the people
// a note being edited already mentions, kept even once they lost access so that the note stays editable.
function canMention(db: HubDatabase, projectId: number, mentions: string[], kept: string[] = []): boolean {
	const allowed = new Set([...listMentionable(db, projectId).map((person) => person.id), ...kept]);
	return mentions.every((id) => allowed.has(id));
}

function writeMentions(db: HubDatabase, activityId: number, mentions: string[]): void {
	db.delete(noteMentions).where(eq(noteMentions.activityId, activityId)).run();
	if (mentions.length > 0) {
		db.insert(noteMentions)
			.values(mentions.map((userId) => ({ activityId, userId })))
			.run();
	}
}

/**
 * Adds an internal note to a report's history with the people it mentions, and queues their `note.mentioned` event,
 * in one transaction. `"mentions"` when one of them does not read the project's reports; nothing is written then.
 */
export function addReportNote(
	db: HubDatabase,
	row: ReportRow,
	userId: string,
	{ body, mentions }: NoteContent,
): ReportActivityEntry | "mentions" {
	return db.transaction(() => {
		if (!canMention(db, row.projectId, mentions)) return "mentions";
		const { id } = db
			.insert(reportActivity)
			.values({ reportId: row.id, userId, kind: "note", body })
			.returning({ id: reportActivity.id })
			.get();
		writeMentions(db, id, mentions);
		queueMentions(db, row, userId, id, mentions);
		return entryOf(db, id);
	});
}

/** The note `noteId` of this report; undefined when there is none (another report's, or an entry that is not a note). */
export function findNote(db: HubDatabase, row: ReportRow, noteId: number): ActivityRow | undefined {
	return db
		.select()
		.from(reportActivity)
		.where(and(eq(reportActivity.id, noteId), eq(reportActivity.reportId, row.id), eq(reportActivity.kind, "note")))
		.get();
}

/**
 * Replaces a note's body and mentions and dates the edit, in one transaction; `"mentions"` as for `addReportNote()`,
 * except that the people the note already mentions may stay mentioned. Only the people it newly mentions are notified.
 */
export function editReportNote(
	db: HubDatabase,
	row: ReportRow,
	note: ActivityRow,
	{ body, mentions }: NoteContent,
): ReportActivityEntry | "mentions" {
	return db.transaction(() => {
		const already = db
			.select({ userId: noteMentions.userId })
			.from(noteMentions)
			.where(eq(noteMentions.activityId, note.id))
			.all()
			.map((mention) => mention.userId);
		if (!canMention(db, row.projectId, mentions, already)) return "mentions";
		db.update(reportActivity).set({ body, editedAt: new Date() }).where(eq(reportActivity.id, note.id)).run();
		writeMentions(db, note.id, mentions);
		if (note.userId) {
			const kept = new Set(already);
			queueMentions(
				db,
				row,
				note.userId,
				note.id,
				mentions.filter((id) => !kept.has(id)),
			);
		}
		return entryOf(db, note.id);
	});
}

/** Deletes a note with its mentions, and records a `note_deleted` entry by whoever deleted it, in one transaction. */
export function deleteReportNote(db: HubDatabase, row: ReportRow, note: ActivityRow, userId: string): void {
	db.transaction(() => {
		db.delete(reportActivity).where(eq(reportActivity.id, note.id)).run();
		db.insert(reportActivity).values({ reportId: row.id, userId, kind: "note_deleted" }).run();
	});
}
