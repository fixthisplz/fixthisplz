import { randomBytes } from "node:crypto";
import type { MaskingSettings } from "@fixthisplz/schema";
import { and, asc, eq, gt, inArray, isNull, or } from "drizzle-orm";
import type { MemberAccess } from "../shared/access.js";
import type { ProjectColor } from "../shared/project-colors.js";
import type { Project } from "../shared/projects.js";
import { effectiveWidgetDisplay, mergeWidgetDisplay, type WidgetDisplayPatch } from "../shared/widget-display.js";
import { type Actor, can, effectiveRights, visibleProjects } from "./access.js";
import { recordAudit } from "./audit.js";
import type { HubDatabase } from "./db/database.js";
import { projectOrigins, projects, reports } from "./db/schema/index.js";
import { removeScreenshot } from "./screenshots.js";
import { seedTracker } from "./tracker.js";

/** A `projects` row. */
export type ProjectRow = typeof projects.$inferSelect;

/** How long a replaced public key keeps working, so the site can be updated without losing reports (spec §8). */
export const PUBLIC_KEY_GRACE_MS = 24 * 60 * 60 * 1000;

/** A new public key: `pk_` and 144 random bits. Public by design: it sits in the site's pages (spec §6.5). */
export function createPublicKey(): string {
	return `pk_${randomBytes(18).toString("base64url")}`;
}

/** The URL the widget sends a project's reports to (the `endpoint` option of its snippet, spec §7.1). */
export function reportEndpoint(hubUrl: string, publicKey: string): string {
	return `${hubUrl}/api/v1/projects/${publicKey}/reports`;
}

/** Where the widget reads a project's settings (its `settingsUrl` option), beside the report URL. */
export function widgetSettingsUrl(hubUrl: string, publicKey: string): string {
	return `${hubUrl}/api/v1/projects/${publicKey}/widget-settings`;
}

/** The widget's CDN build as this hub serves it (spec §12): the snippet's `import` of the hub-served form. */
export function hubWidgetUrl(hubUrl: string): string {
	return `${hubUrl}/widget.js`;
}

/** The project's masking setting, as the widget and the hub apply it. */
export function projectMasking(row: ProjectRow): MaskingSettings {
	return { enabled: row.maskingEnabled, keys: row.maskedParams };
}

/** Creates a project with the default statuses and priorities (`seedTracker()`). */
export function createProject(db: HubDatabase, values: { name: string; color: ProjectColor }): ProjectRow {
	return db.transaction(() => {
		const row = db
			.insert(projects)
			.values({ ...values, publicKey: createPublicKey() })
			.returning()
			.get();
		seedTracker(db, row.id);
		return row;
	});
}

export function findProject(db: HubDatabase, id: number): ProjectRow | undefined {
	return db.select().from(projects).where(eq(projects.id, id)).get();
}

/** The projects the actor holds any right on, by name, archived ones included. */
export function listVisibleProjects(db: HubDatabase, actor: Actor): ProjectRow[] {
	return db
		.select()
		.from(projects)
		.where(visibleProjects(actor, projects.id, "any", "read"))
		.orderBy(asc(projects.name), asc(projects.id))
		.all();
}

/**
 * Changes the fields given; archiving keeps the first archive date; `widgetDisplay` is merged into the stored values
 * (`mergeWidgetDisplay()`). The project must exist.
 */
export function updateProject(
	db: HubDatabase,
	id: number,
	changes: {
		name?: string;
		color?: ProjectColor;
		archived?: boolean;
		masking?: MaskingSettings;
		widgetDisplay?: WidgetDisplayPatch;
	},
): ProjectRow {
	const { archived, masking, widgetDisplay, ...fields } = changes;
	const current = findProject(db, id);
	if (!current) throw new Error("No such project");
	const archivedAt = archived === undefined ? current.archivedAt : archived ? (current.archivedAt ?? new Date()) : null;
	return db
		.update(projects)
		.set({
			...fields,
			archivedAt,
			...(masking && { maskingEnabled: masking.enabled, maskedParams: masking.keys }),
			...(widgetDisplay && { widgetDisplay: mergeWidgetDisplay(current.widgetDisplay, widgetDisplay) }),
		})
		.where(eq(projects.id, id))
		.returning()
		.get();
}

/**
 * Deletes a project (spec §5.1): its origins, access rows, statuses, priorities and reports (with their history) go with it by foreign
 * keys, recorded in the audit by `byUserId`; then the screenshot files of those reports, read before the row goes, are
 * removed once it is committed.
 */
export function deleteProject(db: HubDatabase, dataDir: string, id: number, byUserId: string): void {
	const withScreenshot = db.transaction((tx) => {
		recordAudit(tx, { actor: byUserId, action: "project.deleted", projectId: id });
		const rows = tx
			.select({ id: reports.id })
			.from(reports)
			.where(and(eq(reports.projectId, id), eq(reports.hasScreenshot, true)))
			.all();
		tx.delete(projects).where(eq(projects.id, id)).run();
		return rows;
	});
	for (const report of withScreenshot) removeScreenshot(dataDir, report.id);
}

/**
 * Gives the project a new public key. With `grace`, the current one keeps working for `PUBLIC_KEY_GRACE_MS`; without,
 * it stops at once. A key replaced earlier and still in its grace stops at once: only one previous key is kept.
 */
export function replacePublicKey(db: HubDatabase, id: number, { grace }: { grace: boolean }): ProjectRow {
	const current = findProject(db, id);
	if (!current) throw new Error("No such project");
	return db
		.update(projects)
		.set({
			publicKey: createPublicKey(),
			previousPublicKey: grace ? current.publicKey : null,
			previousKeyExpiresAt: grace ? new Date(Date.now() + PUBLIC_KEY_GRACE_MS) : null,
		})
		.where(eq(projects.id, id))
		.returning()
		.get();
}

/**
 * The project a widget's key opens: its current key, or the replaced one within its grace, and not archived.
 * Undefined otherwise, which the public endpoint answers as a disabled key (spec §7.1).
 */
export function projectForPublicKey(db: HubDatabase, publicKey: string): ProjectRow | undefined {
	return db
		.select()
		.from(projects)
		.where(
			and(
				isNull(projects.archivedAt),
				or(
					eq(projects.publicKey, publicKey),
					and(eq(projects.previousPublicKey, publicKey), gt(projects.previousKeyExpiresAt, new Date())),
				),
			),
		)
		.get();
}

/**
 * The project holding this key as its current or previous one, whatever its state: also archived, or with the key
 * past its grace. A key replaced without grace is forgotten, so it finds nothing.
 */
export function projectHoldingKey(db: HubDatabase, publicKey: string): ProjectRow | undefined {
	return db
		.select()
		.from(projects)
		.where(or(eq(projects.publicKey, publicKey), eq(projects.previousPublicKey, publicKey)))
		.get();
}

/** The project's allowed origins, sorted. */
export function listOrigins(db: HubDatabase, projectId: number): string[] {
	return db
		.select({ origin: projectOrigins.origin })
		.from(projectOrigins)
		.where(eq(projectOrigins.projectId, projectId))
		.orderBy(asc(projectOrigins.origin))
		.all()
		.map((row) => row.origin);
}

/** Adds a normalised origin (`normalizeOrigin()`); false when the project already has it. */
export function addOrigin(db: HubDatabase, projectId: number, origin: string): boolean {
	return db.insert(projectOrigins).values({ projectId, origin }).onConflictDoNothing().run().changes === 1;
}

/** Removes a normalised origin; false when the project did not have it. */
export function removeOrigin(db: HubDatabase, projectId: number, origin: string): boolean {
	return (
		db
			.delete(projectOrigins)
			.where(and(eq(projectOrigins.projectId, projectId), eq(projectOrigins.origin, origin)))
			.run().changes === 1
	);
}

/**
 * The API's view of a project for this actor: their rights, and the key, masking setting and widget display only with
 * `settings: read` (spec §6.3).
 */
export function describeProject(row: ProjectRow, actor: Actor, hubUrl: string): Project {
	const graceEnd = row.previousKeyExpiresAt;
	const readsSettings = can(actor, row.id, "settings", "read");
	return {
		id: row.id,
		name: row.name,
		color: row.color,
		createdAt: row.createdAt.toISOString(),
		archivedAt: row.archivedAt?.toISOString() ?? null,
		rights: effectiveRights(actor, row.id),
		key: readsSettings
			? {
					publicKey: row.publicKey,
					endpoint: reportEndpoint(hubUrl, row.publicKey),
					settingsUrl: widgetSettingsUrl(hubUrl, row.publicKey),
					widgetUrl: hubWidgetUrl(hubUrl),
					previousKeyExpiresAt: graceEnd && graceEnd.getTime() > Date.now() ? graceEnd.toISOString() : null,
				}
			: null,
		masking: readsSettings ? projectMasking(row) : null,
		widgetDisplay: readsSettings ? effectiveWidgetDisplay(row.widgetDisplay) : null,
	};
}

/** The chosen projects of a member's access that do not exist (none for every project). */
export function missingProjects(db: HubDatabase, access: MemberAccess): number[] {
	if (access.scope === "all") return [];
	const ids = access.projects.map((project) => project.projectId);
	const rows = db.select({ id: projects.id }).from(projects).where(inArray(projects.id, ids)).all();
	const existing = new Set(rows.map((row) => row.id));
	return ids.filter((id) => !existing.has(id));
}
