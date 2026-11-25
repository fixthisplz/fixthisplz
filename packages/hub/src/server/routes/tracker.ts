import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import { hubErrors } from "../../shared/errors.js";
import { MAX_PRIORITIES, MAX_STATUSES, MAX_TRACKER_LABEL } from "../../shared/limits.js";
import { projectColors } from "../../shared/project-colors.js";
import { prioritySchema, statusSchema } from "../../shared/reports.js";
import { isAdmin } from "../access.js";
import type { RouteDeps } from "../app.js";
import { actorOf } from "../http/actor.js";
import type { HubEnv, SignedIn } from "../http/env.js";
import { errorResponse, fail } from "../http/errors.js";
import { requireSignedIn } from "../http/session.js";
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
const params = z.object({ key });
const label = z.string().trim().min(1).max(MAX_TRACKER_LABEL).describe("The name, trimmed");
const color = z.enum(projectColors).describe("A colour of the dashboard's palette, readable in both themes");
const nonEmpty = { message: "Change at least one field" };
const changes = {
	label: label.nullable().optional().describe("The new name, or null for the dashboard's own name of the key"),
	color: color.optional(),
};

const newStatus = z
	.strictObject({ label, color, isDone: z.boolean().default(false).describe("Reports in it count as done") })
	.openapi({ example: { label: "Waiting for the client", color: "orange", isDone: false } });
const statusChanges = z
	.strictObject({ ...changes, isDone: z.boolean().optional().describe("Never true on a locked status") })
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
	.strictObject({ moveTo: key.describe("The status its reports move to") })
	.openapi({ example: { moveTo: "fixed" } });
const priorityDeletion = z
	.strictObject({
		moveTo: key.describe("The priority its reports move to"),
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
	"Not an admin (`hub_forbidden`), or the write is not from the hub's pages (`hub_origin_refused`, `hub_csrf_invalid`)",
);
const invalid = errorResponse("Invalid request (`hub_invalid_request`)");
const limit = (max: number) => errorResponse(`The hub already has ${max} (\`hub_tracker_limit\`)`);
const noStatus = errorResponse("No such status (`hub_not_found`)");
const noPriority = errorResponse("No such priority (`hub_not_found`)");
const locked = errorResponse("`new` and `seen` are never done nor deleted (`hub_status_locked`)");

const createStatusRoute = createRoute({
	method: "post",
	path: "/api/v1/statuses",
	tags,
	summary: "Add a status after the last one (admin)",
	description: `Its key is made from the label (\`Waiting for the client\` → \`waiting_for_the_clie\`) and never changes; at most ${MAX_STATUSES} statuses.`,
	middleware: [requireSignedIn] as const,
	request: { body: jsonBody(newStatus) },
	responses: {
		201: json(statusSchema, "The status"),
		400: invalid,
		401: signedOut,
		403: notAdmin,
		409: limit(MAX_STATUSES),
	},
});

const changeStatusRoute = createRoute({
	method: "patch",
	path: "/api/v1/statuses/{key}",
	tags,
	summary: "Rename, recolour a status, or change whether it counts as done (admin)",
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
		409: locked,
	},
});

const orderStatusesRoute = createRoute({
	method: "put",
	path: "/api/v1/statuses/order",
	tags,
	summary: "Put the statuses in a new board order (admin)",
	middleware: [requireSignedIn] as const,
	request: {
		body: jsonBody(order(["new", "seen", "in_progress", "confirmed", "fixed", "wont_fix", "duplicate"])),
	},
	responses: {
		200: json(z.object({ statuses: z.array(statusSchema) }), "The statuses in their new order"),
		400: errorResponse("Not every status once (`hub_invalid_request`)"),
		401: signedOut,
		403: notAdmin,
	},
});

const deleteStatusRoute = createRoute({
	method: "delete",
	path: "/api/v1/statuses/{key}",
	tags,
	summary: "Delete a status, moving its reports to another (admin)",
	description:
		"Each moved report gets a status entry in its history, by the admin, as a change of status by hand would.",
	middleware: [requireSignedIn] as const,
	request: { params, body: jsonBody(statusDeletion) },
	responses: {
		204: { description: "Deleted" },
		400: errorResponse("Invalid body, or `moveTo` is not another status (`hub_invalid_request`)"),
		401: signedOut,
		403: notAdmin,
		404: noStatus,
		409: locked,
	},
});

const createPriorityRoute = createRoute({
	method: "post",
	path: "/api/v1/priorities",
	tags,
	summary: "Add a priority after the highest one (admin)",
	description: `Its key is made from the label and never changes; at most ${MAX_PRIORITIES} priorities. Made the default, it replaces the current one.`,
	middleware: [requireSignedIn] as const,
	request: { body: jsonBody(newPriority) },
	responses: {
		201: json(prioritySchema, "The priority"),
		400: invalid,
		401: signedOut,
		403: notAdmin,
		409: limit(MAX_PRIORITIES),
	},
});

const changePriorityRoute = createRoute({
	method: "patch",
	path: "/api/v1/priorities/{key}",
	tags,
	summary: "Rename, recolour a priority, or make it the default (admin)",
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
	path: "/api/v1/priorities/order",
	tags,
	summary: "Put the priorities in a new order, lowest first (admin)",
	middleware: [requireSignedIn] as const,
	request: { body: jsonBody(order(["low", "normal", "high", "critical"])) },
	responses: {
		200: json(z.object({ priorities: z.array(prioritySchema) }), "The priorities in their new order"),
		400: errorResponse("Not every priority once (`hub_invalid_request`)"),
		401: signedOut,
		403: notAdmin,
	},
});

const deletePriorityRoute = createRoute({
	method: "delete",
	path: "/api/v1/priorities/{key}",
	tags,
	summary: "Delete a priority, moving its reports to another (admin)",
	description:
		"Each moved report gets a priority entry in its history, by the admin. Deleting the default needs `newDefault`.",
	middleware: [requireSignedIn] as const,
	request: { params, body: jsonBody(priorityDeletion) },
	responses: {
		204: { description: "Deleted" },
		400: errorResponse(
			"Invalid body, `moveTo` is not another priority, or `newDefault` is missing for the default, not another priority, or given for another one (`hub_invalid_request`)",
		),
		401: signedOut,
		403: notAdmin,
		404: noPriority,
	},
});

/**
 * The tracker settings (spec §5.2, §7.2): admins add, change, reorder and delete the hub-wide statuses and priorities;
 * everyone signed in reads them (`GET /statuses`, `GET /priorities`, with the reports' routes). Being hub-wide, they
 * are seen by every member, so a member's change is refused with 403, even for a key that does not exist.
 */
export function trackerRoutes(app: OpenAPIHono<HubEnv>, { db }: RouteDeps): void {
	// The admin's id, for the history of moved reports; undefined for a member.
	const adminId = (signedIn: SignedIn) => {
		const actor = actorOf(db, signedIn);
		return isAdmin(actor) ? actor.id : undefined;
	};
	const onlyAdmins = (c: Context) => fail(c, hubErrors.forbidden, "Only an admin changes the statuses and priorities.");
	const noSuchStatus = (c: Context) => fail(c, hubErrors.notFound, "No such status.");
	const noSuchPriority = (c: Context) => fail(c, hubErrors.notFound, "No such priority.");
	const keepLocked = (c: Context) =>
		fail(c, hubErrors.statusLocked, "New and Seen drive the triage: they are never done nor deleted.");
	const tooMany = (c: Context, what: string, max: number) =>
		fail(c, hubErrors.trackerLimit, `The hub already has ${max} ${what}; delete one first.`);
	const notEveryKey = (c: Context, what: string) => fail(c, hubErrors.invalidRequest, `keys: give every ${what} once.`);
	const badMoveTo = (c: Context, what: string) => fail(c, hubErrors.invalidRequest, `moveTo: not another ${what}.`);

	app.openapi(createStatusRoute, (c) => {
		if (!adminId(c.var.signedIn)) return onlyAdmins(c);
		const created = createStatus(db, c.req.valid("json"));
		return created === "limit" ? tooMany(c, "statuses", MAX_STATUSES) : c.json(created, 201);
	});

	app.openapi(orderStatusesRoute, (c) => {
		if (!adminId(c.var.signedIn)) return onlyAdmins(c);
		const ordered = reorderStatuses(db, c.req.valid("json").keys);
		return ordered === "order" ? notEveryKey(c, "status") : c.json({ statuses: ordered }, 200);
	});

	app.openapi(changeStatusRoute, (c) => {
		if (!adminId(c.var.signedIn)) return onlyAdmins(c);
		const changed = changeStatus(db, c.req.valid("param").key, c.req.valid("json"));
		if (changed === "unknown") return noSuchStatus(c);
		if (changed === "locked") return keepLocked(c);
		return c.json(changed, 200);
	});

	app.openapi(deleteStatusRoute, (c) => {
		const userId = adminId(c.var.signedIn);
		if (!userId) return onlyAdmins(c);
		const refusal = deleteStatus(db, c.req.valid("param").key, c.req.valid("json").moveTo, userId);
		if (refusal === "unknown") return noSuchStatus(c);
		if (refusal === "locked") return keepLocked(c);
		if (refusal === "move_to") return badMoveTo(c, "status");
		return c.body(null, 204);
	});

	app.openapi(createPriorityRoute, (c) => {
		if (!adminId(c.var.signedIn)) return onlyAdmins(c);
		const created = createPriority(db, c.req.valid("json"));
		return created === "limit" ? tooMany(c, "priorities", MAX_PRIORITIES) : c.json(created, 201);
	});

	app.openapi(orderPrioritiesRoute, (c) => {
		if (!adminId(c.var.signedIn)) return onlyAdmins(c);
		const ordered = reorderPriorities(db, c.req.valid("json").keys);
		return ordered === "order" ? notEveryKey(c, "priority") : c.json({ priorities: ordered }, 200);
	});

	app.openapi(changePriorityRoute, (c) => {
		if (!adminId(c.var.signedIn)) return onlyAdmins(c);
		const changed = changePriority(db, c.req.valid("param").key, c.req.valid("json"));
		return changed === "unknown" ? noSuchPriority(c) : c.json(changed, 200);
	});

	app.openapi(deletePriorityRoute, (c) => {
		const userId = adminId(c.var.signedIn);
		if (!userId) return onlyAdmins(c);
		const refusal = deletePriority(db, c.req.valid("param").key, c.req.valid("json"), userId);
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
