import { z } from "zod";

/**
 * The management API's error codes (spec §7.2), each with its HTTP status; a code answered with two statuses has one
 * entry per status.
 */
export const hubErrors = {
	invalidRequest: { code: "hub_invalid_request", status: 400 },
	passwordInvalid: { code: "hub_password_invalid", status: 400 },
	passwordBreached: { code: "hub_password_breached", status: 400 },
	linkInvalid: { code: "hub_link_invalid", status: 400 },
	/** A wrong code while turning two-factor on (signed in: never 401, which signs the dashboard out). */
	twoFactorCodeInvalid: { code: "hub_two_factor_invalid", status: 400 },
	originInvalid: { code: "hub_origin_invalid", status: 400 },
	webhookUrlInvalid: { code: "hub_webhook_url_invalid", status: 400 },
	unauthenticated: { code: "hub_unauthenticated", status: 401 },
	signInFailed: { code: "hub_sign_in_failed", status: 401 },
	/** A wrong code at the second step of signing in, or no live challenge. */
	twoFactorInvalid: { code: "hub_two_factor_invalid", status: 401 },
	originRefused: { code: "hub_origin_refused", status: 403 },
	csrfInvalid: { code: "hub_csrf_invalid", status: 403 },
	setupCodeInvalid: { code: "hub_setup_code_invalid", status: 403 },
	forbidden: { code: "hub_forbidden", status: 403 },
	keyReadOnly: { code: "hub_key_read_only", status: 403 },
	keyNotAllowed: { code: "hub_key_not_allowed", status: 403 },
	/** An admin held by the two-factor requirement (spec §6.2) on any other route. */
	twoFactorRequired: { code: "hub_two_factor_required", status: 403 },
	notFound: { code: "hub_not_found", status: 404 },
	setupClosed: { code: "hub_setup_closed", status: 409 },
	originExists: { code: "hub_origin_exists", status: 409 },
	emailTaken: { code: "hub_email_taken", status: 409 },
	invitationExists: { code: "hub_invitation_exists", status: 409 },
	lastAdmin: { code: "hub_last_admin", status: 409 },
	trackerLimit: { code: "hub_tracker_limit", status: 409 },
	statusLocked: { code: "hub_status_locked", status: 409 },
	statusResolved: { code: "hub_status_resolved", status: 409 },
	emailDisabled: { code: "hub_email_disabled", status: 409 },
	emailFromEnvironment: { code: "hub_email_from_environment", status: 409 },
	jobState: { code: "hub_job_state", status: 409 },
	webhookLimit: { code: "hub_webhook_limit", status: 409 },
	keyLimit: { code: "hub_key_limit", status: 409 },
	/** A change refused because it needs two-factor: requiring it without using it, turning it off while required. */
	twoFactorRequiredChange: { code: "hub_two_factor_required", status: 409 },
	deliveryPending: { code: "hub_delivery_pending", status: 409 },
	privacyChanged: { code: "hub_privacy_changed", status: 409 },
	backupRunning: { code: "hub_backup_running", status: 409 },
	invitationExpired: { code: "hub_invitation_expired", status: 410 },
	invitationUsed: { code: "hub_invitation_used", status: 410 },
	invitationCancelled: { code: "hub_invitation_cancelled", status: 410 },
	unsupportedMediaType: { code: "hub_unsupported_media_type", status: 415 },
	signInLocked: { code: "hub_sign_in_locked", status: 429 },
	rateLimited: { code: "hub_rate_limited", status: 429 },
	internalError: { code: "hub_internal_error", status: 500 },
} as const;

/** One of the management API's error codes. */
export type HubErrorCode = (typeof hubErrors)[keyof typeof hubErrors]["code"];

/** The body of every management API error. */
export const hubErrorBody = z.object({ code: z.string(), message: z.string() });
