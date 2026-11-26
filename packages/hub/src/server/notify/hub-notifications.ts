import { and, desc, eq, isNull, lt, sql } from "drizzle-orm";
import type { HubNotification, HubNotificationKind, HubNotificationPage } from "../../shared/hub-notifications.js";
import type { NotificationChannel, NotificationEvent } from "../../shared/notifications.js";
import { type Actor, visibleProjects } from "../access.js";
import type { HubDatabase } from "../db/database.js";
import { notifications, projects, reportActivity, reports, user } from "../db/schema/index.js";
import { listMentionable } from "../notes.js";
import { gets } from "../notification-prefs.js";
import type { EventReport, HubEvent } from "./events.js";

/** The bell's page size (spec §7.2). */
export const NOTIFICATIONS_PAGE_SIZE = 30;

const DAY_MS = 86_400_000;

/** Someone an event may tell, about which of its reports: before their rights and choices on a channel are checked. */
export interface Recipient {
	userId: string;
	event: NotificationEvent;
	reports: EventReport[];
}

/**
 * Who an event may tell (spec §10.1, §10.2), the same for the bell and e-mail: a new report to every reader of the
 * project's reports; an assignment to the new assignee unless they made it; a mention to each person mentioned but
 * the author; a status change to each report's assignee (their reports grouped) unless they made it.
 * `forChannel()` then keeps those who get it there as things stand now.
 */
export function recipientsOf(db: HubDatabase, event: HubEvent): Recipient[] {
	const actorId = event.actor?.id;
	if (event.type === "report.created") {
		return listMentionable(db, event.project.id).map((person) => ({
			userId: person.id,
			event: "newReports",
			reports: event.reports,
		}));
	}
	if (event.type === "report.assigned") {
		const to = event.change.to;
		if (!to || to.id === actorId) return [];
		return [{ userId: to.id, event: "assigned", reports: event.reports }];
	}
	if (event.type === "note.mentioned") {
		return event.change.mentioned
			.filter((userId) => userId !== actorId)
			.map((userId) => ({ userId, event: "mentioned", reports: event.reports }));
	}
	const byAssignee = Map.groupBy(
		event.reports.filter((report) => report.assignee && report.assignee.id !== actorId),
		(report) => report.assignee?.id ?? "",
	);
	return [...byAssignee].map(([userId, theirs]) => ({ userId, event: "statusChanged", reports: theirs }));
}

/** The recipients who get the event on this channel as rights and choices stand now (`gets()`). */
export function forChannel(
	db: HubDatabase,
	projectId: number,
	recipients: Recipient[],
	channel: NotificationChannel,
): Recipient[] {
	return recipients.filter((recipient) => gets(db, recipient.userId, projectId, recipient.event, channel));
}

const KINDS: Record<NotificationEvent, HubNotificationKind> = {
	newReports: "new_report",
	assigned: "assigned",
	mentioned: "mentioned",
	statusChanged: "status_changed",
};

const exists = (db: HubDatabase, table: typeof reports | typeof projects | typeof reportActivity, id: number) =>
	db.select({ id: table.id }).from(table).where(eq(table.id, id)).get() !== undefined;

/**
 * Writes the bell's notifications of an event for the recipients who get them in the hub (spec §10.2), in one
 * statement, at most once per person and event; call it in the fan-out's transaction. Nothing is written for a
 * project, report or note deleted since.
 */
export function insertHubNotifications(db: HubDatabase, event: HubEvent, recipients: Recipient[], now: Date): void {
	const projectId = event.project.id;
	const [only, ...others] = event.reports;
	const reportId = only && others.length === 0 ? only.id : null;
	const activityId = event.type === "note.mentioned" ? event.change.noteId : null;
	const actorId = event.actor?.id ?? null;
	if (!exists(db, projects, projectId)) return;
	if (reportId !== null && !exists(db, reports, reportId)) return;
	if (activityId !== null && !exists(db, reportActivity, activityId)) return;
	const actorKept = actorId !== null && db.select().from(user).where(eq(user.id, actorId)).get() !== undefined;
	const rows = forChannel(db, projectId, recipients, "hub").map((recipient) => ({
		userId: recipient.userId,
		kind: KINDS[recipient.event],
		projectId,
		reportId: recipient.reports.length === 1 ? (recipient.reports[0]?.id ?? null) : null,
		activityId,
		eventId: event.id,
		actorId: actorKept ? actorId : null,
		data: {
			reports: recipient.reports.map(({ id, number }) => ({ id, number })),
			...(event.type === "report.status_changed" && {
				status: { key: event.change.to.key, label: event.change.to.label },
			}),
		},
		createdAt: now,
	}));
	if (rows.length > 0) db.insert(notifications).values(rows).onConflictDoNothing().run();
}

// A notification's reports that still exist, from its data (a bulk one has no `report_id` to cascade).
const existingReports = sql`(
	SELECT json_group_array(json_object('id', ${reports.id}, 'number', ${reports.number}))
	FROM json_each(${notifications.data}, '$.reports') AS entry
	JOIN ${reports} ON ${reports.id} = json_extract(entry.value, '$.id')
)`;
const hasReports = sql`json_array_length(${existingReports}) > 0`;

// The person's notifications the bell may show: of projects whose reports they read, with a report left.
const shown = (actor: Actor) =>
	and(
		eq(notifications.userId, actor.id),
		visibleProjects(actor, notifications.projectId, "reports", "read"),
		hasReports,
	);

/** The person's unread notifications that the bell shows. */
export function countUnreadNotifications(db: HubDatabase, actor: Actor): number {
	return (
		db
			.select({ count: sql<number>`count(*)` })
			.from(notifications)
			.where(and(shown(actor), isNull(notifications.readAt)))
			.get()?.count ?? 0
	);
}

/**
 * A page of the person's notifications, newest first (spec §10.2): only those of projects whose reports they read,
 * each with the reports still there and the actor's current name; `unread` only, after the notification `cursor`.
 */
export function listHubNotifications(
	db: HubDatabase,
	actor: Actor,
	{ unread = false, cursor }: { unread?: boolean; cursor?: number },
): HubNotificationPage {
	const rows = db
		.select({
			id: notifications.id,
			kind: notifications.kind,
			createdAt: notifications.createdAt,
			readAt: notifications.readAt,
			actorId: notifications.actorId,
			actorName: user.name,
			project: { id: projects.id, name: projects.name, color: projects.color },
			data: notifications.data,
			reports: sql<string>`${existingReports}`,
		})
		.from(notifications)
		.innerJoin(projects, eq(projects.id, notifications.projectId))
		.leftJoin(user, eq(user.id, notifications.actorId))
		.where(
			and(
				shown(actor),
				unread ? isNull(notifications.readAt) : undefined,
				cursor === undefined ? undefined : lt(notifications.id, cursor),
			),
		)
		.orderBy(desc(notifications.id))
		.limit(NOTIFICATIONS_PAGE_SIZE + 1)
		.all();
	const page = rows.slice(0, NOTIFICATIONS_PAGE_SIZE);
	const items: HubNotification[] = page.map((row) => ({
		id: row.id,
		kind: row.kind,
		createdAt: row.createdAt.toISOString(),
		readAt: row.readAt?.toISOString() ?? null,
		actor: row.actorId && row.actorName ? { id: row.actorId, name: row.actorName } : null,
		project: row.project,
		reports: JSON.parse(row.reports),
		status: row.data.status ?? null,
	}));
	return {
		notifications: items,
		next: rows.length > NOTIFICATIONS_PAGE_SIZE ? String(page.at(-1)?.id) : null,
		unread: countUnreadNotifications(db, actor),
	};
}

/** Marks one of the person's notifications read; false when the bell does not show it to them (another's, gone…). */
export function markNotificationRead(db: HubDatabase, actor: Actor, id: number, now: Date): boolean {
	const found = db
		.select({ readAt: notifications.readAt })
		.from(notifications)
		.where(and(eq(notifications.id, id), shown(actor)))
		.get();
	if (!found) return false;
	if (found.readAt === null) db.update(notifications).set({ readAt: now }).where(eq(notifications.id, id)).run();
	return true;
}

/** Marks every unread notification of the person read. */
export function markAllNotificationsRead(db: HubDatabase, actor: Actor, now: Date): void {
	db.update(notifications)
		.set({ readAt: now })
		.where(and(eq(notifications.userId, actor.id), isNull(notifications.readAt)))
		.run();
}

/** Deletes the notifications older than `retentionDays`, read or not; none when it keeps forever (`null`). */
export function pruneNotifications(db: HubDatabase, retentionDays: number | null, now: Date): void {
	if (retentionDays === null) return;
	db.delete(notifications)
		.where(lt(notifications.createdAt, new Date(now.getTime() - retentionDays * DAY_MS)))
		.run();
}
