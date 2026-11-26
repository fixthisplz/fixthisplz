import { describe, expect, it } from "vitest";
import { createProject } from "../src/server/projects.js";
import { call, memberSignedIn, runJobs, signedIn, testApp } from "./helpers.js";
import { addReport } from "./report-fixtures.js";

const json = async (response: Response) => ({ status: response.status, body: await response.json() });

/** A hub with two reports of Shop, so the admin and Rob (reads Shop's reports) each have two notifications. */
async function bellHub() {
	const hub = testApp();
	const admin = await signedIn(hub.app);
	const shop = createProject(hub.db, { name: "Shop", color: "orange" });
	const rob = await memberSignedIn(
		hub,
		{
			scope: "projects",
			projects: [{ projectId: shop.id, rights: { reports: "read", settings: "none", notifications: "none" } }],
		},
		"rob@example.com",
	);
	await addReport(hub, shop.id);
	await addReport(hub, shop.id);
	await runJobs(hub);
	const list = async (session = admin, query = "") =>
		(await json(await call(hub.app, "GET", `/api/v1/notifications${query}`, { session }))).body;
	return { hub, admin, rob, shop, list };
}

describe("/api/v1/notifications", () => {
	it("lists one's notifications newest first with the unread count, and only the unread ones on demand", async () => {
		const { hub, admin, list } = await bellHub();

		const all = await list();
		expect(all).toEqual({
			notifications: [
				expect.objectContaining({ kind: "new_report", reports: [expect.objectContaining({ number: 2 })] }),
				expect.objectContaining({ kind: "new_report", reports: [expect.objectContaining({ number: 1 })] }),
			],
			next: null,
			unread: 2,
		});
		const [newest] = all.notifications;
		expect((await call(hub.app, "POST", `/api/v1/notifications/${newest.id}/read`, { session: admin })).status).toBe(
			204,
		);

		const unread = await list(admin, "?unread=true");
		expect(unread.notifications.map((item: { reports: { number: number }[] }) => item.reports[0]?.number)).toEqual([1]);
		expect(unread.unread).toBe(1);
		expect(await json(await call(hub.app, "GET", "/api/v1/notifications/unread", { session: admin }))).toEqual({
			status: 200,
			body: { count: 1 },
		});
	});

	it("marks every one read", async () => {
		const { hub, admin, rob, list } = await bellHub();

		expect((await call(hub.app, "POST", "/api/v1/notifications/read-all", { session: admin })).status).toBe(204);

		expect((await list()).unread).toBe(0);
		expect((await list(rob)).unread).toBe(2);
	});

	it("answers 404 for another person's notification or an unknown one", async () => {
		const { hub, rob, list } = await bellHub();
		const [mine] = (await list()).notifications;

		for (const id of [mine.id, 999_999]) {
			expect(await json(await call(hub.app, "POST", `/api/v1/notifications/${id}/read`, { session: rob }))).toEqual({
				status: 404,
				body: { code: "hub_not_found", message: expect.any(String) },
			});
		}
		expect((await list()).unread).toBe(2);
	});

	it("refuses a bad cursor", async () => {
		const { hub, admin } = await bellHub();

		expect((await call(hub.app, "GET", "/api/v1/notifications?cursor=abc", { session: admin })).status).toBe(400);
	});

	it("needs a session, and the write guard for marking read", async () => {
		const { hub, admin, list } = await bellHub();
		const [newest] = (await list()).notifications;

		for (const path of ["/api/v1/notifications", "/api/v1/notifications/unread"]) {
			expect((await call(hub.app, "GET", path)).status).toBe(401);
		}
		for (const path of [`/api/v1/notifications/${newest.id}/read`, "/api/v1/notifications/read-all"]) {
			expect((await call(hub.app, "POST", path)).status).toBe(401);
			expect((await call(hub.app, "POST", path, { session: admin, csrfToken: null })).status).toBe(403);
			expect((await call(hub.app, "POST", path, { session: admin, origin: "https://evil.example" })).status).toBe(403);
		}
		expect((await list()).unread).toBe(2);
	});
});
