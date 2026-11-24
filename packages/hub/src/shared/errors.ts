import { z } from "zod";

/** The management API's error codes (spec §7.2), each with its HTTP status. */
export const hubErrors = {
	invalidRequest: { code: "hub_invalid_request", status: 400 },
	passwordInvalid: { code: "hub_password_invalid", status: 400 },
	unauthenticated: { code: "hub_unauthenticated", status: 401 },
	signInFailed: { code: "hub_sign_in_failed", status: 401 },
	originRefused: { code: "hub_origin_refused", status: 403 },
	csrfInvalid: { code: "hub_csrf_invalid", status: 403 },
	setupCodeInvalid: { code: "hub_setup_code_invalid", status: 403 },
	notFound: { code: "hub_not_found", status: 404 },
	setupClosed: { code: "hub_setup_closed", status: 409 },
	unsupportedMediaType: { code: "hub_unsupported_media_type", status: 415 },
	signInLocked: { code: "hub_sign_in_locked", status: 429 },
	internalError: { code: "hub_internal_error", status: 500 },
} as const;

/** One of the management API's error codes. */
export type HubErrorCode = (typeof hubErrors)[keyof typeof hubErrors]["code"];

/** The body of every management API error. */
export const hubErrorBody = z.object({ code: z.string(), message: z.string() });
