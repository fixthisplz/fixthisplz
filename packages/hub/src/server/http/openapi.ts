import type { OpenAPIHono } from "@hono/zod-openapi";
import type { HubEnv } from "./env.js";

/** Spread into a public route's `createRoute()`: the OpenAPI document says it needs no key nor session (`[]`). */
export const PUBLIC: { security: [] } = { security: [] };

// An operation as `apiDocument()` reads and completes it.
type Operation = { security?: Record<string, string[]>[]; "x-session-only"?: true };

/**
 * The management API's OpenAPI document (spec §7.2), built once: Hono's, with the two security schemes and `security`
 * on every operation: as declared (`PUBLIC`), the session alone on a session-only one, else a key or the session.
 */
export function apiDocument(app: OpenAPIHono<HubEnv>): ReturnType<OpenAPIHono<HubEnv>["getOpenAPI31Document"]> {
	const document = app.getOpenAPI31Document({
		openapi: "3.1.0",
		info: { title: "FixThisPlz hub API", version: "1" },
	});
	for (const operations of Object.values(document.paths ?? {})) {
		for (const operation of Object.values(operations) as Operation[]) {
			operation.security ??= operation["x-session-only"] ? [{ session: [] }] : [{ bearer: [] }, { session: [] }];
		}
	}
	document.components = {
		...document.components,
		securitySchemes: {
			bearer: {
				type: "http",
				scheme: "bearer",
				bearerFormat: "sk_…",
				description:
					"A personal API key (Profile → API keys): `Authorization: Bearer sk_…`. It has its owner's rights, or only their reads when read-only; cookies are then ignored, and writes need no `Origin` nor CSRF token.",
			},
			session: {
				type: "apiKey",
				in: "cookie",
				name: "fixthisplz.session_token",
				description:
					"The dashboard's session cookie (`__Secure-fixthisplz.session_token` on https). Writes also send the session's CSRF token (`csrfToken` of `GET /api/v1/me`) as `X-CSRF-Token`, from the hub's own `Origin`.",
			},
		},
	};
	return document;
}
