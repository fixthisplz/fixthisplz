import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import { hubErrors } from "../../shared/errors.js";
import { assignmentSchema, teamUserSchema } from "../../shared/team.js";
import { isAdmin } from "../access.js";
import type { RouteDeps } from "../app.js";
import { recordAudit } from "../audit.js";
import { resetTwoFactor } from "../auth/two-factor.js";
import { actorOf } from "../http/actor.js";
import type { Caller, HubEnv } from "../http/env.js";
import { errorResponse, fail } from "../http/errors.js";
import { SESSION_ONLY, sessionOnly } from "../http/key-rules.js";
import { requireSignedIn } from "../http/session.js";
import { assignUser, deleteUser, findTeamUser, listTeam } from "../team.js";

const tags = ["Team"];
const params = z.object({ id: z.string().max(100) });

const userResponse = {
	description: "The person, with their role and access",
	content: { "application/json": { schema: teamUserSchema } },
};
const signedOut = errorResponse("Not signed in (`hub_unauthenticated`)");
const notAdmin = errorResponse(
	"Not an admin (`hub_forbidden`), or the write is not from the hub's pages (`hub_origin_refused`, `hub_csrf_invalid`)",
);
const unknown = errorResponse("No such person (`hub_not_found`)");
const lastAdmin = errorResponse("This is the last admin; make someone else admin first (`hub_last_admin`)");

const listRoute = createRoute({
	method: "get",
	path: "/api/v1/users",
	tags,
	summary: "Everyone with an account, with their role and access (admin)",
	middleware: [requireSignedIn] as const,
	responses: {
		200: {
			description: "The team, by name",
			content: { "application/json": { schema: z.object({ users: z.array(teamUserSchema) }) } },
		},
		401: signedOut,
		403: notAdmin,
	},
});

const getRoute = createRoute({
	method: "get",
	path: "/api/v1/users/{id}",
	tags,
	summary: "One person of the team (admin)",
	middleware: [requireSignedIn] as const,
	request: { params },
	responses: { 200: userResponse, 401: signedOut, 403: notAdmin, 404: unknown },
});

const patchRoute = createRoute({
	method: "patch",
	path: "/api/v1/users/{id}",
	tags,
	summary: "Give a person a role and, for a member, replace their access (admin)",
	description:
		"The role and the access change together in one transaction and apply to the person's next request. The person is unassigned from the reports of every project whose reports they no longer write, each with a history entry by the caller.",
	middleware: [requireSignedIn] as const,
	request: { params, body: { content: { "application/json": { schema: assignmentSchema } }, required: true } },
	responses: {
		200: userResponse,
		400: errorResponse("Invalid body, or a chosen project does not exist (`hub_invalid_request`)"),
		401: signedOut,
		403: notAdmin,
		404: unknown,
		409: lastAdmin,
	},
});

const deleteRoute = createRoute({
	method: "delete",
	path: "/api/v1/users/{id}",
	tags,
	summary: "Delete a person's account (admin)",
	description:
		"Their sessions, password and access go with the account, and the invitations they still had open are cancelled. What refers to them stays, without them: an invitation they sent shows no author. Their e-mail can be invited again. An admin cannot delete their own account.",
	middleware: [requireSignedIn] as const,
	request: { params },
	responses: {
		204: { description: "Deleted" },
		401: signedOut,
		403: errorResponse(
			"Not an admin, or the admin's own account (`hub_forbidden`), or the write is not from the hub's pages (`hub_origin_refused`, `hub_csrf_invalid`)",
		),
		404: unknown,
	},
});

const resetRoute = createRoute({
	method: "delete",
	...SESSION_ONLY,
	path: "/api/v1/users/{id}/two-factor",
	tags,
	summary: "Turn a person's two-factor off, for one who lost their phone and recovery codes (admin)",
	description:
		"Ends their sessions; with e-mail on, they are told by e-mail. Never one's own: turn it off in one's profile.",
	middleware: [requireSignedIn, sessionOnly] as const,
	request: { params },
	responses: {
		204: { description: "Two-factor is off" },
		401: signedOut,
		403: errorResponse(
			"Not an admin, or one's own account (`hub_forbidden`), an API key (`hub_key_not_allowed`), or the write is not from the hub's pages (`hub_origin_refused`, `hub_csrf_invalid`)",
		),
		404: errorResponse("No such person, or one without two-factor (`hub_not_found`)"),
	},
});

/** The team (spec §6.3, §6.4, §7.2): admins see everyone, change roles and access, and delete accounts. */
export function userRoutes(app: OpenAPIHono<HubEnv>, { db, mailers, queue }: RouteDeps): void {
	const admin = (caller: Caller) => isAdmin(actorOf(db, caller));
	const onlyAdmins = (c: Context) => fail(c, hubErrors.forbidden, "Only an admin manages the team.");
	const noSuchUser = (c: Context) => fail(c, hubErrors.notFound, "No such person.");
	const keepAnAdmin = (c: Context) =>
		fail(c, hubErrors.lastAdmin, "The hub needs an admin. Make someone else admin first.");

	app.openapi(listRoute, (c) => {
		if (!admin(c.var.caller)) return onlyAdmins(c);
		return c.json({ users: listTeam(db) }, 200);
	});

	app.openapi(getRoute, (c) => {
		if (!admin(c.var.caller)) return onlyAdmins(c);
		const found = findTeamUser(db, c.req.valid("param").id);
		return found ? c.json(found, 200) : noSuchUser(c);
	});

	app.openapi(patchRoute, (c) => {
		if (!admin(c.var.caller)) return onlyAdmins(c);
		const { id } = c.req.valid("param");
		const actor = c.var.caller.user.id;
		const answer = db.transaction(() => {
			const before = findTeamUser(db, id);
			const result = assignUser(db, actor, id, c.req.valid("json"));
			const after = findTeamUser(db, id);
			if (result !== "assigned") return result;
			if (!before || !after) throw new Error("The person just changed does not exist");
			const target = { kind: "user", id };
			if (before.role !== after.role) {
				const data = { name: after.name, from: before.role, to: after.role };
				recordAudit(db, { actor, action: "user.role_changed", target, data });
			}
			if (JSON.stringify(before.access) !== JSON.stringify(after.access)) {
				const data = { name: after.name, from: before.access, to: after.access };
				recordAudit(db, { actor, action: "user.access_changed", target, data });
			}
			return after;
		});
		if (answer === "unknown_user") return noSuchUser(c);
		if (answer === "unknown_project") return fail(c, hubErrors.invalidRequest, "A chosen project does not exist.");
		if (answer === "last_admin") return keepAnAdmin(c);
		return c.json(answer, 200);
	});

	app.openapi(deleteRoute, (c) => {
		if (!admin(c.var.caller)) return onlyAdmins(c);
		const { id } = c.req.valid("param");
		const actor = c.var.caller.user.id;
		const result = db.transaction(() => {
			const name = findTeamUser(db, id)?.name;
			const deleted = deleteUser(db, actor, id);
			if (deleted === "deleted")
				recordAudit(db, { actor, action: "user.deleted", target: { kind: "user", id }, data: { name: name ?? null } });
			return deleted;
		});
		if (result === "self") return fail(c, hubErrors.forbidden, "You cannot delete your own account.");
		if (result === "unknown_user") return noSuchUser(c);
		return c.body(null, 204);
	});

	app.openapi(resetRoute, (c) => {
		if (!admin(c.var.caller)) return onlyAdmins(c);
		const { id } = c.req.valid("param");
		if (id === c.var.caller.user.id) {
			return fail(c, hubErrors.forbidden, "Turn your own two-factor off in your profile.");
		}
		const emailOn = mailers.current() !== undefined;
		if (!resetTwoFactor(db, id, { actor: c.var.caller.user.id, emailOn })) return noSuchUser(c);
		if (emailOn) queue.poke();
		return c.body(null, 204);
	});
}
