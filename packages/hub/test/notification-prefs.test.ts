import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { loadActor } from "../src/server/access.js";
import { notificationPrefs, user } from "../src/server/db/schema/index.js";
import { readNotificationPrefs, replaceNotificationPrefs, wants } from "../src/server/notification-prefs.js";
import { createProject, deleteProject } from "../src/server/projects.js";
import type { Rights } from "../src/shared/access.js";
import { ADMIN, call, memberSignedIn, signedIn, testApp } from "./helpers.js";

const NONE: Rights = { reports: "none", settings: "none", notifications: "none" };
const READ: Rights = { ...NONE, reports: "read" };
/** Every choice on both channels as a person who never chose has them: e-mail for new reports per role. */
const DEFAULTS = (newByEmail: boolean) => ({
	newReports: { hub: true, email: newByEmail },
	assigned: { hub: true, email: true },
	mentioned: { hub: true, email: true },
	statusChanged: { hub: true, email: false },
});
const project = (projectId: number, name: string, color: string, hub: boolean | null, email: boolean | null) => ({
	projectId,
	name,
	color,
	hub,
	email,
});

async function prefsHub({ email = false }: { email?: boolean } = {}) {
	const hub = testApp({ email });
	const admin = await signedIn(hub.app);
	const shop = createProject(hub.db, { name: "Shop", color: "orange" });
	const blog = createProject(hub.db, { name: "Blog", color: "green" });
	const hidden = createProject(hub.db, { name: "Hidden", color: "red" });
	const member = await memberSignedIn(hub, {
		scope: "projects",
		projects: [
			{ projectId: shop.id, rights: READ },
			{ projectId: blog.id, rights: READ },
			{ projectId: hidden.id, rights: { ...NONE, settings: "read" } },
		],
	});
	const idOf = (email: string) => hub.db.select().from(user).where(eq(user.email, email)).get()?.id ?? "";
	const actor = (email: string) => {
		const found = loadActor(hub.db, idOf(email));
		if (!found) throw new Error("No such user");
		return found;
	};
	return { hub, admin, member, shop, blog, hidden, actor };
}

describe("notification preferences", () => {
	it("defaults to every in-hub choice on, and by e-mail new reports for admins only and no status changes", async () => {
		const { hub, shop, blog, actor } = await prefsHub();

		expect(readNotificationPrefs(hub.db, actor(ADMIN.email))).toEqual({
			choices: DEFAULTS(true),
			projects: [
				project(blog.id, "Blog", "green", null, null),
				expect.objectContaining({ name: "Hidden" }),
				project(shop.id, "Shop", "orange", null, null),
			],
		});
		const member = actor("mia@example.com");
		expect(readNotificationPrefs(hub.db, member)).toEqual({
			choices: DEFAULTS(false),
			projects: [project(blog.id, "Blog", "green", null, null), project(shop.id, "Shop", "orange", null, null)],
		});
		expect(wants(hub.db, member, shop.id, "newReports", "email")).toBe(false);
		expect(wants(hub.db, member, shop.id, "newReports", "hub")).toBe(true);
		expect(wants(hub.db, member, shop.id, "assigned", "email")).toBe(true);
		expect(wants(hub.db, member, shop.id, "mentioned", "email")).toBe(true);
		expect(wants(hub.db, member, shop.id, "statusChanged", "email")).toBe(false);
		expect(wants(hub.db, member, shop.id, "statusChanged", "hub")).toBe(true);
		expect(wants(hub.db, actor(ADMIN.email), shop.id, "newReports", "email")).toBe(true);
	});

	it("keeps each channel apart, and reads back what was written", async () => {
		const { hub, shop, actor } = await prefsHub();
		const member = actor("mia@example.com");
		const choices = {
			newReports: { hub: false, email: true },
			assigned: { hub: true, email: false },
			mentioned: { hub: false, email: true },
			statusChanged: { hub: false, email: true },
		};

		replaceNotificationPrefs(hub.db, member, { choices, projects: [] });

		expect(readNotificationPrefs(hub.db, member).choices).toEqual(choices);
		expect(wants(hub.db, member, shop.id, "newReports", "hub")).toBe(false);
		expect(wants(hub.db, member, shop.id, "assigned", "email")).toBe(false);
		expect(wants(hub.db, member, shop.id, "statusChanged", "email")).toBe(true);
		expect(wants(hub.db, member, shop.id, "statusChanged", "hub")).toBe(false);
	});

	it("a project's choice overrides the hub-wide one for new reports, per channel and both ways", async () => {
		const { hub, shop, blog, actor } = await prefsHub();
		const member = actor("mia@example.com");

		replaceNotificationPrefs(hub.db, member, {
			choices: { ...DEFAULTS(false), newReports: { hub: false, email: false } },
			projects: [{ projectId: shop.id, hub: null, email: true }],
		});
		expect(wants(hub.db, member, shop.id, "newReports", "email")).toBe(true);
		expect(wants(hub.db, member, shop.id, "newReports", "hub")).toBe(false);
		expect(wants(hub.db, member, blog.id, "newReports", "email")).toBe(false);

		replaceNotificationPrefs(hub.db, member, {
			choices: DEFAULTS(true),
			projects: [{ projectId: shop.id, hub: false, email: null }],
		});
		expect(wants(hub.db, member, shop.id, "newReports", "hub")).toBe(false);
		expect(wants(hub.db, member, shop.id, "newReports", "email")).toBe(true);
		expect(wants(hub.db, member, blog.id, "newReports", "hub")).toBe(true);
		expect(readNotificationPrefs(hub.db, member).projects).toEqual([
			expect.objectContaining({ projectId: blog.id, hub: null, email: null }),
			expect.objectContaining({ projectId: shop.id, hub: false, email: null }),
		]);
	});

	it("refuses a project whose reports the person does not read, and writes nothing", async () => {
		const { hub, hidden, actor } = await prefsHub();
		const member = actor("mia@example.com");

		for (const projectId of [hidden.id, 999]) {
			expect(
				replaceNotificationPrefs(hub.db, member, {
					choices: DEFAULTS(true),
					projects: [{ projectId, hub: true, email: true }],
				}),
			).toBe("unknown_project");
		}
		expect(hub.db.select().from(notificationPrefs).all()).toEqual([]);
	});

	it("ignores the row of a project no longer readable, and drops it on the next change", async () => {
		const { hub, shop, actor } = await prefsHub();
		const member = actor("mia@example.com");
		replaceNotificationPrefs(hub.db, member, {
			choices: DEFAULTS(false),
			projects: [{ projectId: shop.id, hub: null, email: true }],
		});
		deleteProject(hub.db, hub.config.dataDir, shop.id, member.id);

		expect(readNotificationPrefs(hub.db, member).projects.map((entry) => entry.name)).toEqual(["Blog"]);
		replaceNotificationPrefs(hub.db, member, { choices: DEFAULTS(false), projects: [] });
		expect(hub.db.select().from(notificationPrefs).all()).toHaveLength(1);
	});
});

describe("/api/v1/me/notifications", () => {
	it("answers the choices, the readable projects and whether e-mail is on", async () => {
		for (const email of [true, false]) {
			const { hub, member, shop } = await prefsHub({ email });

			const response = await call(hub.app, "GET", "/api/v1/me/notifications", { session: member });

			expect(response.status).toBe(200);
			expect(await response.json()).toEqual({
				emailEnabled: email,
				choices: DEFAULTS(false),
				projects: [expect.objectContaining({ name: "Blog" }), expect.objectContaining({ projectId: shop.id })],
			});
		}
	});

	it("replaces them and answers the result", async () => {
		const { hub, member, shop } = await prefsHub();
		const body = {
			choices: { ...DEFAULTS(true), mentioned: { hub: false, email: false } },
			projects: [{ projectId: shop.id, hub: false, email: true }],
		};

		const response = await call(hub.app, "PUT", "/api/v1/me/notifications", { session: member, body });

		expect(response.status).toBe(200);
		const answer = await response.json();
		expect(answer.choices).toEqual(body.choices);
		expect(answer.projects).toContainEqual(expect.objectContaining({ projectId: shop.id, hub: false, email: true }));
	});

	it("refuses a hidden project like an unknown one, and a project given twice", async () => {
		const { hub, member, hidden, shop } = await prefsHub();
		const put = (projects: unknown) =>
			call(hub.app, "PUT", "/api/v1/me/notifications", {
				session: member,
				body: { choices: DEFAULTS(false), projects },
			});

		const answers = await Promise.all(
			[[{ projectId: hidden.id, hub: true, email: null }], [{ projectId: 999, hub: true, email: null }]].map(
				async (projects) => (await put(projects)).json(),
			),
		);
		expect(answers[0]).toEqual(answers[1]);
		expect(answers[0]).toMatchObject({ code: "hub_invalid_request" });
		const twice = await put([
			{ projectId: shop.id, hub: true, email: null },
			{ projectId: shop.id, hub: false, email: null },
		]);
		expect(twice.status).toBe(400);
	});

	it("needs a session and the write guard", async () => {
		const { hub, member } = await prefsHub();
		const body = { choices: DEFAULTS(false), projects: [] };

		expect((await call(hub.app, "GET", "/api/v1/me/notifications")).status).toBe(401);
		expect((await call(hub.app, "PUT", "/api/v1/me/notifications", { body })).status).toBe(401);
		expect(
			(await call(hub.app, "PUT", "/api/v1/me/notifications", { session: member, body, csrfToken: null })).status,
		).toBe(403);
	});
});
