import { createRoute, type OpenAPIHono, type z } from "@hono/zod-openapi";
import type { Context } from "hono";
import { hubErrors } from "../../shared/errors.js";
import {
	deliverySettingsPatchSchema,
	deliverySettingsSchema,
	emailStatusSchema,
	emailTestResultSchema,
	generalSettingsPatchSchema,
	generalSettingsSchema,
	mailServerInputSchema,
} from "../../shared/settings.js";
import { isAdmin } from "../access.js";
import type { RouteDeps } from "../app.js";
import { actorOf } from "../http/actor.js";
import type { HubEnv, SignedIn } from "../http/env.js";
import { errorResponse, fail } from "../http/errors.js";
import { requireSignedIn } from "../http/session.js";
import { testEmail } from "../notify/email-templates.js";
import { describeEmailStatus, mailServerSealer, removeMailServer, saveMailServer } from "../notify/mail-server.js";
import { MailError } from "../notify/mailer.js";
import {
	changeDeliverySettings,
	changeGeneralSettings,
	hubName,
	readDeliverySettings,
	readGeneralSettings,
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

/** Hub-wide settings (spec §7.2, §10.6): General, the delivery values and the mail server, for admins. */
export function settingsRoutes(app: OpenAPIHono<HubEnv>, { db, config, mailers }: RouteDeps): void {
	const admin = (signedIn: SignedIn) => isAdmin(actorOf(db, signedIn));
	const onlyAdmins = (c: Context) => fail(c, hubErrors.forbidden, "Only an admin changes the hub's settings.");
	const seal = mailServerSealer(config.secret);
	const setByEnvironment = (c: Context) =>
		fail(c, hubErrors.emailFromEnvironment, "SMTP_URL sets the mail server: change it in the hub's environment.");

	app.openapi(getGeneral, (c) => (admin(c.var.signedIn) ? c.json(readGeneralSettings(db), 200) : onlyAdmins(c)));

	app.openapi(patchGeneral, (c) =>
		admin(c.var.signedIn) ? c.json(changeGeneralSettings(db, c.req.valid("json")), 200) : onlyAdmins(c),
	);

	app.openapi(getDelivery, (c) => (admin(c.var.signedIn) ? c.json(readDeliverySettings(db), 200) : onlyAdmins(c)));

	app.openapi(patchDelivery, (c) => {
		if (!admin(c.var.signedIn)) return onlyAdmins(c);
		const answer = changeDeliverySettings(db, c.req.valid("json"));
		if ("invalid" in answer) return fail(c, hubErrors.invalidRequest, answer.invalid);
		return c.json(answer, 200);
	});

	app.openapi(getEmail, (c) => (admin(c.var.signedIn) ? c.json(describeEmailStatus(db, config), 200) : onlyAdmins(c)));

	app.openapi(putEmail, (c) => {
		if (!admin(c.var.signedIn)) return onlyAdmins(c);
		if (config.smtpUrl) return setByEnvironment(c);
		if (saveMailServer(db, seal, c.req.valid("json")) === "password needed") {
			return fail(c, hubErrors.invalidRequest, "Type the password again: the host, port, security or user changed.");
		}
		// Builds the new mailer now, so its check of the server is logged at once (`smtp ready` or `smtp unreachable`).
		mailers.current();
		return c.json(describeEmailStatus(db, config), 200);
	});

	app.openapi(deleteEmail, (c) => {
		if (!admin(c.var.signedIn)) return onlyAdmins(c);
		if (config.smtpUrl) return setByEnvironment(c);
		removeMailServer(db);
		mailers.current();
		return c.body(null, 204);
	});

	app.openapi(testEmailRoute, async (c) => {
		if (!admin(c.var.signedIn)) return onlyAdmins(c);
		const mailer = mailers.current();
		if (!mailer) return fail(c, hubErrors.emailDisabled, "E-mails are off: the hub has no mail server.");
		const content = testEmail({ name: hubName(db), url: config.url });
		try {
			await mailer.send({ to: c.var.signedIn.user.email, ...content });
			return c.json({ ok: true as const }, 200);
		} catch (error) {
			if (!(error instanceof MailError)) throw error;
			return c.json({ ok: false as const, error: error.detail }, 200);
		}
	});
}
