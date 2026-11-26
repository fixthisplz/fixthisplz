import { asc, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { replaceMemberAccess } from "../src/server/access.js";
import { insertAccount } from "../src/server/auth/accounts.js";
import { reportActivity, reports, user } from "../src/server/db/schema/index.js";
import { createProject } from "../src/server/projects.js";
import type { MemberAccess, Rights } from "../src/shared/access.js";
import { ADMIN, call, memberSignedIn, signedIn, testApp } from "./helpers.js";
import { addReport } from "./report-fixtures.js";

type Hub = ReturnType<typeof testApp>;

const NONE: Rights = { reports: "none", settings: "none", notifications: "none" };
const only = (area: keyof Rights, level: Rights[keyof Rights]): Rights => ({ ...NONE, [area]: level });
const WRITE = only("reports", "write");

/** An admin, projects A and B with two reports each, and Rita who writes both and is assigned all four. */
async function assignedHub() {
	const hub = testApp();
	const admin = await signedIn(hub.app);
	const a = createProject(hub.db, { name: "A", color: "purple" });
	const b = createProject(hub.db, { name: "B", color: "green" });
	const inA = [await addReport(hub, a.id), await addReport(hub, a.id)];
	const inB = [await addReport(hub, b.id), await addReport(hub, b.id)];
	const rita = insertAccount(hub.db, { name: "Rita", email: "rita@example.com", role: "member", passwordHash: "x" });
	replaceMemberAccess(hub.db, rita, {
		scope: "projects",
		projects: [
			{ projectId: a.id, rights: WRITE },
			{ projectId: b.id, rights: WRITE },
		],
	});
	for (const id of [...inA, ...inB]) {
		const response = await call(hub.app, "PATCH", `/api/v1/reports/${id}`, {
			session: admin,
			body: { assigneeId: rita },
		});
		expect(response.status).toBe(200);
	}
	const adminId = hub.db.select().from(user).where(eq(user.email, ADMIN.email)).get()?.id;
	return { hub, admin, a, b, inA, inB, rita, adminId };
}

const assigneeOf = (hub: Hub, id: number) =>
	hub.db.select({ assigneeId: reports.assigneeId }).from(reports).where(eq(reports.id, id)).get()?.assigneeId;
const lastEntry = (hub: Hub, id: number) =>
	hub.db
		.select({
			kind: reportActivity.kind,
			userId: reportActivity.userId,
			from: reportActivity.fromValue,
			to: reportActivity.toValue,
		})
		.from(reportActivity)
		.where(eq(reportActivity.reportId, id))
		.orderBy(asc(reportActivity.id))
		.all()
		.at(-1);
const assign = (hub: Hub, admin: Awaited<ReturnType<typeof signedIn>>, userId: string, body: unknown) =>
	call(hub.app, "PATCH", `/api/v1/users/${userId}`, { session: admin, body });

describe("unassigning on a change of rights", () => {
	for (const [name, access] of [
		["removed from the project", (_a: number, b: number) => [{ projectId: b, rights: WRITE }]],
		[
			"lowered to reading its reports",
			(a: number, b: number) => [
				{ projectId: a, rights: only("reports", "read") },
				{ projectId: b, rights: WRITE },
			],
		],
	] as const) {
		it(`unassigns someone ${name} from that project's reports only, each with an entry by the admin`, async () => {
			const { hub, admin, a, b, inA, inB, rita, adminId } = await assignedHub();
			const memberAccess: MemberAccess = { scope: "projects", projects: access(a.id, b.id) };

			const response = await assign(hub, admin, rita, { role: "member", access: memberAccess });

			expect(response.status).toBe(200);
			for (const id of inA) {
				expect(assigneeOf(hub, id)).toBeNull();
				expect(lastEntry(hub, id)).toEqual({ kind: "assignee", userId: adminId, from: rita, to: null });
			}
			for (const id of inB) {
				expect(assigneeOf(hub, id)).toBe(rita);
				expect(lastEntry(hub, id)?.to).toBe(rita);
			}
		});
	}

	it("keeps every assignment when the person becomes admin or keeps writing everywhere", async () => {
		const { hub, admin, inA, inB, rita } = await assignedHub();

		await assign(hub, admin, rita, { role: "member", access: { scope: "all", rights: WRITE } });
		await assign(hub, admin, rita, { role: "admin" });

		for (const id of [...inA, ...inB]) {
			expect(assigneeOf(hub, id)).toBe(rita);
			expect(lastEntry(hub, id)?.to).toBe(rita);
		}
	});

	it("unassigns an admin demoted to a member without write on a project", async () => {
		const { hub, admin, b, inA, inB, rita } = await assignedHub();
		await assign(hub, admin, rita, { role: "admin" });

		await assign(hub, admin, rita, {
			role: "member",
			access: { scope: "projects", projects: [{ projectId: b.id, rights: WRITE }] },
		});

		expect(inA.map((id) => assigneeOf(hub, id))).toEqual([null, null]);
		expect(inB.map((id) => assigneeOf(hub, id))).toEqual([rita, rita]);
	});

	it("changes nothing when the change is refused", async () => {
		const { hub, admin, inA, rita } = await assignedHub();

		const response = await assign(hub, admin, rita, {
			role: "member",
			access: { scope: "projects", projects: [{ projectId: 999, rights: WRITE }] },
		});

		expect(response.status).toBe(400);
		expect(inA.map((id) => assigneeOf(hub, id))).toEqual([rita, rita]);
	});
});

describe("people limited by access", () => {
	it("refuses to assign a report to someone who only reads its project's reports", async () => {
		const { hub, admin, a, inA } = await assignedHub();
		const ray = insertAccount(hub.db, { name: "Ray", email: "ray@example.com", role: "member", passwordHash: "x" });
		replaceMemberAccess(hub.db, ray, {
			scope: "projects",
			projects: [{ projectId: a.id, rights: only("reports", "read") }],
		});

		const response = await call(hub.app, "PATCH", `/api/v1/reports/${inA[0]}`, {
			session: admin,
			body: { assigneeId: ray },
		});

		expect(response.status).toBe(400);
	});

	it("hides the assignees of a project the caller does not see", async () => {
		const { hub, a, b } = await assignedHub();
		const mia = await memberSignedIn(hub, { scope: "projects", projects: [{ projectId: a.id, rights: WRITE }] });

		const seen = await call(hub.app, "GET", `/api/v1/projects/${a.id}/assignees`, { session: mia });
		const hidden = await call(hub.app, "GET", `/api/v1/projects/${b.id}/assignees`, { session: mia });

		expect([seen.status, hidden.status]).toEqual([200, 404]);
	});
});
