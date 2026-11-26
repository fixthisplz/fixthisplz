import { and, asc, eq, isNull } from "drizzle-orm";
import type {
	NotificationChannel,
	NotificationEvent,
	NotificationPrefs,
	NotificationPrefsUpdate,
} from "../shared/notifications.js";
import { type Actor, can, loadActor, visibleProjects } from "./access.js";
import type { HubDatabase } from "./db/database.js";
import { notificationPrefs, projects } from "./db/schema/index.js";

type PrefsRow = typeof notificationPrefs.$inferSelect;

// The columns of each event, by e-mail and in the hub; "new reports" is also the one a project row overrides.
const COLUMNS = {
	newReports: { email: "onNew", hub: "hubOnNew" },
	assigned: { email: "onAssigned", hub: "hubOnAssigned" },
	mentioned: { email: "onMentioned", hub: "hubOnMentioned" },
	statusChanged: { email: "onStatusChanged", hub: "hubOnStatusChanged" },
} as const satisfies Record<NotificationEvent, Record<NotificationChannel, keyof PrefsRow>>;

const events = Object.keys(COLUMNS) as NotificationEvent[];

// A hub-wide choice: the stored one, else its default (spec §5.1): all on in the hub; by e-mail new reports for admins
// only and status changes off.
function hubWide(row: PrefsRow | undefined, actor: Actor, event: NotificationEvent, channel: NotificationChannel) {
	const stored = row?.[COLUMNS[event][channel]];
	if (typeof stored === "boolean") return stored;
	if (channel === "hub") return true;
	if (event === "newReports") return actor.role === "admin";
	return event !== "statusChanged";
}

const hubRowOf = (db: HubDatabase, userId: string) =>
	db
		.select()
		.from(notificationPrefs)
		.where(and(eq(notificationPrefs.userId, userId), isNull(notificationPrefs.projectId)))
		.get();

// The projects whose reports the person reads, by name: the only ones their choices may name (spec §6.3).
const readableProjects = (db: HubDatabase, actor: Actor) =>
	db
		.select({ projectId: projects.id, name: projects.name, color: projects.color })
		.from(projects)
		.where(visibleProjects(actor, projects.id, "reports", "read"))
		.orderBy(asc(projects.name), asc(projects.id))
		.all();

/**
 * A person's choices (spec §5.1), each stored or default; a project's row overrides "new reports" there, each channel
 * on its own (null: follow). Projects whose reports they no longer read are left out.
 */
export function readNotificationPrefs(db: HubDatabase, actor: Actor): Omit<NotificationPrefs, "emailEnabled"> {
	const rows = db.select().from(notificationPrefs).where(eq(notificationPrefs.userId, actor.id)).all();
	const hubRow = rows.find((row) => row.projectId === null);
	const overrides = new Map(rows.flatMap((row) => (row.projectId === null ? [] : [[row.projectId, row]])));
	const choices = Object.fromEntries(
		events.map((event) => [
			event,
			{ hub: hubWide(hubRow, actor, event, "hub"), email: hubWide(hubRow, actor, event, "email") },
		]),
	) as NotificationPrefs["choices"];
	return {
		choices,
		projects: readableProjects(db, actor).map((project) => {
			const row = overrides.get(project.projectId);
			return { ...project, hub: row?.hubOnNew ?? null, email: row?.onNew ?? null };
		}),
	};
}

/**
 * Replaces all of a person's choices in one transaction: the hub-wide row, and one row per project that does not
 * follow it on both channels (rows of projects no longer readable go). `"unknown_project"`, nothing written, for a
 * project whose reports they do not read, whether it exists or not.
 */
export function replaceNotificationPrefs(
	db: HubDatabase,
	actor: Actor,
	{ choices, projects: chosen }: NotificationPrefsUpdate,
): "unknown_project" | undefined {
	return db.transaction((tx) => {
		const readable = new Set(readableProjects(db, actor).map((project) => project.projectId));
		if (chosen.some((project) => !readable.has(project.projectId))) return "unknown_project";
		const hubRow = Object.fromEntries(
			events.flatMap((event) => [
				[COLUMNS[event].email, choices[event].email],
				[COLUMNS[event].hub, choices[event].hub],
			]),
		);
		tx.delete(notificationPrefs).where(eq(notificationPrefs.userId, actor.id)).run();
		tx.insert(notificationPrefs)
			.values([
				{ userId: actor.id, projectId: null, ...hubRow },
				...chosen.flatMap(({ projectId, hub, email }) =>
					hub === null && email === null ? [] : [{ userId: actor.id, projectId, onNew: email, hubOnNew: hub }],
				),
			])
			.run();
		return undefined;
	});
}

/** Whether the person wants to be told of this event about a project on this channel, by their choices now. */
export function wants(
	db: HubDatabase,
	actor: Actor,
	projectId: number,
	event: NotificationEvent,
	channel: NotificationChannel,
): boolean {
	const hubRow = hubRowOf(db, actor.id);
	if (event === "newReports") {
		const override = db
			.select()
			.from(notificationPrefs)
			.where(and(eq(notificationPrefs.userId, actor.id), eq(notificationPrefs.projectId, projectId)))
			.get()?.[COLUMNS.newReports[channel]];
		if (typeof override === "boolean") return override;
	}
	return hubWide(hubRow, actor, event, channel);
}

/**
 * Whether the person is told of this event about the project on this channel as things stand now (spec §10.1,
 * §10.2): their account exists, they read the project's reports (write them, for an assignment) and want it there.
 */
export function gets(
	db: HubDatabase,
	userId: string,
	projectId: number,
	event: NotificationEvent,
	channel: NotificationChannel,
): boolean {
	const actor = loadActor(db, userId);
	if (!actor) return false;
	const level = event === "assigned" ? "write" : "read";
	return can(actor, projectId, "reports", level) && wants(db, actor, projectId, event, channel);
}
