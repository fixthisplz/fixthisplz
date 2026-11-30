import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { listAudit, recordAudit } from "../src/server/audit.js";
import { auditLog } from "../src/server/db/schema/index.js";
import { setVia, withRequestContext } from "../src/server/http/request-context.js";
import { createProject } from "../src/server/projects.js";
import { type AuditPage, auditActions, auditGroupOf } from "../src/shared/audit.js";
import { ADMIN, call, memberSignedIn, signedIn, testApp, testDatabase } from "./helpers.js";

const adminId = (db: ReturnType<typeof testDatabase>["db"]) =>
	db.$client.prepare<[], { id: string }>("SELECT id FROM user WHERE role = 'admin'").get()?.id ?? "";

describe("recordAudit", () => {
	it("names the API key of the request that made the change, and nothing outside a request", async () => {
		const { db } = testDatabase();
		const app = new Hono().use(withRequestContext).get("/", async (c) => {
			setVia({ key: "Deploy script", prefix: "sk_AbCd1234" });
			// After an await, as a route's own work goes on.
			await Promise.resolve();
			recordAudit(db, { actor: null, action: "retention.ran" });
			return c.body(null, 204);
		});

		await app.request("/");
		recordAudit(db, { actor: null, action: "backup.created" });

		expect(db.select({ action: auditLog.action, data: auditLog.data }).from(auditLog).all()).toEqual([
			{ action: "retention.ran", data: { via: { key: "Deploy script", prefix: "sk_AbCd1234" } } },
			{ action: "backup.created", data: {} },
		]);
	});

	it("writes nothing when the change's transaction rolls back", () => {
		const { db } = testDatabase();
		expect(() =>
			db.transaction((tx) => {
				recordAudit(tx, { actor: null, action: "retention.ran" });
				throw new Error("the change failed");
			}),
		).toThrow("the change failed");
		expect(db.select().from(auditLog).all()).toEqual([]);
	});

	it("refuses a value that could hold a secret", () => {
		const { db } = testDatabase();
		for (const key of ["password", "token", "url", "secret", "email", "description"]) {
			expect(() => recordAudit(db, { actor: null, action: "retention.ran", data: { [key]: "x" } })).toThrow(key);
			expect(() =>
				recordAudit(db, { actor: null, action: "settings.changed", data: { changes: { [key]: { from: 1, to: 2 } } } }),
			).toThrow(key);
		}
		expect(db.select().from(auditLog).all()).toEqual([]);
	});

	it("snapshots the actor's name and the project's name", async () => {
		const { app, db } = testApp();
		await signedIn(app);
		const project = createProject(db, { name: "Shop", color: "orange" });
		recordAudit(db, { actor: adminId(db), action: "project.archived", projectId: project.id });
		const [entry] = listAudit(db, {}).entries;
		expect(entry).toMatchObject({
			actor: { id: adminId(db), name: ADMIN.name },
			action: "project.archived",
			group: "projects",
			project: { id: project.id, name: "Shop" },
			target: null,
			data: {},
		});
	});
});

describe("auditGroupOf", () => {
	it("puts every action in one group", () => {
		for (const action of auditActions) expect(typeof auditGroupOf(action)).toBe("string");
		expect(new Set(auditActions).size).toBe(auditActions.length);
	});
});

describe("GET /api/v1/audit", () => {
	it("answers only admins", async () => {
		const { app, db } = testApp();
		expect((await call(app, "GET", "/api/v1/audit")).status).toBe(401);
		await signedIn(app);
		const member = await memberSignedIn({ app, db }, null);
		const refused = await call(app, "GET", "/api/v1/audit", { session: member });
		expect(refused.status).toBe(403);
		expect(await refused.json()).toMatchObject({ code: "hub_forbidden" });
	});

	it("keeps a deleted person's name and a deleted project's name", async () => {
		const { app, db } = testApp();
		const session = await signedIn(app);
		await memberSignedIn({ app, db }, null);
		const mia = db.$client.prepare<[], { id: string }>("SELECT id FROM user WHERE role = 'member'").get()?.id ?? "";
		const project = createProject(db, { name: "Shop", color: "orange" });
		recordAudit(db, { actor: mia, action: "session_revoked", projectId: project.id });
		db.$client.prepare("DELETE FROM user WHERE id = ?").run(mia);
		db.$client.prepare("DELETE FROM projects WHERE id = ?").run(project.id);

		const response = await call(app, "GET", "/api/v1/audit?group=sign_in", { session });
		const page = (await response.json()) as AuditPage;
		expect(page.entries.find((entry) => entry.action === "session_revoked")).toMatchObject({
			actor: { id: null, name: "Mia Member" },
			project: { id: null, name: "Shop" },
		});
	});

	it("filters by group, person, System, project and dates", async () => {
		const { app, db } = testApp();
		const session = await signedIn(app);
		const admin = adminId(db);
		const shop = createProject(db, { name: "Shop", color: "orange" });
		db.$client.exec("DELETE FROM audit_log");
		const at = (iso: string) => new Date(iso);
		recordAudit(db, { actor: admin, action: "project.archived", projectId: shop.id }, at("2026-03-01T10:00:00Z"));
		recordAudit(db, { actor: null, action: "retention.ran" }, at("2026-03-02T10:00:00Z"));
		recordAudit(
			db,
			{ actor: admin, action: "settings.changed", data: { section: "general" } },
			at("2026-03-03T10:00:00Z"),
		);

		const actions = async (query: string) => {
			const response = await call(app, "GET", `/api/v1/audit${query}`, { session });
			expect(response.status).toBe(200);
			return ((await response.json()) as AuditPage).entries.map((entry) => entry.action);
		};
		expect(await actions("")).toEqual(["settings.changed", "retention.ran", "project.archived"]);
		expect(await actions("?group=projects")).toEqual(["project.archived"]);
		expect(await actions(`?actorId=${admin}`)).toEqual(["settings.changed", "project.archived"]);
		expect(await actions("?actorId=system")).toEqual(["retention.ran"]);
		expect(await actions(`?projectId=${shop.id}`)).toEqual(["project.archived"]);
		expect(await actions("?from=2026-03-02T00:00:00Z&to=2026-03-03T00:00:00Z")).toEqual(["retention.ran"]);
		expect((await call(app, "GET", "/api/v1/audit?group=nope", { session })).status).toBe(400);
		expect((await call(app, "GET", "/api/v1/audit?cursor=abc", { session })).status).toBe(400);
	});

	it("pages 50 entries at a time, newest first", async () => {
		const { app, db } = testApp();
		const session = await signedIn(app);
		db.$client.exec("DELETE FROM audit_log");
		const start = Date.UTC(2026, 0, 1);
		for (let index = 0; index < 51; index++) {
			// Two entries share each time, so the cursor needs the id too.
			recordAudit(
				db,
				{ actor: null, action: "retention.ran", data: { index } },
				new Date(start + Math.floor(index / 2)),
			);
		}
		const first = (await (await call(app, "GET", "/api/v1/audit", { session })).json()) as AuditPage;
		expect(first.entries).toHaveLength(50);
		expect(first.entries[0]?.data.index).toBe(50);
		expect(first.next).not.toBeNull();
		const second = (await (
			await call(app, "GET", `/api/v1/audit?cursor=${first.next}`, { session })
		).json()) as AuditPage;
		expect(second.entries.map((entry) => entry.data.index)).toEqual([0]);
		expect(second.next).toBeNull();
	});
});
