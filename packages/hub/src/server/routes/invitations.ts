import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import { meSchema } from "../../shared/account.js";
import { hubErrors } from "../../shared/errors.js";
import {
	invitationLinkSchema,
	invitationPreviewSchema,
	invitationSchema,
	newInvitationSchema,
} from "../../shared/team.js";
import { isAdmin } from "../access.js";
import type { RouteDeps } from "../app.js";
import { recordAudit } from "../audit.js";
import { BREACHED_PASSWORD_MESSAGE, passwordBreached } from "../auth/breached-passwords.js";
import {
	acceptInvitation,
	cancelInvitation,
	createInvitation,
	describeInvitation,
	findOpenInvitation,
	type InvitationRefusal,
	invitationLink,
	listOpenInvitations,
	openInvitation,
	resendInvitation,
} from "../auth/invitations.js";
import { actorOf } from "../http/actor.js";
import type { Caller, HubEnv } from "../http/env.js";
import { errorResponse, fail } from "../http/errors.js";
import { PUBLIC } from "../http/openapi.js";
import { requireSignedIn } from "../http/session.js";
import { describeMe, nameSchema, passwordSchema } from "./me.js";

const tags = ["Team"];
const idParams = z.object({ id: z.coerce.number().int().positive() });
const tokenParams = z.object({ token: z.string().max(100) });

const json = <T extends z.ZodType>(schema: T, description: string) => ({
	description,
	content: { "application/json": { schema } },
});
const linkResponse = json(
	invitationLinkSchema,
	"The invitation and its link, valid 7 days; shown this once, since the hub keeps only a hash of it. `emailed`: also sent to the invited e-mail (SMTP on)",
);
const signedOut = errorResponse("Not signed in (`hub_unauthenticated`)");
const invalid = errorResponse("Invalid request (`hub_invalid_request`)");
const notAdmin = errorResponse(
	"Not an admin (`hub_forbidden`), or the write is not from the hub's pages (`hub_origin_refused`, `hub_csrf_invalid`)",
);
const notOpen = errorResponse("No such open invitation (`hub_not_found`)");
const unusable = {
	404: errorResponse("No invitation has this link; a resent invitation's old link is unknown (`hub_not_found`)"),
	410: errorResponse(
		"The invitation expired (`hub_invitation_expired`), was used (`hub_invitation_used`) or was cancelled (`hub_invitation_cancelled`)",
	),
};

const listRoute = createRoute({
	method: "get",
	path: "/api/v1/invitations",
	tags,
	summary: "The open invitations, expired ones included (admin)",
	middleware: [requireSignedIn] as const,
	responses: {
		200: json(z.object({ invitations: z.array(invitationSchema) }), "Open invitations, oldest first"),
		401: signedOut,
		403: notAdmin,
	},
});

const createInvitationRoute = createRoute({
	method: "post",
	path: "/api/v1/invitations",
	tags,
	summary: "Invite someone as an admin, or as a member with their access (admin)",
	description:
		"A member gets every project or chosen projects; an empty selection is refused, never read as every project.",
	middleware: [requireSignedIn] as const,
	request: {
		body: {
			content: {
				"application/json": {
					schema: newInvitationSchema.meta({
						example: {
							email: "lin@example.com",
							role: "member",
							access: { scope: "all", rights: { reports: "write", settings: "none", notifications: "read" } },
						},
					}),
				},
			},
			required: true,
		},
	},
	responses: {
		201: linkResponse,
		400: errorResponse("Invalid body, or a chosen project does not exist (`hub_invalid_request`)"),
		401: signedOut,
		403: notAdmin,
		409: errorResponse(
			"An account has this e-mail (`hub_email_taken`), or an open invitation does (`hub_invitation_exists`): resend or cancel it",
		),
	},
});

const resendRoute = createRoute({
	method: "post",
	path: "/api/v1/invitations/{id}/resend",
	tags,
	summary: "Give an open invitation a new link valid 7 days; the previous link stops working (admin)",
	middleware: [requireSignedIn] as const,
	request: { params: idParams },
	responses: { 200: linkResponse, 400: invalid, 401: signedOut, 403: notAdmin, 404: notOpen },
});

const cancelRoute = createRoute({
	method: "delete",
	path: "/api/v1/invitations/{id}",
	tags,
	summary: "Cancel an open invitation (admin)",
	middleware: [requireSignedIn] as const,
	request: { params: idParams },
	responses: { 204: { description: "Cancelled" }, 400: invalid, 401: signedOut, 403: notAdmin, 404: notOpen },
});

const previewRoute = createRoute({
	method: "get",
	...PUBLIC,
	path: "/api/v1/invitations/accept/{token}",
	tags,
	summary: "What an invitation link offers: the e-mail, the role and who invited (public)",
	request: { params: tokenParams },
	responses: { 200: json(invitationPreviewSchema, "The invitation"), 400: invalid, ...unusable },
});

const acceptRoute = createRoute({
	method: "post",
	...PUBLIC,
	path: "/api/v1/invitations/accept/{token}",
	tags,
	summary: "Accept an invitation with one's name and password, and sign in (public)",
	description:
		"Needs the hub's `Origin`, but no CSRF token without a session: the link's token is the secret that proves the request.",
	request: {
		params: tokenParams,
		body: {
			content: { "application/json": { schema: z.object({ name: nameSchema, password: passwordSchema }) } },
			required: true,
		},
	},
	responses: {
		201: json(meSchema, "The new account, signed in"),
		400: errorResponse(
			"Invalid request (`hub_invalid_request`), or a password on the breached-password list while its check is on (`hub_password_breached`)",
		),
		403: errorResponse("Not sent from the hub's pages (`hub_origin_refused`)"),
		...unusable,
		409: errorResponse("An account with the invited e-mail exists already (`hub_email_taken`)"),
	},
});

const refusals = {
	unknown: [hubErrors.notFound, "No invitation has this link. Ask for a new one."],
	expired: [hubErrors.invitationExpired, "This invitation expired. Ask an admin to resend it."],
	used: [hubErrors.invitationUsed, "This invitation was already used. Sign in instead."],
	cancelled: [hubErrors.invitationCancelled, "This invitation was cancelled."],
} as const;

function refuse(c: Context, refusal: InvitationRefusal) {
	const [error, message] = refusals[refusal];
	return fail(c, error, message);
}

/** Invitations (spec §6.4): admins invite, resend and cancel; the invited person opens and accepts the link. */
export function invitationRoutes(app: OpenAPIHono<HubEnv>, deps: RouteDeps): void {
	const { db, auth, config, queue } = deps;
	// The sealer of the invitation e-mails' jobs, only while e-mail is on: without a mail server none is queued.
	const emailWith = () => (deps.mailers.current() ? deps.jobSealer : undefined);
	const admin = (caller: Caller) => isAdmin(actorOf(db, caller));
	const onlyAdmins = (c: Context) => fail(c, hubErrors.forbidden, "Only an admin manages the team.");
	const answerLink = (id: number, token: string, emailed: boolean) => {
		const entry = findOpenInvitation(db, id);
		if (!entry) throw new Error("The invitation just written is not open");
		queue.poke();
		return { invitation: describeInvitation(entry), link: invitationLink(config.url, token), emailed };
	};

	// Registered before `/invitations/{id}/…`, so a token such as "resend" never reaches those routes.
	app.openapi(previewRoute, (c) => {
		const opened = openInvitation(db, c.req.valid("param").token);
		if ("refusal" in opened) return refuse(c, opened.refusal);
		const { email, role } = opened.invitation;
		return c.json({ email, role, invitedBy: opened.inviter }, 200);
	});

	app.openapi(acceptRoute, async (c) => {
		const { password, name } = c.req.valid("json");
		const { token } = c.req.valid("param");
		// The link is checked first, so an unusable one never reaches the outside service.
		const opened = openInvitation(db, token);
		if ("refusal" in opened) return refuse(c, opened.refusal);
		if (await passwordBreached(deps, password)) return fail(c, hubErrors.passwordBreached, BREACHED_PASSWORD_MESSAGE);
		const accepted = await acceptInvitation(db, auth, token, { name, password });
		if ("refusal" in accepted) {
			if (accepted.refusal !== "email_taken") return refuse(c, accepted.refusal);
			return fail(c, hubErrors.emailTaken, "An account with this e-mail exists already. Sign in instead.");
		}
		const { headers, response } = await auth.api.signInEmail({
			body: { email: accepted.email, password },
			headers: c.req.raw.headers,
			returnHeaders: true,
		});
		for (const cookie of headers.getSetCookie()) c.header("set-cookie", cookie, { append: true });
		return c.json(describeMe(deps, response.user.id, response.token, c.req.header("accept-language")), 201);
	});

	app.openapi(listRoute, (c) => {
		if (!admin(c.var.caller)) return onlyAdmins(c);
		return c.json({ invitations: listOpenInvitations(db).map(describeInvitation) }, 200);
	});

	app.openapi(createInvitationRoute, (c) => {
		if (!admin(c.var.caller)) return onlyAdmins(c);
		const sealer = emailWith();
		const invite = c.req.valid("json");
		const actor = c.var.caller.user.id;
		const created = db.transaction(() => {
			const answer = createInvitation(db, actor, invite, sealer);
			if (typeof answer === "object") {
				const data = { role: invite.role, access: invite.role === "member" ? invite.access : null };
				recordAudit(db, { actor, action: "invitation.created", target: { kind: "invitation", id: answer.id }, data });
			}
			return answer;
		});
		if (created === "unknown_project") return fail(c, hubErrors.invalidRequest, "A chosen project does not exist.");
		if (created === "email_taken") return fail(c, hubErrors.emailTaken, "An account with this e-mail exists already.");
		if (created === "invitation_exists") {
			return fail(c, hubErrors.invitationExists, "This e-mail has an open invitation: resend or cancel it.");
		}
		return c.json(answerLink(created.id, created.token, sealer !== undefined), 201);
	});

	app.openapi(resendRoute, (c) => {
		if (!admin(c.var.caller)) return onlyAdmins(c);
		const { id } = c.req.valid("param");
		const sealer = emailWith();
		const token = db.transaction(() => {
			const issued = resendInvitation(db, id, sealer);
			if (issued) {
				const target = { kind: "invitation", id };
				recordAudit(db, { actor: c.var.caller.user.id, action: "invitation.resent", target });
			}
			return issued;
		});
		if (!token) return fail(c, hubErrors.notFound, "No such open invitation.");
		return c.json(answerLink(id, token, sealer !== undefined), 200);
	});

	app.openapi(cancelRoute, (c) => {
		if (!admin(c.var.caller)) return onlyAdmins(c);
		const { id } = c.req.valid("param");
		const cancelled = db.transaction(() => {
			if (!cancelInvitation(db, id)) return false;
			recordAudit(db, {
				actor: c.var.caller.user.id,
				action: "invitation.cancelled",
				target: { kind: "invitation", id },
			});
			return true;
		});
		if (!cancelled) return fail(c, hubErrors.notFound, "No such open invitation.");
		return c.body(null, 204);
	});
}
