import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { hubErrors } from "../../shared/errors.js";
import { hubNotificationPageSchema } from "../../shared/hub-notifications.js";
import type { RouteDeps } from "../app.js";
import { actorOf } from "../http/actor.js";
import type { HubEnv } from "../http/env.js";
import { errorResponse, fail } from "../http/errors.js";
import { requireSignedIn } from "../http/session.js";
import {
	countUnreadNotifications,
	listHubNotifications,
	markAllNotificationsRead,
	markNotificationRead,
} from "../notify/hub-notifications.js";

const tags = ["Bell"];
const signedOut = errorResponse("Not signed in (`hub_unauthenticated`)");
const refusedWrite = errorResponse(
	"Write refused: wrong `Origin` or CSRF token (`hub_origin_refused`, `hub_csrf_invalid`)",
);
const marked = { description: "Marked read" };

const listRoute = createRoute({
	method: "get",
	path: "/api/v1/notifications",
	tags,
	summary: "One's notifications, newest first, 30 a page, with the unread count",
	description:
		"Only those of projects whose reports one still reads, each with its reports that still exist; the actor's current name, null for a former member.",
	middleware: [requireSignedIn] as const,
	request: {
		query: z.object({
			unread: z.enum(["true", "false"]).optional().describe("`true`: the unread ones only"),
			cursor: z
				.string()
				.regex(/^[1-9]\d{0,15}$/)
				.optional()
				.describe("The `next` of the previous page"),
		}),
	},
	responses: {
		200: {
			description: "A page of notifications, the cursor of the next one (null on the last) and the unread count",
			content: { "application/json": { schema: hubNotificationPageSchema } },
		},
		400: errorResponse("A bad `unread` or cursor (`hub_invalid_request`)"),
		401: signedOut,
	},
});

const unreadRoute = createRoute({
	method: "get",
	path: "/api/v1/notifications/unread",
	tags,
	summary: "How many of one's notifications are unread: what the dashboard polls",
	middleware: [requireSignedIn] as const,
	responses: {
		200: {
			description: "The unread count",
			content: { "application/json": { schema: z.object({ count: z.number().int() }) } },
		},
		401: signedOut,
	},
});

const readRoute = createRoute({
	method: "post",
	path: "/api/v1/notifications/{id}/read",
	tags,
	summary: "Mark one of one's notifications read",
	middleware: [requireSignedIn] as const,
	request: { params: z.object({ id: z.coerce.number().int().positive() }) },
	responses: {
		204: marked,
		400: errorResponse("Not a notification id (`hub_invalid_request`)"),
		401: signedOut,
		403: refusedWrite,
		404: errorResponse(
			"No such notification of one's own, or of a project whose reports one no longer reads (`hub_not_found`)",
		),
	},
});

const readAllRoute = createRoute({
	method: "post",
	path: "/api/v1/notifications/read-all",
	tags,
	summary: "Mark every one of one's notifications read",
	middleware: [requireSignedIn] as const,
	responses: { 204: marked, 401: signedOut, 403: refusedWrite },
});

/** The bell (spec §7.2, §10.2): every signed-in person's own notifications. */
export function notificationRoutes(app: OpenAPIHono<HubEnv>, { db }: RouteDeps): void {
	app.openapi(listRoute, (c) => {
		const { unread, cursor } = c.req.valid("query");
		const page = listHubNotifications(db, actorOf(db, c.var.signedIn), {
			unread: unread === "true",
			cursor: cursor === undefined ? undefined : Number(cursor),
		});
		return c.json(page, 200);
	});

	app.openapi(unreadRoute, (c) => c.json({ count: countUnreadNotifications(db, actorOf(db, c.var.signedIn)) }, 200));

	app.openapi(readRoute, (c) => {
		const found = markNotificationRead(db, actorOf(db, c.var.signedIn), c.req.valid("param").id, new Date());
		if (!found) return fail(c, hubErrors.notFound, "No such notification.");
		return c.body(null, 204);
	});

	app.openapi(readAllRoute, (c) => {
		markAllNotificationsRead(db, actorOf(db, c.var.signedIn), new Date());
		return c.body(null, 204);
	});
}
