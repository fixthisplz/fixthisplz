import { createRoute, type OpenAPIHono, type z } from "@hono/zod-openapi";
import { eq } from "drizzle-orm";
import type { Context } from "hono";
import type { AuditValue } from "../../shared/audit.js";
import { hubErrors } from "../../shared/errors.js";
import {
	backupSettingsPatchSchema,
	backupSettingsSchema,
	deliverySettingsPatchSchema,
	deliverySettingsSchema,
	emailStatusSchema,
	emailTestResultSchema,
	generalSettingsPatchSchema,
	generalSettingsSchema,
	mailServerInputSchema,
	passwordSettingsPatchSchema,
	passwordSettingsSchema,
	privacySettingsPatchSchema,
	privacySettingsSchema,
	securitySettingsPatchSchema,
	securitySettingsSchema,
} from "../../shared/settings.js";
import { isAdmin } from "../access.js";
import type { RouteDeps } from "../app.js";
import { recordAudit } from "../audit.js";
import type { HubDatabase } from "../db/database.js";
import { user } from "../db/schema/index.js";
import { actorOf } from "../http/actor.js";
import type { Caller, HubEnv } from "../http/env.js";
import { errorResponse, fail } from "../http/errors.js";
import { requireSignedIn } from "../http/session.js";
import { rescheduleMaintenance } from "../jobs/recurring.js";
import { testEmail } from "../notify/email-templates.js";
import { describeEmailStatus, mailServerSealer, removeMailServer, saveMailServer } from "../notify/mail-server.js";
import { MailError } from "../notify/mailer.js";
import { languageFor } from "../preferences.js";
import {
	changeBackupSettings,
	changeDeliverySettings,
	changeGeneralSettings,
	changePasswordSettings,
	changePrivacySettings,
	changeSecuritySettings,
	emailHub,
	readBackupSettings,
	readDeliverySettings,
	readGeneralSettings,
	readPasswordSettings,
	readPrivacySettings,
	readSecuritySettings,
} from "../settings.js";

const tags = ["Hub settings"];
const signedOut = errorResponse("Not signed in (`hub_unauthenticated`)");
const notAdmin = errorResponse(
	"Not an admin (`hub_forbidden`), or the write is not from the hub's pages (`hub_origin_refused`, `hub_csrf_invalid`)",
);
const general = {
	description: "The general settings, each stored or default",
	content: { "application/json": { schema: generalSettingsSchema } },
};
const delivery = {
	description: "Every value of the queue, e-mail and webhooks, stored or default",
	content: { "application/json": { schema: deliverySettingsSchema } },
};

const getGeneral = createRoute({
	method: "get",
	path: "/api/v1/settings/general",
	tags,
	summary: "The hub's name, the bell's refresh interval and how long its notifications are kept (admin)",
	middleware: [requireSignedIn] as const,
	responses: { 200: general, 401: signedOut, 403: notAdmin },
});

const patchGeneral = createRoute({
	method: "patch",
	path: "/api/v1/settings/general",
	tags,
	summary: "Change some general settings (admin)",
	description:
		"Sends only the values it changes, each checked against its bounds; `notificationRetentionDays: null` keeps the notifications forever.",
	middleware: [requireSignedIn] as const,
	request: {
		body: {
			content: {
				"application/json": {
					schema: generalSettingsPatchSchema.meta({
						example: { hubName: "Acme bugs", notificationRefreshSeconds: 60 },
					}),
				},
			},
			required: true,
		},
	},
	responses: {
		200: general,
		400: errorResponse("Invalid body (`hub_invalid_request`)"),
		401: signedOut,
		403: notAdmin,
	},
});

const getDelivery = createRoute({
	method: "get",
	path: "/api/v1/settings/delivery",
	tags,
	summary: "Attempts, retry delays, pace, retention and webhook limits (admin)",
	middleware: [requireSignedIn] as const,
	responses: { 200: delivery, 401: signedOut, 403: notAdmin },
});

const patchDelivery = createRoute({
	method: "patch",
	path: "/api/v1/settings/delivery",
	tags,
	summary: "Change some of these values (admin)",
	description:
		"Sends only the values it changes; each is checked against its bounds, then the whole once merged: there is always exactly one retry delay fewer than `maxAttempts`, so a change of `maxAttempts` sends the matching `retryDelaysSeconds`. `null` keeps forever where allowed. Applies from the worker's next run.",
	middleware: [requireSignedIn] as const,
	request: {
		body: {
			content: {
				"application/json": {
					schema: deliverySettingsPatchSchema.meta({
						example: { maxAttempts: 3, retryDelaysSeconds: [60, 300], jobsRetentionDays: null },
					}),
				},
			},
			required: true,
		},
	},
	responses: {
		200: delivery,
		400: errorResponse("A value out of its bounds, or delays not matching the attempts (`hub_invalid_request`)"),
		401: signedOut,
		403: notAdmin,
	},
});

const privacy = {
	description: "The retention of each kind of data, stored or default",
	content: { "application/json": { schema: privacySettingsSchema } },
};
const backups = {
	description: "The daily backup, the copies kept and the low disk warning, stored or default",
	content: { "application/json": { schema: backupSettingsSchema } },
};
const outOfBounds = errorResponse("A value out of its bounds, or an unknown one (`hub_invalid_request`)");

const getPrivacy = createRoute({
	method: "get",
	path: "/api/v1/settings/privacy",
	tags,
	summary: "How long done reports, screenshots, reporter e-mails, closed invitations and the audit are kept (admin)",
	middleware: [requireSignedIn] as const,
	responses: { 200: privacy, 401: signedOut, 403: notAdmin },
});

const patchPrivacy = createRoute({
	method: "patch",
	path: "/api/v1/settings/privacy",
	tags,
	summary: "Change some retention values (admin)",
	description:
		"Sends only the values it changes, each checked against its bounds; `null` keeps forever (for screenshots: as long as the report). The daily maintenance applies them.",
	middleware: [requireSignedIn] as const,
	request: {
		body: {
			content: {
				"application/json": {
					schema: privacySettingsPatchSchema.meta({
						example: { doneReportsKeptMonths: 24, reporterEmailsKeptDays: null },
					}),
				},
			},
			required: true,
		},
	},
	responses: { 200: privacy, 400: outOfBounds, 401: signedOut, 403: notAdmin },
});

const passwords = {
	description: "The breached-password check, on or off, and its timeout, stored or default",
	content: { "application/json": { schema: passwordSettingsSchema } },
};

const getPasswords = createRoute({
	method: "get",
	path: "/api/v1/settings/passwords",
	tags,
	summary: "Whether new passwords are checked against the breached-password list, and how long it waits (admin)",
	middleware: [requireSignedIn] as const,
	responses: { 200: passwords, 401: signedOut, 403: notAdmin },
});

const patchPasswords = createRoute({
	method: "patch",
	path: "/api/v1/settings/passwords",
	tags,
	summary: "Turn the breached-password check on or off, or change its timeout (admin)",
	description:
		"Off by default: on, every password chosen (setup, invitation, profile, reset) is checked with the range API of api.pwnedpasswords.com, an outside service that receives only the first 5 characters of its SHA-1. When the service fails or takes longer than `breachedTimeoutSeconds`, the password is accepted.",
	middleware: [requireSignedIn] as const,
	request: {
		body: {
			content: {
				"application/json": {
					schema: passwordSettingsPatchSchema.meta({ example: { breachedCheck: true, breachedTimeoutSeconds: 3 } }),
				},
			},
			required: true,
		},
	},
	responses: { 200: passwords, 400: outOfBounds, 401: signedOut, 403: notAdmin },
});

const security = {
	description: "The two-factor values and the API key limits, each stored or default",
	content: { "application/json": { schema: securitySettingsSchema } },
};

const getSecurity = createRoute({
	method: "get",
	path: "/api/v1/settings/security",
	tags,
	summary:
		"Two-factor (required for admins, failed codes, lockout, time to type the code, recovery codes) and the API key limits (admin)",
	middleware: [requireSignedIn] as const,
	responses: { 200: security, 401: signedOut, 403: notAdmin },
});

const patchSecurity = createRoute({
	method: "patch",
	path: "/api/v1/settings/security",
	tags,
	summary: "Change some two-factor values and API key limits (admin)",
	description:
		"Sends only the values it changes, each checked against its bounds; they apply from the next request. `requireTwoFactorForAdmins: true` needs two-factor on for the admin sending it. `apiKeyMaxLifetimeDays: null` is no limit, so a new key may never expire; lowering a limit keeps the existing keys.",
	middleware: [requireSignedIn] as const,
	request: {
		body: {
			content: {
				"application/json": {
					schema: securitySettingsPatchSchema.meta({ example: { apiKeysPerPerson: 5, apiKeyMaxLifetimeDays: 90 } }),
				},
			},
			required: true,
		},
	},
	responses: {
		200: security,
		400: outOfBounds,
		401: signedOut,
		403: notAdmin,
		409: errorResponse("Requiring two-factor without using it (`hub_two_factor_required`)"),
	},
});

const getBackups = createRoute({
	method: "get",
	path: "/api/v1/settings/backups",
	tags,
	summary: "The daily backup on or off, the copies kept, the low disk warning (admin)",
	middleware: [requireSignedIn] as const,
	responses: { 200: backups, 401: signedOut, 403: notAdmin },
});

const patchBackups = createRoute({
	method: "patch",
	path: "/api/v1/settings/backups",
	tags,
	summary: "Change some backup values (admin)",
	description:
		"Sends only the values it changes, each checked against its bounds; `null` keeps every copy of that kind.",
	middleware: [requireSignedIn] as const,
	request: {
		body: {
			content: {
				"application/json": { schema: backupSettingsPatchSchema.meta({ example: { enabled: true, dailyKept: 14 } }) },
			},
			required: true,
		},
	},
	responses: { 200: backups, 400: outOfBounds, 401: signedOut, 403: notAdmin },
});

const json = <T extends z.ZodType>(schema: T, description: string) => ({
	description,
	content: { "application/json": { schema } },
});

const emailStatus = json(emailStatusSchema, "E-mail delivery: on or off, where its server comes from, that server");
const fromEnvironment = errorResponse(
	"`SMTP_URL` sets the mail server; change it in the hub's environment (`hub_email_from_environment`)",
);

const getEmail = createRoute({
	method: "get",
	path: "/api/v1/settings/email",
	tags,
	summary: "Whether e-mails are on, and the mail server they go through (admin)",
	description:
		"`SMTP_URL` in the environment wins over the server stored here (`source: environment`, its user left out). Never a password: `hasPassword` says whether one is stored.",
	middleware: [requireSignedIn] as const,
	responses: { 200: emailStatus, 401: signedOut, 403: notAdmin },
});

const putEmail = createRoute({
	method: "put",
	path: "/api/v1/settings/email",
	tags,
	summary: "Set the mail server (admin)",
	description:
		"Applies at once, without a restart. `password` left out keeps the stored one while the host, port, security and user stay the same (else `400`), `null` removes it; it is stored sealed and never answered. With `security: none` the password travels in clear.",
	middleware: [requireSignedIn] as const,
	request: {
		body: {
			content: {
				"application/json": {
					schema: mailServerInputSchema.meta({
						example: {
							host: "smtp.example.com",
							port: 587,
							security: "starttls",
							user: "bugs@example.com",
							password: "app-password",
							from: "Acme bugs <bugs@example.com>",
						},
					}),
				},
			},
			required: true,
		},
	},
	responses: {
		200: emailStatus,
		400: errorResponse(
			"An invalid host, port, security or sender, or no `password` while one is stored and the host, port, security or user changed (`hub_invalid_request`)",
		),
		401: signedOut,
		403: notAdmin,
		409: fromEnvironment,
	},
});

const deleteEmail = createRoute({
	method: "delete",
	path: "/api/v1/settings/email",
	tags,
	summary: "Forget the mail server, turning e-mail off (admin)",
	middleware: [requireSignedIn] as const,
	responses: { 204: { description: "E-mail is off" }, 401: signedOut, 403: notAdmin, 409: fromEnvironment },
});

const testEmailRoute = createRoute({
	method: "post",
	path: "/api/v1/settings/email/test",
	tags,
	summary: "Send a test e-mail to oneself at once (admin)",
	description: "An SMTP failure is answered `200 { ok: false, error }`, the error being the SMTP code, never its text.",
	middleware: [requireSignedIn] as const,
	responses: {
		200: json(emailTestResultSchema, "Sent, or why not"),
		401: signedOut,
		403: notAdmin,
		409: errorResponse("E-mails are off: no mail server (`hub_email_disabled`)"),
	},
});

// The values a change moved, each from and to; unchanged ones left out.
function changesOf<T extends object>(before: T, after: T): Record<string, AuditValue> {
	const entries = Object.entries(after).filter(
		([key, to]) => JSON.stringify(before[key as keyof T]) !== JSON.stringify(to),
	);
	return Object.fromEntries(entries.map(([key, to]) => [key, { from: before[key as keyof T] as AuditValue, to }]));
}

/**
 * Runs a change of a section in one transaction with its `settings.changed` entry (only when a value moved); answers
 * what `change` answered.
 */
function auditedChange<T extends object>(
	db: HubDatabase,
	actor: string,
	section: string,
	read: () => T,
	change: () => T | { invalid: string },
): T | { invalid: string } {
	return db.transaction(() => {
		const before = read();
		const after = change();
		if ("invalid" in after) return after;
		const changes = changesOf(before, after);
		if (Object.keys(changes).length > 0)
			recordAudit(db, { actor, action: "settings.changed", data: { section, changes } });
		return after;
	});
}

/**
 * Hub-wide settings (spec §7.2, §10.6): General, delivery, privacy, the breached-password check, security, backups and the mail
 * server, for admins.
 */
export function settingsRoutes(app: OpenAPIHono<HubEnv>, { db, config, mailers }: RouteDeps): void {
	const admin = (caller: Caller) => isAdmin(actorOf(db, caller));
	const onlyAdmins = (c: Context) => fail(c, hubErrors.forbidden, "Only an admin changes the hub's settings.");
	const usesTwoFactor = (userId: string) =>
		db.select({ on: user.twoFactorEnabled }).from(user).where(eq(user.id, userId)).get()?.on === true;
	const seal = mailServerSealer(config);
	const setByEnvironment = (c: Context) =>
		fail(c, hubErrors.emailFromEnvironment, "SMTP_URL sets the mail server: change it in the hub's environment.");

	app.openapi(getGeneral, (c) => (admin(c.var.caller) ? c.json(readGeneralSettings(db), 200) : onlyAdmins(c)));

	// Answers a change of a section, `400` when it is out of bounds.
	const changeOf = <T extends object>(
		c: Context,
		caller: Caller,
		section: string,
		read: () => T,
		change: () => T | { invalid: string },
	) => {
		if (!admin(caller)) return onlyAdmins(c);
		const answer = auditedChange(db, caller.user.id, section, read, change);
		if ("invalid" in answer) return fail(c, hubErrors.invalidRequest, answer.invalid);
		return c.json(answer, 200);
	};

	app.openapi(patchGeneral, (c) =>
		changeOf(
			c,
			c.var.caller,
			"general",
			() => readGeneralSettings(db),
			() => changeGeneralSettings(db, c.req.valid("json")),
		),
	);

	app.openapi(getDelivery, (c) => (admin(c.var.caller) ? c.json(readDeliverySettings(db), 200) : onlyAdmins(c)));

	app.openapi(patchDelivery, (c) =>
		changeOf(
			c,
			c.var.caller,
			"delivery",
			() => readDeliverySettings(db),
			() => {
				const answer = changeDeliverySettings(db, c.req.valid("json"));
				if (!("invalid" in answer)) rescheduleMaintenance(db, new Date());
				return answer;
			},
		),
	);

	app.openapi(getPrivacy, (c) => (admin(c.var.caller) ? c.json(readPrivacySettings(db), 200) : onlyAdmins(c)));

	app.openapi(patchPrivacy, (c) =>
		changeOf(
			c,
			c.var.caller,
			"privacy",
			() => readPrivacySettings(db),
			() => changePrivacySettings(db, c.req.valid("json")),
		),
	);

	app.openapi(getPasswords, (c) => (admin(c.var.caller) ? c.json(readPasswordSettings(db), 200) : onlyAdmins(c)));

	app.openapi(patchPasswords, (c) =>
		changeOf(
			c,
			c.var.caller,
			"passwords",
			() => readPasswordSettings(db),
			() => changePasswordSettings(db, c.req.valid("json")),
		),
	);

	app.openapi(getSecurity, (c) => (admin(c.var.caller) ? c.json(readSecuritySettings(db), 200) : onlyAdmins(c)));

	app.openapi(patchSecurity, (c) => {
		const patch = c.req.valid("json");
		const caller = c.var.caller;
		if (admin(caller) && patch.requireTwoFactorForAdmins && !usesTwoFactor(caller.user.id)) {
			return fail(c, hubErrors.twoFactorRequiredChange, "Turn two-factor on for yourself first.");
		}
		return changeOf(
			c,
			caller,
			"security",
			() => readSecuritySettings(db),
			() => changeSecuritySettings(db, patch),
		);
	});

	app.openapi(getBackups, (c) => (admin(c.var.caller) ? c.json(readBackupSettings(db), 200) : onlyAdmins(c)));

	app.openapi(patchBackups, (c) =>
		changeOf(
			c,
			c.var.caller,
			"backups",
			() => readBackupSettings(db),
			() => changeBackupSettings(db, c.req.valid("json")),
		),
	);

	app.openapi(getEmail, (c) => (admin(c.var.caller) ? c.json(describeEmailStatus(db, config), 200) : onlyAdmins(c)));

	app.openapi(putEmail, (c) => {
		if (!admin(c.var.caller)) return onlyAdmins(c);
		if (config.smtpUrl) return setByEnvironment(c);
		const input = c.req.valid("json");
		const saved = db.transaction(() => {
			if (saveMailServer(db, seal, input) === "password needed") return false;
			const { host, port, security } = input;
			const passwordChanged = input.password !== undefined;
			recordAudit(db, {
				actor: c.var.caller.user.id,
				action: "email.server_saved",
				data: { host, port, security, passwordChanged },
			});
			return true;
		});
		if (!saved) {
			return fail(c, hubErrors.invalidRequest, "Type the password again: the host, port, security or user changed.");
		}
		// Builds the new mailer now, so its check of the server is logged at once (`smtp ready` or `smtp unreachable`).
		mailers.current();
		return c.json(describeEmailStatus(db, config), 200);
	});

	app.openapi(deleteEmail, (c) => {
		if (!admin(c.var.caller)) return onlyAdmins(c);
		if (config.smtpUrl) return setByEnvironment(c);
		db.transaction(() => {
			removeMailServer(db);
			recordAudit(db, { actor: c.var.caller.user.id, action: "email.server_removed" });
		});
		mailers.current();
		return c.body(null, 204);
	});

	app.openapi(testEmailRoute, async (c) => {
		if (!admin(c.var.caller)) return onlyAdmins(c);
		const mailer = mailers.current();
		if (!mailer) return fail(c, hubErrors.emailDisabled, "E-mails are off: the hub has no mail server.");
		const content = testEmail(emailHub(db, config.url, languageFor(db, c.var.caller.user.id, undefined)));
		try {
			await mailer.send({ to: c.var.caller.user.email, ...content });
			return c.json({ ok: true as const }, 200);
		} catch (error) {
			if (!(error instanceof MailError)) throw error;
			return c.json({ ok: false as const, error: error.detail }, 200);
		}
	});
}
