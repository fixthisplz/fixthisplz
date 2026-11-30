import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { account, invitations, memberAccess, session, user } from "../src/server/db/schema/index.js";
import type { Rights } from "../src/shared/access.js";
import {
	ADMIN,
	call,
	MEMBER_PASSWORD,
	memberSignedIn,
	sessionOf,
	signedIn,
	type TestSession,
	testApp,
} from "./helpers.js";

type Hub = ReturnType<typeof testApp>;

const READ: Rights = { reports: "read", settings: "none", notifications: "none" };
const WRITE: Rights = { reports: "write", settings: "write", notifications: "write" };

const json = async (response: Response) => ({ status: response.status, body: await response.json() });
const idOf = (hub: Hub, email: string) =>
	hub.db.select({ id: user.id }).from(user).where(eq(user.email, email)).get()?.id ?? "";

async function newProject(hub: Hub, admin: TestSession, name = "Site"): Promise<number> {
	const response = await call(hub.app, "POST", "/api/v1/projects", { session: admin, body: { name } });
	return ((await response.json()) as { id: number }).id;
}

/** An admin, a project, and a member with read rights on it. */
async function team() {
	const hub = testApp();
	const admin = await signedIn(hub.app);
	const projectId = await newProject(hub, admin);
	const member = await memberSignedIn(hub, { scope: "projects", projects: [{ projectId, rights: READ }] });
	return { hub, admin, member, projectId, memberId: idOf(hub, "mia@example.com"), adminId: idOf(hub, ADMIN.email) };
}

describe("GET /api/v1/users", () => {
	it("lists everyone by name with their role and access", async () => {
		const { hub, admin, projectId, memberId, adminId } = await team();

		const response = await call(hub.app, "GET", "/api/v1/users", { session: admin });

		expect(await json(response)).toEqual({
			status: 200,
			body: {
				users: [
					{
						id: adminId,
						name: ADMIN.name,
						email: ADMIN.email,
						role: "admin",
						access: null,
						twoFactor: false,
						createdAt: expect.any(String),
					},
					{
						id: memberId,
						name: "Mia Member",
						email: "mia@example.com",
						role: "member",
						access: { scope: "projects", projects: [{ projectId, rights: READ }] },
						twoFactor: false,
						createdAt: expect.any(String),
					},
				],
			},
		});
	});

	it("shows a member with every project, and one left without access", async () => {
		const hub = testApp();
		const admin = await signedIn(hub.app);
		await memberSignedIn(hub, { scope: "all", rights: READ }, "all@example.com");
		await memberSignedIn(hub, null, "none@example.com");

		const { body } = await json(await call(hub.app, "GET", "/api/v1/users", { session: admin }));

		const accessOf = (email: string) => body.users.find((u: { email: string }) => u.email === email).access;
		expect(accessOf("all@example.com")).toEqual({ scope: "all", rights: READ });
		expect(accessOf("none@example.com")).toBeNull();
	});

	it("is for admins only", async () => {
		const { hub, member, adminId } = await team();

		for (const path of ["/api/v1/users", `/api/v1/users/${adminId}`]) {
			const response = await call(hub.app, "GET", path, { session: member });
			expect(await json(response)).toMatchObject({ status: 403, body: { code: "hub_forbidden" } });
		}
		expect((await call(hub.app, "GET", "/api/v1/users")).status).toBe(401);
	});
});

describe("GET /api/v1/users/{id}", () => {
	it("answers one person, or 404", async () => {
		const { hub, admin, memberId } = await team();

		const found = await json(await call(hub.app, "GET", `/api/v1/users/${memberId}`, { session: admin }));
		const missing = await json(await call(hub.app, "GET", "/api/v1/users/nobody", { session: admin }));

		expect(found).toMatchObject({ status: 200, body: { id: memberId, role: "member" } });
		expect(missing).toMatchObject({ status: 404, body: { code: "hub_not_found" } });
	});
});

describe("PATCH /api/v1/users/{id}", () => {
	it("replaces a member's access, which applies to their next request", async () => {
		const { hub, admin, member, memberId } = await team();
		const other = await newProject(hub, admin, "Other");
		const access = { scope: "projects", projects: [{ projectId: other, rights: WRITE }] };

		const response = await call(hub.app, "PATCH", `/api/v1/users/${memberId}`, {
			session: admin,
			body: { role: "member", access },
		});

		expect(await json(response)).toMatchObject({ status: 200, body: { role: "member", access } });
		const projects = await json(await call(hub.app, "GET", "/api/v1/projects", { session: member }));
		expect(projects.body.projects.map((p: { id: number }) => p.id)).toEqual([other]);
	});

	it("switches from chosen projects to every project without leaving both kinds of rows", async () => {
		const { hub, admin, memberId } = await team();

		await call(hub.app, "PATCH", `/api/v1/users/${memberId}`, {
			session: admin,
			body: { role: "member", access: { scope: "all", rights: READ } },
		});

		expect(hub.db.select().from(memberAccess).where(eq(memberAccess.userId, memberId)).all()).toEqual([
			{ userId: memberId, projectId: null, ...READ },
		]);
	});

	it("promotes a member to admin, dropping their access rows, and demotes an admin while another remains", async () => {
		const { hub, admin, memberId, adminId } = await team();

		const promoted = await call(hub.app, "PATCH", `/api/v1/users/${memberId}`, {
			session: admin,
			body: { role: "admin" },
		});
		const demoted = await call(hub.app, "PATCH", `/api/v1/users/${adminId}`, {
			session: admin,
			body: { role: "member", access: { scope: "all", rights: READ } },
		});

		expect(await json(promoted)).toMatchObject({ status: 200, body: { role: "admin", access: null } });
		expect(hub.db.select().from(memberAccess).where(eq(memberAccess.userId, memberId)).all()).toEqual([]);
		expect(await json(demoted)).toMatchObject({ status: 200, body: { role: "member" } });
	});

	it("refuses to demote the last admin, even themself", async () => {
		const { hub, admin, adminId } = await team();

		const response = await call(hub.app, "PATCH", `/api/v1/users/${adminId}`, {
			session: admin,
			body: { role: "member", access: { scope: "all", rights: READ } },
		});

		expect(await json(response)).toMatchObject({ status: 409, body: { code: "hub_last_admin" } });
		expect(hub.db.select({ role: user.role }).from(user).where(eq(user.id, adminId)).get()).toEqual({
			role: "admin",
		});
	});

	it("does not count a deleted admin as remaining", async () => {
		const { hub, admin, memberId, adminId } = await team();
		await call(hub.app, "PATCH", `/api/v1/users/${memberId}`, { session: admin, body: { role: "admin" } });
		await call(hub.app, "DELETE", `/api/v1/users/${memberId}`, { session: admin });

		const response = await call(hub.app, "PATCH", `/api/v1/users/${adminId}`, {
			session: admin,
			body: { role: "member", access: { scope: "all", rights: READ } },
		});

		expect(await json(response)).toMatchObject({ status: 409, body: { code: "hub_last_admin" } });
	});

	it("changes nothing when a project of the new access does not exist", async () => {
		const { hub, admin, memberId, projectId } = await team();

		const response = await call(hub.app, "PATCH", `/api/v1/users/${memberId}`, {
			session: admin,
			body: { role: "member", access: { scope: "projects", projects: [{ projectId: 999, rights: READ }] } },
		});

		expect(await json(response)).toMatchObject({ status: 400, body: { code: "hub_invalid_request" } });
		expect(hub.db.select().from(memberAccess).where(eq(memberAccess.userId, memberId)).all()).toEqual([
			{ userId: memberId, projectId, ...READ },
		]);
	});

	it("refuses an empty selection and a member without access", async () => {
		const { hub, admin, memberId } = await team();

		for (const body of [{ role: "member", access: { scope: "projects", projects: [] } }, { role: "member" }]) {
			const response = await call(hub.app, "PATCH", `/api/v1/users/${memberId}`, { session: admin, body });
			expect(await json(response)).toMatchObject({ status: 400, body: { code: "hub_invalid_request" } });
		}
	});

	it("answers 404 for an unknown person and 403 to a member", async () => {
		const { hub, admin, member, memberId } = await team();

		const unknown = await call(hub.app, "PATCH", "/api/v1/users/nobody", { session: admin, body: { role: "admin" } });
		const byMember = await call(hub.app, "PATCH", `/api/v1/users/${memberId}`, {
			session: member,
			body: { role: "admin" },
		});

		expect(unknown.status).toBe(404);
		expect(await json(byMember)).toMatchObject({ status: 403, body: { code: "hub_forbidden" } });
	});
});

describe("DELETE /api/v1/users/{id}", () => {
	const invite = (hub: Hub, session: TestSession, email: string) =>
		call(hub.app, "POST", "/api/v1/invitations", { session, body: { email, role: "admin" } });

	it("deletes the account with its sessions, password and access", async () => {
		const { hub, admin, member, memberId } = await team();

		const response = await call(hub.app, "DELETE", `/api/v1/users/${memberId}`, { session: admin });

		expect(response.status).toBe(204);
		expect(hub.db.select().from(user).where(eq(user.id, memberId)).all()).toEqual([]);
		expect(hub.db.select().from(session).where(eq(session.userId, memberId)).all()).toEqual([]);
		expect(hub.db.select().from(account).where(eq(account.userId, memberId)).all()).toEqual([]);
		expect(hub.db.select().from(memberAccess).where(eq(memberAccess.userId, memberId)).all()).toEqual([]);
		expect((await call(hub.app, "GET", "/api/v1/me", { session: member })).status).toBe(401);
		const signIn = await call(hub.app, "POST", "/api/v1/sign-in", {
			body: { email: "mia@example.com", password: MEMBER_PASSWORD },
		});
		expect(await json(signIn)).toMatchObject({ status: 401, body: { code: "hub_sign_in_failed" } });
		expect((await call(hub.app, "GET", `/api/v1/users/${memberId}`, { session: admin })).status).toBe(404);
		const listed = await json(await call(hub.app, "GET", "/api/v1/users", { session: admin }));
		expect(listed.body.users.map((u: { id: string }) => u.id)).not.toContain(memberId);
	});

	it("cancels the invitations they still had open and keeps the others without their author", async () => {
		const { hub, admin, memberId } = await team();
		await call(hub.app, "PATCH", `/api/v1/users/${memberId}`, { session: admin, body: { role: "admin" } });
		const second = await sessionOf(
			await call(hub.app, "POST", "/api/v1/sign-in", {
				body: { email: "mia@example.com", password: MEMBER_PASSWORD },
			}),
		);
		await invite(hub, second, "open@example.com");
		const cancelled = (await (await invite(hub, second, "cancelled@example.com")).json()).invitation.id;
		await call(hub.app, "DELETE", `/api/v1/invitations/${cancelled}`, { session: second });
		const cancelledAt = hub.db
			.select({ at: invitations.cancelledAt })
			.from(invitations)
			.where(eq(invitations.id, cancelled))
			.get();
		await invite(hub, admin, "kept@example.com");

		await call(hub.app, "DELETE", `/api/v1/users/${memberId}`, { session: admin });

		const rows = hub.db
			.select({ email: invitations.email, invitedBy: invitations.invitedBy, cancelledAt: invitations.cancelledAt })
			.from(invitations)
			.orderBy(invitations.id)
			.all();
		expect(rows).toEqual([
			{ email: "open@example.com", invitedBy: null, cancelledAt: expect.any(Date) },
			{ email: "cancelled@example.com", invitedBy: null, cancelledAt: cancelledAt?.at },
			{ email: "kept@example.com", invitedBy: idOf(hub, ADMIN.email), cancelledAt: null },
		]);
	});

	it("shows an accepted invitation's author as none once they are deleted", async () => {
		const { hub, admin, memberId } = await team();
		await call(hub.app, "PATCH", `/api/v1/users/${memberId}`, { session: admin, body: { role: "admin" } });
		const second = await sessionOf(
			await call(hub.app, "POST", "/api/v1/sign-in", {
				body: { email: "mia@example.com", password: MEMBER_PASSWORD },
			}),
		);
		const { link } = await (await invite(hub, second, "new@example.com")).json();
		const token = String(link).split("/").at(-1);
		await call(hub.app, "POST", `/api/v1/invitations/accept/${token}`, {
			body: { name: "New Admin", password: MEMBER_PASSWORD },
		});

		await call(hub.app, "DELETE", `/api/v1/users/${memberId}`, { session: admin });

		expect(hub.db.select({ invitedBy: invitations.invitedBy }).from(invitations).all()).toEqual([{ invitedBy: null }]);
		expect(idOf(hub, "new@example.com")).not.toBe("");
	});

	it("lets the e-mail be invited again", async () => {
		const { hub, admin, memberId } = await team();
		await call(hub.app, "DELETE", `/api/v1/users/${memberId}`, { session: admin });

		const response = await invite(hub, admin, "mia@example.com");

		expect(response.status).toBe(201);
	});

	it("refuses an admin deleting their own account", async () => {
		const { hub, admin, memberId, adminId } = await team();
		await call(hub.app, "PATCH", `/api/v1/users/${memberId}`, { session: admin, body: { role: "admin" } });

		const response = await call(hub.app, "DELETE", `/api/v1/users/${adminId}`, { session: admin });

		expect(await json(response)).toMatchObject({ status: 403, body: { code: "hub_forbidden" } });
		expect(idOf(hub, ADMIN.email)).toBe(adminId);
		expect((await call(hub.app, "GET", "/api/v1/me", { session: admin })).status).toBe(200);
	});

	it("lets an admin delete another admin", async () => {
		const { hub, admin, memberId } = await team();
		await call(hub.app, "PATCH", `/api/v1/users/${memberId}`, { session: admin, body: { role: "admin" } });

		const response = await call(hub.app, "DELETE", `/api/v1/users/${memberId}`, { session: admin });

		expect(response.status).toBe(204);
		expect(idOf(hub, "mia@example.com")).toBe("");
	});

	it("answers 404 for an unknown person and 403 to a member", async () => {
		const { hub, admin, member, adminId } = await team();

		expect((await call(hub.app, "DELETE", "/api/v1/users/nobody", { session: admin })).status).toBe(404);
		expect((await call(hub.app, "DELETE", `/api/v1/users/${adminId}`, { session: member })).status).toBe(403);
		expect(idOf(hub, ADMIN.email)).toBe(adminId);
	});
});
