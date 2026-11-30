import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { languageSchema, meSchema } from "../../shared/account.js";
import { hubErrors } from "../../shared/errors.js";
import type { RouteDeps } from "../app.js";
import { BREACHED_PASSWORD_MESSAGE, passwordBreached } from "../auth/breached-passwords.js";
import { createFirstAdmin, needsSetup } from "../auth/setup.js";
import { sameSecret } from "../crypto.js";
import type { HubEnv } from "../http/env.js";
import { errorResponse, fail } from "../http/errors.js";
import { SESSION_ONLY, sessionOnly } from "../http/key-rules.js";
import { PUBLIC } from "../http/openapi.js";
import { describeMe, nameSchema, passwordSchema } from "./me.js";

const getSetup = createRoute({
	method: "get",
	...PUBLIC,
	...SESSION_ONLY,
	path: "/api/v1/setup",
	middleware: [sessionOnly] as const,
	tags: ["Setup"],
	summary: "Whether the hub still needs its first admin",
	responses: {
		200: {
			description: "`needed` is true until the first admin exists",
			content: { "application/json": { schema: z.object({ needed: z.boolean() }) } },
		},
	},
});

const postSetup = createRoute({
	method: "post",
	...PUBLIC,
	...SESSION_ONLY,
	path: "/api/v1/setup",
	middleware: [sessionOnly] as const,
	tags: ["Setup"],
	summary: "Create the first admin with the setup code printed in the server log",
	description: "Signs the new admin in. Closed for good once any user exists.",
	request: {
		body: {
			content: {
				"application/json": {
					schema: z.object({
						code: z.string().max(100),
						name: nameSchema,
						email: z.email().toLowerCase(),
						password: passwordSchema,
						/** The language the setup page was shown in, which becomes the hub's default. */
						language: languageSchema.optional(),
					}),
				},
			},
			required: true,
		},
	},
	responses: {
		201: { description: "The first admin, signed in", content: { "application/json": { schema: meSchema } } },
		400: errorResponse(
			"Invalid body (`hub_invalid_request`), or a password on the breached-password list while its check is on (`hub_password_breached`)",
		),
		403: errorResponse(
			"Wrong setup code (`hub_setup_code_invalid`) or not sent from the hub's pages (`hub_origin_refused`)",
		),
		409: errorResponse("A user already exists (`hub_setup_closed`)"),
	},
});

/** The first-run setup (spec §6.1). `setupCode` is drawn at start-up only when no user existed. */
export function setupRoutes(app: OpenAPIHono<HubEnv>, deps: RouteDeps): void {
	const { db, auth, setupCode } = deps;
	const closed = "The hub already has its admin; ask them for an invitation.";

	app.openapi(getSetup, (c) => c.json({ needed: needsSetup(db) }, 200));

	app.openapi(postSetup, async (c) => {
		const { code, language, ...admin } = c.req.valid("json");
		if (!needsSetup(db)) return fail(c, hubErrors.setupClosed, closed);
		if (!setupCode || !sameSecret(setupCode, code)) {
			return fail(c, hubErrors.setupCodeInvalid, "Wrong setup code: copy it from the server log.");
		}
		if (await passwordBreached(deps, admin.password)) {
			return fail(c, hubErrors.passwordBreached, BREACHED_PASSWORD_MESSAGE);
		}
		if (!(await createFirstAdmin(db, auth, admin, language))) return fail(c, hubErrors.setupClosed, closed);

		const { headers, response } = await auth.api.signInEmail({
			body: { email: admin.email, password: admin.password },
			headers: c.req.raw.headers,
			returnHeaders: true,
		});
		for (const cookie of headers.getSetCookie()) c.header("set-cookie", cookie, { append: true });
		return c.json(describeMe(deps, response.user.id, response.token, c.req.header("accept-language")), 201);
	});
}
