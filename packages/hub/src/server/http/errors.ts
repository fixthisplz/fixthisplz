import type { Context, ErrorHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { hubErrorBody, hubErrors } from "../../shared/errors.js";
import type { Log } from "../log.js";

/** Answers a management API error (one of `hubErrors`): `{ code, message }` with the code's status (spec §7.2). */
export function fail<S extends ContentfulStatusCode>(c: Context, error: { code: string; status: S }, message: string) {
	return c.json({ code: error.code, message }, error.status);
}

/** The OpenAPI description of an error answer, for a route's `responses`. */
export const errorResponse = (description: string) => ({
	description,
	content: { "application/json": { schema: hubErrorBody } },
});

/**
 * Answers what a handler or Hono threw as a management API error: a body Hono could not read is
 * `hub_invalid_request` or `hub_unsupported_media_type`, a user deleted while their request ran (`actorOf()`)
 * `hub_unauthenticated`, anything else `hub_internal_error`, logged as one entry.
 */
export function answerThrown(log: Log): ErrorHandler {
	return (error, c) => {
		if (error instanceof HTTPException && error.status === 400) return fail(c, hubErrors.invalidRequest, error.message);
		if (error instanceof HTTPException && error.status === 401) {
			return fail(c, hubErrors.unauthenticated, error.message);
		}
		if (error instanceof HTTPException && error.status === 415) {
			return fail(c, hubErrors.unsupportedMediaType, "Send the body as application/json.");
		}
		// The innermost cause: Drizzle wraps a database error in one whose message lists the query's parameters.
		let cause: unknown = error;
		while (cause instanceof Error && cause.cause instanceof Error) cause = cause.cause;
		log({
			level: "error",
			message: "unexpected error",
			method: c.req.method,
			path: c.req.path,
			error: cause instanceof Error ? (cause.stack ?? String(cause)) : String(cause),
		});
		return fail(c, hubErrors.internalError, "Unexpected error. The hub's log has the details.");
	};
}
