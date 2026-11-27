import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { loadActor, replaceMemberAccess } from "../src/server/access.js";
import { jobs, notifications, user } from "../src/server/db/schema/index.js";
import { recurringHandlers } from "../src/server/jobs/recurring.js";
import { replaceNotificationPrefs } from "../src/server/notification-prefs.js";
import type { HubEvent } from "../src/server/notify/events.js";
import {
	countUnreadNotifications,
	insertHubNotifications,
	listHubNotifications,
	markAllNotificationsRead,
	markNotificationRead,
	pruneNotifications,
	recipientsOf,
} from "../src/server/notify/hub-notifications.js";
import { createProject } from "../src/server/projects.js";
import { changeGeneralSettings, readDeliverySettings } from "../src/server/settings.js";
import type { Rights } from "../src/shared/access.js";
import type { NotificationChoices } from "../src/shared/notifications.js";
import { ADMIN, call, memberSignedIn, runJobs, signedIn, testApp } from "./helpers.js";
import { addReport } from "./report-fixtures.js";

const NONE: Rights = { reports: "none", settings: "none", notifications: "none" };
const READ: Rights = { ...NONE, reports: "read" };
const WRITE: Rights = { ...NONE, reports: "write" };
const DAY = 86_400_000;
const ALL_ON: NotificationChoices = {
	newReports: { hub: true, email: true },
	assigned: { hub: true, email: true },
	mentioned: { hub: true, email: true },
	statusChanged: { hub: true, email: true },
};

/** A hub without e-mail: the admin Ada, Shop with Rita (writes its reports) and Rob (reads them), Otto on Other. */
async function bellHub() {
	const hub = testApp();
	const admin = await signedIn(hub.app);
	const shop = createProject(hub.db, { name: "Shop", color: "orange" });
	const other = createProject(hub.db, { name: "Other", color: "green" });
	const member = (email: string, projectId: number, rights: Rights) =>
		memberSignedIn(hub, { scope: "projects", projects: [{ projectId, rights }] }, email);
	const rita = await member("rita@example.com", shop.id, WRITE);
	const rob = await member("rob@example.com", shop.id, READ);
	await member("otto@example.com", other.id, READ);
	const idOf = (email: string) => hub.db.select().from(user).where(eq(user.email, email)).get()?.id ?? "";
	const actor = (email: string) => {
		const found = loadActor(hub.db, idOf(email));
		if (!found) throw new Error("No such user");
		return found;
	};
	const bell = (email: string, options: { unread?: boolean } = {}) =>
		listHubNotifications(hub.db, actor(email), options).notifications;
	const run = () => runJobs(hub);
	const clear = () => hub.db.delete(notifications).run();
	return { hub, admin, rita, rob, shop, other, idOf, actor, bell, run, clear };
}

type Bell = Awaited<ReturnType<typeof bellHub>>;

const patch = (bell: Bell, session: Bell["admin"], id: number, body: unknown) =>
	call(bell.hub.app, "PATCH", `/api/v1/reports/${id}`, { session, body });

/** A report of Shop whose new-report notifications are already cleared. */
async function quietReport(bell: Bell): Promise<number> {
	const id = await addReport(bell.hub, bell.shop.id);
	await bell.run();
	bell.clear();
	return id;
}

describe("in-hub notifications", () => {
	it("tell every reader of the project of a new report, by their in-hub choice, never others", async () => {
		const bell = await bellHub();
		const id = await addReport(bell.hub, bell.shop.id);
		await bell.run();

		for (const email of [ADMIN.email, "rita@example.com", "rob@example.com"]) {
			expect(bell.bell(email)).toEqual([
				{
					id: expect.any(Number),
					kind: "new_report",
					createdAt: expect.any(String),
					readAt: null,
					actor: null,
					project: { id: bell.shop.id, name: "Shop", color: "orange" },
					reports: [{ id, number: 1 }],
					status: null,
				},
			]);
		}
		expect(bell.bell("otto@example.com")).toEqual([]);

		replaceNotificationPrefs(bell.hub.db, bell.actor("rob@example.com"), {
			choices: { ...ALL_ON, newReports: { hub: false, email: true } },
			projects: [],
		});
		replaceNotificationPrefs(bell.hub.db, bell.actor("rita@example.com"), {
			choices: { ...ALL_ON, newReports: { hub: false, email: false } },
			projects: [{ projectId: bell.shop.id, hub: true, email: null }],
		});
		bell.clear();
		await addReport(bell.hub, bell.shop.id);
		await bell.run();
		expect(bell.bell("rob@example.com")).toEqual([]);
		expect(bell.bell("rita@example.com")).toHaveLength(1);
	});

	it("tell the new assignee, unless they assigned themselves; a bulk assignment is one notification", async () => {
		const bell = await bellHub();
		const ids = [await quietReport(bell), await quietReport(bell), await quietReport(bell)];
		const rita = bell.idOf("rita@example.com");

		await patch(bell, bell.rita, ids[0] as number, { assigneeId: rita });
		await bell.run();
		expect(bell.bell("rita@example.com")).toEqual([]);

		await call(bell.hub.app, "POST", "/api/v1/reports/bulk", {
			session: bell.admin,
			body: { ids, action: "assignee", value: rita },
		});
		await bell.run();
		expect(bell.bell("rita@example.com")).toEqual([
			expect.objectContaining({
				kind: "assigned",
				actor: { id: bell.idOf(ADMIN.email), name: ADMIN.name },
				reports: [
					{ id: ids[1], number: 2 },
					{ id: ids[2], number: 3 },
				],
			}),
		]);
		expect(bell.bell(ADMIN.email)).toEqual([]);
	});

	it("tell each person a note mentions, never its author", async () => {
		const bell = await bellHub();
		const id = await quietReport(bell);
		const [ada, rita, rob] = [ADMIN.email, "rita@example.com", "rob@example.com"].map(bell.idOf);

		await call(bell.hub.app, "POST", `/api/v1/reports/${id}/notes`, {
			session: bell.rita,
			body: { body: "@Ada @Rob look", mentions: [ada, rob, rita] },
		});
		await bell.run();

		expect(bell.bell(ADMIN.email)).toEqual([
			expect.objectContaining({ kind: "mentioned", reports: [{ id, number: 1 }] }),
		]);
		expect(bell.bell("rob@example.com")).toHaveLength(1);
		expect(bell.bell("rita@example.com")).toEqual([]);
	});

	it("tell the assignee of a report whose status changed, grouped per assignee, unless they changed it", async () => {
		const bell = await bellHub();
		const ids = [await quietReport(bell), await quietReport(bell), await quietReport(bell)];
		const [rita, ada] = ["rita@example.com", ADMIN.email].map(bell.idOf);
		await patch(bell, bell.admin, ids[0] as number, { assigneeId: rita });
		await patch(bell, bell.admin, ids[1] as number, { assigneeId: rita });
		await patch(bell, bell.rita, ids[2] as number, { assigneeId: ada });
		await bell.run();
		bell.clear();

		await call(bell.hub.app, "POST", "/api/v1/reports/bulk", {
			session: bell.rita,
			body: { ids, action: "status", value: "fixed" },
		});
		await bell.run();
		expect(bell.bell("rita@example.com")).toEqual([]);
		expect(bell.bell(ADMIN.email)).toEqual([
			expect.objectContaining({
				kind: "status_changed",
				actor: { id: rita, name: "Mia Member" },
				reports: [{ id: ids[2], number: 3 }],
				status: { key: "fixed", label: null },
			}),
		]);

		await call(bell.hub.app, "POST", "/api/v1/reports/bulk", {
			session: bell.admin,
			body: { ids, action: "status", value: "confirmed" },
		});
		await bell.run();
		expect(bell.bell("rita@example.com")).toEqual([
			expect.objectContaining({
				kind: "status_changed",
				reports: [
					{ id: ids[0], number: 1 },
					{ id: ids[1], number: 2 },
				],
				status: { key: "confirmed", label: null },
			}),
		]);
	});

	it("are written once when a fan-out runs again", async () => {
		const bell = await bellHub();
		await addReport(bell.hub, bell.shop.id);
		const job = bell.hub.db
			.select()
			.from(jobs)
			.all()
			.find((row) => row.kind === "notify.fan_out");
		if (!job) throw new Error("No fan-out queued");
		const { event } = job.payload as { event: HubEvent };
		await bell.run();

		insertHubNotifications(bell.hub.db, event, recipientsOf(bell.hub.db, event), new Date());

		expect(bell.hub.db.select().from(notifications).all()).toHaveLength(3);
	});

	it("are left out and not counted once the project's reports are no longer read", async () => {
		const bell = await bellHub();
		await addReport(bell.hub, bell.shop.id);
		await bell.run();
		expect(countUnreadNotifications(bell.hub.db, bell.actor("rob@example.com"))).toBe(1);

		replaceMemberAccess(bell.hub.db, bell.idOf("rob@example.com"), {
			scope: "projects",
			projects: [{ projectId: bell.shop.id, rights: { ...NONE, settings: "read" } }],
		});

		expect(bell.bell("rob@example.com")).toEqual([]);
		expect(countUnreadNotifications(bell.hub.db, bell.actor("rob@example.com"))).toBe(0);
	});

	it("go with their report or note, drop a deleted report from a bulk one, and keep a deleted actor's", async () => {
		const bell = await bellHub();
		const ids = [await quietReport(bell), await quietReport(bell)];
		const rob = bell.idOf("rob@example.com");
		await call(bell.hub.app, "POST", "/api/v1/reports/bulk", {
			session: bell.rita,
			body: { ids, action: "assignee", value: bell.idOf(ADMIN.email) },
		});
		const note = await call(bell.hub.app, "POST", `/api/v1/reports/${ids[0]}/notes`, {
			session: bell.rita,
			body: { body: "@Rob", mentions: [rob] },
		});
		await bell.run();
		expect(bell.bell("rob@example.com")).toHaveLength(1);

		const { id: noteId } = (await note.json()) as { id: number };
		await call(bell.hub.app, "DELETE", `/api/v1/reports/${ids[0]}/notes/${noteId}`, { session: bell.rita });
		expect(bell.bell("rob@example.com")).toEqual([]);

		await call(bell.hub.app, "DELETE", `/api/v1/reports/${ids[0]}`, { session: bell.admin });
		await call(bell.hub.app, "DELETE", `/api/v1/users/${bell.idOf("rita@example.com")}`, { session: bell.admin });
		expect(bell.bell(ADMIN.email)).toEqual([
			expect.objectContaining({ kind: "assigned", actor: null, reports: [{ id: ids[1], number: 2 }] }),
		]);

		await call(bell.hub.app, "DELETE", `/api/v1/reports/${ids[1]}`, { session: bell.admin });
		expect(bell.bell(ADMIN.email)).toEqual([]);
		expect(countUnreadNotifications(bell.hub.db, bell.actor(ADMIN.email))).toBe(0);
	});

	it("are marked read one by one, only one's own, or all at once", async () => {
		const bell = await bellHub();
		await addReport(bell.hub, bell.shop.id);
		await addReport(bell.hub, bell.shop.id);
		await bell.run();
		const [newest, oldest] = bell.bell("rob@example.com");
		const now = new Date();

		expect(markNotificationRead(bell.hub.db, bell.actor(ADMIN.email), newest?.id ?? 0, now)).toBe(false);
		expect(markNotificationRead(bell.hub.db, bell.actor("rob@example.com"), newest?.id ?? 0, now)).toBe(true);
		expect(bell.bell("rob@example.com", { unread: true }).map((item) => item.id)).toEqual([oldest?.id]);
		expect(bell.bell("rob@example.com")[0]?.readAt).toBe(now.toISOString());

		markAllNotificationsRead(bell.hub.db, bell.actor("rob@example.com"), now);
		expect(countUnreadNotifications(bell.hub.db, bell.actor("rob@example.com"))).toBe(0);
		expect(countUnreadNotifications(bell.hub.db, bell.actor(ADMIN.email))).toBe(2);
	});

	it("page newest first with a cursor", async () => {
		const bell = await bellHub();
		for (let index = 0; index < 32; index++) await addReport(bell.hub, bell.shop.id);
		await bell.run();

		const first = listHubNotifications(bell.hub.db, bell.actor("rob@example.com"), {});
		expect(first.notifications).toHaveLength(30);
		expect(first.unread).toBe(32);
		expect(first.notifications[0]?.reports[0]?.number).toBe(32);
		const second = listHubNotifications(bell.hub.db, bell.actor("rob@example.com"), { cursor: Number(first.next) });
		expect(second.notifications.map((item) => item.reports[0]?.number)).toEqual([2, 1]);
		expect(second.next).toBeNull();
	});

	it("are pruned after the retention, read or not, and kept forever with null", async () => {
		const bell = await bellHub();
		await addReport(bell.hub, bell.shop.id);
		await bell.run();
		const later = new Date(Date.now() + 91 * DAY);

		pruneNotifications(bell.hub.db, null, later);
		expect(bell.hub.db.select().from(notifications).all()).toHaveLength(3);
		pruneNotifications(bell.hub.db, 92, later);
		expect(bell.hub.db.select().from(notifications).all()).toHaveLength(3);
		pruneNotifications(bell.hub.db, 90, later);
		expect(bell.hub.db.select().from(notifications).all()).toEqual([]);
	});

	it("are pruned by the daily maintenance with the General retention", async () => {
		const bell = await bellHub();
		await addReport(bell.hub, bell.shop.id);
		await bell.run();
		const prune = recurringHandlers({ db: bell.hub.db, dataDir: bell.hub.config.dataDir, log: () => {} })["jobs.prune"];
		const run = (now: Date) =>
			prune?.run(
				{},
				{ id: 0, kind: "jobs.prune", payload: {}, attempts: 1 },
				{
					now,
					settings: readDeliverySettings(bell.hub.db),
				},
			);

		changeGeneralSettings(bell.hub.db, { notificationRetentionDays: 10 });
		await run(new Date(Date.now() + 9 * DAY));
		expect(bell.hub.db.select().from(notifications).all()).toHaveLength(3);
		await run(new Date(Date.now() + 11 * DAY));
		expect(bell.hub.db.select().from(notifications).all()).toEqual([]);
	});
});
