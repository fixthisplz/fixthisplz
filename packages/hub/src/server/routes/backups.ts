import { createReadStream, statSync } from "node:fs";
import { Readable } from "node:stream";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import { backupListSchema } from "../../shared/backups.js";
import { hubErrors } from "../../shared/errors.js";
import { isAdmin } from "../access.js";
import type { RouteDeps } from "../app.js";
import { recordAudit } from "../audit.js";
import { backupFile, backupStatus, deleteBackup, isBackupBusy, listBackups, queueBackup } from "../backups.js";
import { actorOf } from "../http/actor.js";
import type { HubEnv, SignedIn } from "../http/env.js";
import { errorResponse, fail } from "../http/errors.js";
import { requireSignedIn } from "../http/session.js";

const tags = ["Backups"];
const signedOut = errorResponse("Not signed in (`hub_unauthenticated`)");
const notAdmin = errorResponse(
	"Not an admin (`hub_forbidden`), or the write is not from the hub's pages (`hub_origin_refused`, `hub_csrf_invalid`)",
);
const params = z.object({ name: z.string().max(200).openapi({ example: "fixthisplz-2026-11-26.db" }) });
const unknown = errorResponse("Not a backup the listing gives (`hub_not_found`)");

const listRoute = createRoute({
	method: "get",
	path: "/api/v1/backups",
	tags,
	summary: "The backup files and where the backups stand (admin)",
	middleware: [requireSignedIn] as const,
	responses: {
		200: { description: "The backups", content: { "application/json": { schema: backupListSchema } } },
		401: signedOut,
		403: notAdmin,
	},
});

const createBackupRoute = createRoute({
	method: "post",
	path: "/api/v1/backups",
	tags,
	summary: "Back up now: queues a manual backup, kept until an admin deletes it (admin)",
	middleware: [requireSignedIn] as const,
	responses: {
		202: {
			description: "Queued; the backup appears in the listing once written",
			content: { "application/json": { schema: z.object({ name: z.string() }) } },
		},
		401: signedOut,
		403: notAdmin,
		409: errorResponse("A backup is being written or waits (`hub_backup_running`)"),
	},
});

const downloadRoute = createRoute({
	method: "get",
	path: "/api/v1/backups/{name}",
	tags,
	summary: "Download a backup (admin, audited)",
	middleware: [requireSignedIn] as const,
	request: { params },
	responses: {
		200: {
			description: "The database file, as an attachment",
			content: { "application/octet-stream": { schema: z.string().openapi({ format: "binary" }) } },
		},
		401: signedOut,
		403: notAdmin,
		404: unknown,
	},
});

const deleteRoute = createRoute({
	method: "delete",
	path: "/api/v1/backups/{name}",
	tags,
	summary: "Delete a backup (admin, audited)",
	middleware: [requireSignedIn] as const,
	request: { params },
	responses: { 204: { description: "Deleted" }, 401: signedOut, 403: notAdmin, 404: unknown },
});

/** Settings → Backups (spec §12): the files, Back up now, Download and Delete; admins only. */
export function backupRoutes(app: OpenAPIHono<HubEnv>, { db, config, queue }: RouteDeps): void {
	const { dataDir } = config;
	const admin = (c: { var: { signedIn: SignedIn } }) => {
		const actor = actorOf(db, c.var.signedIn);
		return isAdmin(actor) ? actor : undefined;
	};
	const refuse = (c: Context) => fail(c, hubErrors.forbidden, "Only an admin handles backups.");
	const missing = (c: Context) => fail(c, hubErrors.notFound, "No such backup.");

	app.openapi(listRoute, (c) => {
		if (!admin(c)) return refuse(c);
		return c.json({ backups: listBackups(dataDir), ...backupStatus(db, dataDir, new Date()) }, 200);
	});

	app.openapi(createBackupRoute, (c) => {
		if (!admin(c)) return refuse(c);
		if (isBackupBusy(db)) return fail(c, hubErrors.backupRunning, "A backup is already being written.");
		const name = queueBackup(db, new Date());
		queue.poke();
		return c.json({ name }, 202);
	});

	app.openapi(downloadRoute, (c) => {
		const actor = admin(c);
		if (!actor) return refuse(c);
		const { name } = c.req.valid("param");
		const path = backupFile(dataDir, name);
		if (!path) return missing(c);
		recordAudit(db, {
			actor: actor.id,
			action: "backup.downloaded",
			target: { kind: "backup", id: name },
			data: { name },
		});
		return c.body(Readable.toWeb(createReadStream(path)) as ReadableStream, 200, {
			"content-type": "application/octet-stream",
			"content-length": String(statSync(path).size),
			"content-disposition": `attachment; filename="${name}"`,
			"cache-control": "no-store",
		});
	});

	app.openapi(deleteRoute, (c) => {
		const actor = admin(c);
		if (!actor) return refuse(c);
		const { name } = c.req.valid("param");
		if (!deleteBackup(dataDir, name)) return missing(c);
		recordAudit(db, {
			actor: actor.id,
			action: "backup.deleted",
			target: { kind: "backup", id: name },
			data: { name },
		});
		return c.body(null, 204);
	});
}
