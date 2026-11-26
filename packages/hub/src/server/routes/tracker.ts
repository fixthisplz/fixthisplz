import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import { hubErrors } from "../../shared/errors.js";
import { MAX_PRIORITIES, MAX_STATUSES, MAX_TRACKER_LABEL } from "../../shared/limits.js";
import { projectColors } from "../../shared/project-colors.js";
import { prioritySchema, statusSchema } from "../../shared/reports.js";
import { type Actor, isAdmin, projectRefusal } from "../access.js";
import type { RouteDeps } from "../app.js";
import { actorOf } from "../http/actor.js";
import type { HubEnv, SignedIn } from "../http/env.js";
import { errorResponse, fail } from "../http/errors.js";
import { requireSignedIn } from "../http/session.js";
import { findProject } from "../projects.js";
import {
	changePriority,
	changeStatus,
	createPriority,
	createStatus,
	deletePriority,
	deleteStatus,
	reorderPriorities,
	reorderStatuses,
} from "../tracker.js";

const tags = ["Tracker settings"];
const key = z.string().max(100);
const projectParams = z.object({ id: z.coerce.number().int().positive() });
const params = projectParams.extend({ key });
const label = z.string().trim().min(1).max(MAX_TRACKER_LABEL).describe("The name, trimmed");
const color = z.enum(projectColors).describe("A colour of the dashboard's palette, readable in both themes");
const nonEmpty = { message: "Change at least one field" };
const changes = {
	label: label.nullable().optional().describe("The new name, or null for the dashboard's own name of the key"),
	color: color.optional(),
};

const isResolved = z.boolean().default(false).describe("Makes it the project's resolved status, and done");
const newStatus = z
	.strictObject({
		label,
		color,
		isDone: z.boolean().default(false).describe("Reports in it count as done"),
		isResolved,
	})
	.openapi({ example: { label: "Waiting for the client", color: "orange", isDone: false, isResolved: false } });
const statusChanges = z
	.strictObject({
		...changes,
		isDone: z.boolean().optional().describe("Never true on a locked status, never false on the resolved one"),
		isResolved: z
			.literal(true)
			.optional()
			.describe("Makes it the resolved status (and done) instead of the current one; never on a locked status"),
	})
	.refine((body) => Object.keys(body).length > 0, nonEmpty)
	.openapi({ example: { label: "Accepted", color: "green" } });
const newPriority = z
	.strictObject({ label, color, isDefault: z.boolean().default(false).describe("New reports take it") })
	.openapi({ example: { label: "Urgent", color: "red", isDefault: false } });
const priorityChanges = z
	.strictObject({
		...changes,
		isDefault: z.literal(true).optional().describe("Makes it the default instead of the current one"),
	})
	.refine((body) => Object.keys(body).length > 0, nonEmpty)
	.openapi({ example: { label: "Major", isDefault: true } });
const order = (example: string[]) =>
	z
		.strictObject({ keys: z.array(key).max(100).describe("Every key once, in the new order") })
		.openapi({ example: { keys: example } });
const statusDeletion = z
	.strictObject({
		moveTo: key.describe("The status of the project its reports move to"),
		newResolved: key
			.optional()
			.describe("The status that becomes resolved and done, not a locked one; only, and always, for the resolved one"),
	})
	.openapi({ example: { moveTo: "wont_fix", newResolved: "wont_fix" } });
const priorityDeletion = z
	.strictObject({
		moveTo: key.describe("The priority of the project its reports move to"),
		newDefault: key.optional().describe("The priority that becomes the default; only, and always, for the default"),
	})
	.openapi({ example: { moveTo: "normal", newDefault: "low" } });

const json = <T extends z.ZodType>(schema: T, description: string) => ({
	description,
	content: { "application/json": { schema } },
});
const jsonBody = <T extends z.ZodType>(schema: T) => ({
	content: { "application/json": { schema } },
	required: true,
});
const signedOut = errorResponse("Not signed in (`hub_unauthenticated`)");
const notAdmin = errorResponse(
	"A member who sees the project but is not an admin (`hub_forbidden`), or the write is not from the hub's pages (`hub_origin_refused`, `hub_csrf_invalid`)",
);
const noProject = errorResponse("No such project, or none the caller sees (`hub_not_found`)");
const invalid = errorResponse("Invalid request (`hub_invalid_request`)");
const limit = (max: number) => errorResponse(`The project already has ${max} (\`hub_tracker_limit\`)`);
const noStatus = errorResponse("No such project, or no such status in it (`hub_not_found`)");
const noPriority = errorResponse("No such project, or no such priority in it (`hub_not_found`)");
const locked = errorResponse("`new` and `seen` are never done, resolved nor deleted (`hub_status_locked`)");

const createStatusRoute = createRoute({
	method: "post",
	path: "/api/v1/projects/{id}/statuses",
	tags,
	summary: "Add a status after the project's last one (admin)",
	description: `Its key is made from the label (\`Waiting for the client\` → \`waiting_for_the_clie\`), unique in the project, and never changes; at most ${MAX_STATUSES} statuses per project. Made resolved, it is done and takes the flag from the current resolved status.`,
	middleware: [requireSignedIn] as const,
	request: { params: projectParams, body: jsonBody(newStatus) },
	responses: {
		201: json(statusSchema, "The status"),
		400: invalid,
		401: signedOut,
		403: notAdmin,
		404: noProject,
		409: limit(MAX_STATUSES),
	},
});

const changeStatusRoute = createRoute({
	method: "patch",
	path: "/api/v1/projects/{id}/statuses/{key}",
	tags,
	summary: "Rename, recolour a status, change whether it counts as done, or make it the resolved one (admin)",
	description:
		"Its reports keep their status; they are dated done when it becomes done and lose that date when it stops being done.",
	middleware: [requireSignedIn] as const,
	request: { params, body: jsonBody(statusChanges) },
	responses: {
		200: json(statusSchema, "The status"),
		400: invalid,
		401: signedOut,
		403: notAdmin,
		404: noStatus,
		409: errorResponse(
			"A locked status made done or resolved (`hub_status_locked`), or the resolved one made not done (`hub_status_resolved`)",
		),
	},
});

const orderStatusesRoute = createRoute({
	method: "put",
	path: "/api/v1/projects/{id}/statuses/order",
	tags,
	summary: "Put the project's statuses in a new board order (admin)",
	middleware: [requireSignedIn] as const,
	request: {
		params: projectParams,
		body: jsonBody(order(["new", "seen", "in_progress", "confirmed", "fixed", "wont_fix", "duplicate"])),
	},
	responses: {
		200: json(z.object({ statuses: z.array(statusSchema) }), "The statuses in their new order"),
		400: errorResponse("Not every status once (`hub_invalid_request`)"),
		401: signedOut,
		403: notAdmin,
		404: noProject,
	},
});

const deleteStatusRoute = createRoute({
	method: "delete",
	path: "/api/v1/projects/{id}/statuses/{key}",
	tags,
	summary: "Delete a status, moving its reports to another (admin)",
	description:
		"Each moved report gets a status entry in its history, by the admin, as a change of status by hand would.",
	middleware: [requireSignedIn] as const,
	request: { params, body: jsonBody(statusDeletion) },
	responses: {
		204: { description: "Deleted" },
		400: errorResponse(
			"Invalid body, `moveTo` is not another status of the project, or `newResolved` is missing for the resolved one, not another unlocked status, or given for another one (`hub_invalid_request`)",
		),
		401: signedOut,
		403: notAdmin,
		404: noStatus,
		409: locked,
	},
});

const createPriorityRoute = createRoute({
	method: "post",
	path: "/api/v1/projects/{id}/priorities",
	tags,
	summary: "Add a priority after the project's highest one (admin)",
	description: `Its key is made from the label, unique in the project, and never changes; at most ${MAX_PRIORITIES} priorities per project. Made the default, it replaces the current one.`,
	middleware: [requireSignedIn] as const,
	request: { params: projectParams, body: jsonBody(newPriority) },
	responses: {
		201: json(prioritySchema, "The priority"),
		400: invalid,
		401: signedOut,
		403: notAdmin,
		404: noProject,
		409: limit(MAX_PRIORITIES),
	},
});

const changePriorityRoute = createRoute({
	method: "patch",
	path: "/api/v1/projects/{id}/priorities/{key}",
	tags,
	summary: "Rename, recolour a priority, or make it the project's default (admin)",
	description: "There is always one default: make another one the default rather than unsetting it.",
	middleware: [requireSignedIn] as const,
	request: { params, body: jsonBody(priorityChanges) },
	responses: {
		200: json(prioritySchema, "The priority"),
		400: invalid,
		401: signedOut,
		403: notAdmin,
		404: noPriority,
	},
});

const orderPrioritiesRoute = createRoute({
	method: "put",
	path: "/api/v1/projects/{id}/priorities/order",
	tags,
	summary: "Put the project's priorities in a new order, lowest first (admin)",
	middleware: [requireSignedIn] as const,
	request: { params: projectParams, body: jsonBody(order(["low", "normal", "high", "critical"])) },
	responses: {
		200: json(z.object({ priorities: z.array(prioritySchema) }), "The priorities in their new order"),
		400: errorResponse("Not every priority once (`hub_invalid_request`)"),
		401: signedOut,
		403: notAdmin,
		404: noProject,
	},
});

const deletePriorityRoute = createRoute({
	method: "delete",
	path: "/api/v1/projects/{id}/priorities/{key}",
	tags,
	summary: "Delete a priority, moving its reports to another (admin)",
	description:
		"Each moved report gets a priority entry in its history, by the admin. Deleting the default needs `newDefault`.",
	middleware: [requireSignedIn] as const,
	request: { params, body: jsonBody(priorityDeletion) },
	responses: {
		204: { description: "Deleted" },
		400: errorResponse(
			"Invalid body, `moveTo` is not another priority of the project, or `newDefault` is missing for the default, not another priority, or given for another one (`hub_invalid_request`)",
		),
		401: signedOut,
		403: notAdmin,
		404: noPriority,
	},
});

/**
 * The tracker settings (spec §5.2, §7.2): admins add, change, reorder and delete each project's statuses and
 * priorities; whoever reads a project's reports reads them (`GET /statuses`, `GET /priorities`, with the reports'
 * routes). A project the caller does not see answers 404, one a member sees 403, even for a key that does not exist.
 */
export function trackerRoutes(app: OpenAPIHono<HubEnv>, { db }: RouteDeps): void {
	// The admin, or why the caller may not change this project's lists.
	function openProject(signedIn: SignedIn, id: number): { refusal: "hidden" | "forbidden" } | Actor {
		const actor = actorOf(db, signedIn);
		if (!findProject(db, id)) return { refusal: "hidden" };
		const refusal = projectRefusal(actor, id, isAdmin(actor));
		return refusal ? { refusal } : actor;
	}
	const refuse = (c: Context, refusal: "hidden" | "forbidden") =>
		refusal === "hidden"
			? fail(c, hubErrors.notFound, "No such project.")
			: fail(c, hubErrors.forbidden, "Only an admin changes a project's statuses and priorities.");
	const noSuchStatus = (c: Context) => fail(c, hubErrors.notFound, "No such status in this project.");
	const noSuchPriority = (c: Context) => fail(c, hubErrors.notFound, "No such priority in this project.");
	const keepLocked = (c: Context) =>
		fail(c, hubErrors.statusLocked, "New and Seen drive the triage: they are never done, resolved nor deleted.");
	const tooMany = (c: Context, what: string, max: number) =>
		fail(c, hubErrors.trackerLimit, `The project already has ${max} ${what}; delete one first.`);
	const notEveryKey = (c: Context, what: string) => fail(c, hubErrors.invalidRequest, `keys: give every ${what} once.`);
	const badMoveTo = (c: Context, what: string) =>
		fail(c, hubErrors.invalidRequest, `moveTo: not another ${what} of this project.`);

	app.openapi(createStatusRoute, (c) => {
		const { id } = c.req.valid("param");
		const opened = openProject(c.var.signedIn, id);
		if ("refusal" in opened) return refuse(c, opened.refusal);
		const created = createStatus(db, id, c.req.valid("json"));
		return created === "limit" ? tooMany(c, "statuses", MAX_STATUSES) : c.json(created, 201);
	});

	app.openapi(orderStatusesRoute, (c) => {
		const { id } = c.req.valid("param");
		const opened = openProject(c.var.signedIn, id);
		if ("refusal" in opened) return refuse(c, opened.refusal);
		const ordered = reorderStatuses(db, id, c.req.valid("json").keys);
		return ordered === "order" ? notEveryKey(c, "status") : c.json({ statuses: ordered }, 200);
	});

	app.openapi(changeStatusRoute, (c) => {
		const { id, key } = c.req.valid("param");
		const opened = openProject(c.var.signedIn, id);
		if ("refusal" in opened) return refuse(c, opened.refusal);
		const changed = changeStatus(db, id, key, c.req.valid("json"));
		if (changed === "unknown") return noSuchStatus(c);
		if (changed === "locked") return keepLocked(c);
		if (changed === "resolved") {
			return fail(
				c,
				hubErrors.statusResolved,
				"The resolved status always counts as done; make another status resolved first.",
			);
		}
		return c.json(changed, 200);
	});

	app.openapi(deleteStatusRoute, (c) => {
		const { id, key } = c.req.valid("param");
		const opened = openProject(c.var.signedIn, id);
		if ("refusal" in opened) return refuse(c, opened.refusal);
		const refusal = deleteStatus(db, id, key, c.req.valid("json"), opened.id);
		if (refusal === "unknown") return noSuchStatus(c);
		if (refusal === "locked") return keepLocked(c);
		if (refusal === "move_to") return badMoveTo(c, "status");
		if (refusal === "new_resolved") {
			return fail(
				c,
				hubErrors.invalidRequest,
				"newResolved: required to delete the resolved status, as another status that is not locked, and only then.",
			);
		}
		return c.body(null, 204);
	});

	app.openapi(createPriorityRoute, (c) => {
		const { id } = c.req.valid("param");
		const opened = openProject(c.var.signedIn, id);
		if ("refusal" in opened) return refuse(c, opened.refusal);
		const created = createPriority(db, id, c.req.valid("json"));
		return created === "limit" ? tooMany(c, "priorities", MAX_PRIORITIES) : c.json(created, 201);
	});

	app.openapi(orderPrioritiesRoute, (c) => {
		const { id } = c.req.valid("param");
		const opened = openProject(c.var.signedIn, id);
		if ("refusal" in opened) return refuse(c, opened.refusal);
		const ordered = reorderPriorities(db, id, c.req.valid("json").keys);
		return ordered === "order" ? notEveryKey(c, "priority") : c.json({ priorities: ordered }, 200);
	});

	app.openapi(changePriorityRoute, (c) => {
		const { id, key } = c.req.valid("param");
		const opened = openProject(c.var.signedIn, id);
		if ("refusal" in opened) return refuse(c, opened.refusal);
		const changed = changePriority(db, id, key, c.req.valid("json"));
		return changed === "unknown" ? noSuchPriority(c) : c.json(changed, 200);
	});

	app.openapi(deletePriorityRoute, (c) => {
		const { id, key } = c.req.valid("param");
		const opened = openProject(c.var.signedIn, id);
		if ("refusal" in opened) return refuse(c, opened.refusal);
		const refusal = deletePriority(db, id, key, c.req.valid("json"), opened.id);
		if (refusal === "unknown") return noSuchPriority(c);
		if (refusal === "move_to") return badMoveTo(c, "priority");
		if (refusal === "new_default") {
			return fail(
				c,
				hubErrors.invalidRequest,
				"newDefault: required to delete the default priority, as another priority, and only then.",
			);
		}
		return c.body(null, 204);
	});
}
