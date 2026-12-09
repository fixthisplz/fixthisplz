import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import { hubErrors } from "../../shared/errors.js";
import { normalizeOrigin } from "../../shared/origins.js";
import { DEFAULT_PROJECT_COLOR, projectColors } from "../../shared/project-colors.js";
import { maskingSchema, projectSchema } from "../../shared/projects.js";
import { assigneeSchema } from "../../shared/reports.js";
import { projectMemberSchema } from "../../shared/team.js";
import { changedWidgetDisplayFields, widgetDisplayPatchSchema } from "../../shared/widget-display.js";
import { type Actor, can, isAdmin } from "../access.js";
import type { RouteDeps } from "../app.js";
import { recordAudit } from "../audit.js";
import { actorOf } from "../http/actor.js";
import type { Caller, HubEnv } from "../http/env.js";
import { errorResponse, fail } from "../http/errors.js";
import { openProjectFor, type ProjectAllowed, refuseProject } from "../http/project-access.js";
import { requireSignedIn } from "../http/session.js";
import { listMentionable } from "../notes.js";
import {
	addOrigin,
	createProject,
	deleteProject,
	describeProject,
	listOrigins,
	listVisibleProjects,
	type ProjectRow,
	removeOrigin,
	replacePublicKey,
	updateProject,
} from "../projects.js";
import { listAssignees, listProjectMembers } from "../team.js";
import { nameSchema } from "./me.js";

const tags = ["Projects"];
const params = z.object({ id: z.coerce.number().int().positive() });
const colorSchema = z.enum(projectColors);
const replaceKeySchema = z.object({
	grace: z.boolean().default(true).describe("Keep the replaced key working for 24 hours"),
});
const originsSchema = z.object({ origins: z.array(z.string()).describe("Allowed origins, sorted") });

const json = <T extends z.ZodType>(schema: T, description: string) => ({
	description,
	content: { "application/json": { schema } },
});
const projectResponse = json(projectSchema, "The project, with the caller's rights on it");
const originsResponse = json(originsSchema, "The project's allowed origins after the change");
const signedOut = errorResponse("Not signed in (`hub_unauthenticated`)");
const invalid = errorResponse("Invalid request (`hub_invalid_request`)");
const hidden = errorResponse("No such project, or none the caller holds a right on (`hub_not_found`)");
const forbiddenWrite = errorResponse(
	"The caller sees the project but may not do this (`hub_forbidden`), or the write is not from the hub's pages (`hub_origin_refused`, `hub_csrf_invalid`)",
);
const forbiddenRead = errorResponse("The caller sees the project but may not read its settings (`hub_forbidden`)");
const invalidOrigin = errorResponse(
	"Not an http or https origin without path, query, fragment or wildcard (`hub_origin_invalid`), or invalid body (`hub_invalid_request`)",
);

const listProjectsRoute = createRoute({
	method: "get",
	path: "/api/v1/projects",
	tags,
	summary: "The projects the caller holds any right on, with those rights",
	middleware: [requireSignedIn] as const,
	responses: {
		200: json(z.object({ projects: z.array(projectSchema) }), "The projects, by name, archived ones included"),
		401: signedOut,
	},
});

const createProjectRoute = createRoute({
	method: "post",
	path: "/api/v1/projects",
	tags,
	summary: "Create a project with a new public key (admin)",
	middleware: [requireSignedIn] as const,
	request: {
		body: {
			content: {
				"application/json": {
					schema: z.object({ name: nameSchema, color: colorSchema.default(DEFAULT_PROJECT_COLOR) }),
				},
			},
			required: true,
		},
	},
	responses: {
		201: projectResponse,
		400: invalid,
		401: signedOut,
		403: errorResponse("Not an admin (`hub_forbidden`), or the write is not from the hub's pages"),
	},
});

const getProjectRoute = createRoute({
	method: "get",
	path: "/api/v1/projects/{id}",
	tags,
	summary: "One project (any right on it)",
	middleware: [requireSignedIn] as const,
	request: { params },
	responses: { 200: projectResponse, 400: invalid, 401: signedOut, 404: hidden },
});

const patchProjectRoute = createRoute({
	method: "patch",
	path: "/api/v1/projects/{id}",
	tags,
	summary:
		"Rename, recolour, archive or unarchive a project, or change its masking setting or its widget's display and appearance (settings: write)",
	description:
		"An archived project receives no report and stays readable (spec §8). `masking` replaces the whole setting: on or off, and the words whose query parameters are masked (a parameter is masked when its name contains one); the widget reads it within a minute, the hub applies it to every report it receives. `widgetDisplay` changes only the fields it gives, and a field sent as `null` returns to its default; the widget reads them within a minute, and the options the site's page passes to `init()` win over them.",
	middleware: [requireSignedIn] as const,
	request: {
		params,
		body: {
			content: {
				"application/json": {
					schema: z
						.object({
							name: nameSchema.optional(),
							color: colorSchema.optional(),
							archived: z.boolean().optional(),
							masking: maskingSchema.optional(),
							widgetDisplay: widgetDisplayPatchSchema.optional(),
						})
						.refine((changes) => Object.keys(changes).length > 0, { message: "Change at least one field" }),
				},
			},
			required: true,
		},
	},
	responses: { 200: projectResponse, 400: invalid, 401: signedOut, 403: forbiddenWrite, 404: hidden },
});

const deleteProjectRoute = createRoute({
	method: "delete",
	path: "/api/v1/projects/{id}",
	tags,
	summary: "Delete a project and everything it holds (admin)",
	description: "Its origins, access rows and reports go for good, with their history and screenshot files.",
	middleware: [requireSignedIn] as const,
	request: { params },
	responses: { 204: { description: "Deleted" }, 400: invalid, 401: signedOut, 403: forbiddenWrite, 404: hidden },
});

const listOriginsRoute = createRoute({
	method: "get",
	path: "/api/v1/projects/{id}/origins",
	tags,
	summary: "The origins allowed to send the project's reports (settings: read)",
	middleware: [requireSignedIn] as const,
	request: { params },
	responses: {
		200: json(originsSchema, "The project's allowed origins"),
		400: invalid,
		401: signedOut,
		403: forbiddenRead,
		404: hidden,
	},
});

const addOriginRoute = createRoute({
	method: "post",
	path: "/api/v1/projects/{id}/origins",
	tags,
	summary: "Allow an origin to send the project's reports (settings: write)",
	description: "The origin is kept as `scheme://host[:port]`: lowercased, without the default port.",
	middleware: [requireSignedIn] as const,
	request: {
		params,
		body: {
			content: {
				"application/json": {
					schema: z.object({ origin: z.string().max(4096) }).meta({ example: { origin: "https://www.example.com" } }),
				},
			},
			required: true,
		},
	},
	responses: {
		201: originsResponse,
		400: invalidOrigin,
		401: signedOut,
		403: forbiddenWrite,
		404: hidden,
		409: errorResponse("The project already allows this origin (`hub_origin_exists`)"),
	},
});

const removeOriginRoute = createRoute({
	method: "delete",
	path: "/api/v1/projects/{id}/origins",
	tags,
	summary: "Stop allowing an origin (settings: write)",
	middleware: [requireSignedIn] as const,
	request: { params, query: z.object({ origin: z.string().max(4096) }) },
	responses: {
		200: originsResponse,
		400: invalidOrigin,
		401: signedOut,
		403: forbiddenWrite,
		404: errorResponse("No such project for the caller, or the project does not allow this origin (`hub_not_found`)"),
	},
});

const replaceKeyRoute = createRoute({
	method: "post",
	path: "/api/v1/projects/{id}/key",
	tags,
	summary: "Replace the project's public key (settings: write)",
	description:
		"With `grace` (the default, also without a body), the replaced key keeps working for 24 hours, so the site can be updated without losing reports. Without it, the replaced key stops at once. Either way, a key replaced earlier and still in its grace stops at once.",
	middleware: [requireSignedIn] as const,
	responses: { 200: projectResponse, 400: invalid, 401: signedOut, 403: forbiddenWrite, 404: hidden },
	request: {
		params,
		body: { content: { "application/json": { schema: replaceKeySchema } }, required: false },
	},
});

const listMembersRoute = createRoute({
	method: "get",
	path: "/api/v1/projects/{id}/members",
	tags,
	summary: "Who holds a right on the project, with those rights (settings: read)",
	description: "The admins and the members whose access covers the project.",
	middleware: [requireSignedIn] as const,
	request: { params },
	responses: {
		200: json(z.object({ members: z.array(projectMemberSchema) }), "The project's members, admins first, by name"),
		400: invalid,
		401: signedOut,
		403: forbiddenRead,
		404: hidden,
	},
});

const listAssigneesRoute = createRoute({
	method: "get",
	path: "/api/v1/projects/{id}/assignees",
	tags,
	summary: "Who the project's reports can be assigned to (reports: read)",
	description: "The admins and the members who write the project's reports, with their name only.",
	middleware: [requireSignedIn] as const,
	request: { params },
	responses: {
		200: json(z.object({ assignees: z.array(assigneeSchema) }), "The possible assignees, admins first, by name"),
		400: invalid,
		401: signedOut,
		403: errorResponse("The caller sees the project but may not read its reports (`hub_forbidden`)"),
		404: hidden,
	},
});

const listMentionableRoute = createRoute({
	method: "get",
	path: "/api/v1/projects/{id}/mentionable",
	tags,
	summary: "Who a note on the project's reports can mention (reports: write)",
	description: "The admins and the members who read the project's reports, with their name only.",
	middleware: [requireSignedIn] as const,
	request: { params },
	responses: {
		200: json(z.object({ people: z.array(assigneeSchema) }), "The people, admins first, by name"),
		400: invalid,
		401: signedOut,
		403: errorResponse("The caller sees the project but may not write its reports (`hub_forbidden`)"),
		404: hidden,
	},
});

const settingsRead: ProjectAllowed = (actor, id) => can(actor, id, "settings", "read");
const settingsWrite: ProjectAllowed = (actor, id) => can(actor, id, "settings", "write");
const reportsRead: ProjectAllowed = (actor, id) => can(actor, id, "reports", "read");
const reportsWrite: ProjectAllowed = (actor, id) => can(actor, id, "reports", "write");

/** Projects, their origins, key, members, possible assignees and the people a note can mention (spec §7.2, §8): the rights of spec §6.3, 404 or 403 as `projectRefusal()` says. */
export function projectRoutes(app: OpenAPIHono<HubEnv>, deps: RouteDeps): void {
	const { db, config } = deps;

	const openProject = (caller: Caller, id: number, allowed: ProjectAllowed) => openProjectFor(db, caller, id, allowed);
	const refuse = (c: Context, refusal: "hidden" | "forbidden") =>
		refuseProject(c, refusal, "Your rights on this project do not allow this.");
	const describe = (row: ProjectRow, actor: Actor) => describeProject(row, actor, config.url);

	app.openapi(listProjectsRoute, (c) => {
		const actor = actorOf(db, c.var.caller);
		return c.json({ projects: listVisibleProjects(db, actor).map((row) => describe(row, actor)) }, 200);
	});

	app.openapi(createProjectRoute, (c) => {
		const actor = actorOf(db, c.var.caller);
		if (!isAdmin(actor)) return fail(c, hubErrors.forbidden, "Only an admin creates projects.");
		const created = db.transaction(() => {
			const row = createProject(db, c.req.valid("json"));
			recordAudit(db, { actor: actor.id, action: "project.created", projectId: row.id });
			return row;
		});
		return c.json(describe(created, actor), 201);
	});

	app.openapi(getProjectRoute, (c) => {
		// Any right on the project is enough to read it, so the only refusal is "hidden".
		const opened = openProject(c.var.caller, c.req.valid("param").id, () => true);
		if (opened.refusal) return fail(c, hubErrors.notFound, "No such project.");
		return c.json(describe(opened.row, opened.actor), 200);
	});

	app.openapi(patchProjectRoute, (c) => {
		const { id } = c.req.valid("param");
		const opened = openProject(c.var.caller, id, settingsWrite);
		if (opened.refusal) return refuse(c, opened.refusal);
		const actor = opened.actor.id;
		const updated = db.transaction(() => {
			const before = opened.row;
			const after = updateProject(db, id, c.req.valid("json"));
			if ((before.archivedAt === null) !== (after.archivedAt === null)) {
				recordAudit(db, { actor, action: after.archivedAt ? "project.archived" : "project.unarchived", projectId: id });
			}
			if (
				before.maskingEnabled !== after.maskingEnabled ||
				JSON.stringify(before.maskedParams) !== JSON.stringify(after.maskedParams)
			) {
				const data = {
					enabled: { from: before.maskingEnabled, to: after.maskingEnabled },
					params: { from: before.maskedParams.length, to: after.maskedParams.length },
				};
				recordAudit(db, { actor, action: "project.masking_changed", projectId: id, data });
			}
			const fields = changedWidgetDisplayFields(before.widgetDisplay, after.widgetDisplay);
			if (fields.length > 0) {
				recordAudit(db, { actor, action: "project.widget_display_changed", projectId: id, data: { fields } });
			}
			return after;
		});
		return c.json(describe(updated, opened.actor), 200);
	});

	app.openapi(deleteProjectRoute, (c) => {
		const { id } = c.req.valid("param");
		const opened = openProject(c.var.caller, id, isAdmin);
		if (opened.refusal) return refuse(c, opened.refusal);
		deleteProject(db, config.dataDir, id, opened.actor.id);
		return c.body(null, 204);
	});

	app.openapi(listOriginsRoute, (c) => {
		const { id } = c.req.valid("param");
		const opened = openProject(c.var.caller, id, settingsRead);
		if (opened.refusal) return refuse(c, opened.refusal);
		return c.json({ origins: listOrigins(db, id) }, 200);
	});

	app.openapi(addOriginRoute, (c) => {
		const { id } = c.req.valid("param");
		const opened = openProject(c.var.caller, id, settingsWrite);
		if (opened.refusal) return refuse(c, opened.refusal);
		const origin = normalizeOrigin(c.req.valid("json").origin);
		if (!origin) return fail(c, hubErrors.originInvalid, "Give an origin such as https://www.example.com.");
		const added = db.transaction(() => {
			if (!addOrigin(db, id, origin)) return false;
			recordAudit(db, { actor: opened.actor.id, action: "project.origin_added", projectId: id, data: { origin } });
			return true;
		});
		if (!added) return fail(c, hubErrors.originExists, "The project already allows this origin.");
		return c.json({ origins: listOrigins(db, id) }, 201);
	});

	app.openapi(removeOriginRoute, (c) => {
		const { id } = c.req.valid("param");
		const opened = openProject(c.var.caller, id, settingsWrite);
		if (opened.refusal) return refuse(c, opened.refusal);
		const origin = normalizeOrigin(c.req.valid("query").origin);
		if (!origin) return fail(c, hubErrors.originInvalid, "Give an origin such as https://www.example.com.");
		const removed = db.transaction(() => {
			if (!removeOrigin(db, id, origin)) return false;
			recordAudit(db, { actor: opened.actor.id, action: "project.origin_removed", projectId: id, data: { origin } });
			return true;
		});
		if (!removed) return fail(c, hubErrors.notFound, "The project does not allow this origin.");
		return c.json({ origins: listOrigins(db, id) }, 200);
	});

	app.openapi(listMembersRoute, (c) => {
		const { id } = c.req.valid("param");
		const opened = openProject(c.var.caller, id, settingsRead);
		if (opened.refusal) return refuse(c, opened.refusal);
		return c.json({ members: listProjectMembers(db, id) }, 200);
	});

	app.openapi(listAssigneesRoute, (c) => {
		const { id } = c.req.valid("param");
		const opened = openProject(c.var.caller, id, reportsRead);
		if (opened.refusal) return refuse(c, opened.refusal);
		return c.json({ assignees: listAssignees(db, id) }, 200);
	});

	app.openapi(listMentionableRoute, (c) => {
		const { id } = c.req.valid("param");
		const opened = openProject(c.var.caller, id, reportsWrite);
		if (opened.refusal) return refuse(c, opened.refusal);
		return c.json({ people: listMentionable(db, id) }, 200);
	});

	app.openapi(replaceKeyRoute, (c) => {
		const { id } = c.req.valid("param");
		const opened = openProject(c.var.caller, id, settingsWrite);
		if (opened.refusal) return refuse(c, opened.refusal);
		// Without a body the validator does not run, so the schema's default is not applied.
		const { grace = true } = c.req.valid("json");
		const replaced = db.transaction(() => {
			const row = replacePublicKey(db, id, { grace });
			recordAudit(db, { actor: opened.actor.id, action: "project.key_replaced", projectId: id, data: { grace } });
			return row;
		});
		return c.json(describe(replaced, opened.actor), 200);
	});
}
