import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { invitations, memberAccess, session, user } from "../src/server/db/schema/index.js";
import type { Rights } from "../src/shared/access.js";
import {
	ADMIN,
	call,
	cookieOf,
	HUB_URL,
	memberSignedIn,
	signedIn,
	signInAgain,
	type TestSession,
	testApp,
} from "./helpers.js";

type Hub = ReturnType<typeof testApp>;
type LinkBody = { invitation: { id: number; email: string; expiresAt: string }; link: string; emailed: boolean };

const READ: Rights = { reports: "read", settings: "none", notifications: "none" };
const DAY = 24 * 60 * 60 * 1000;
const NEWCOMER = { name: "Nora Newcomer", password: "newcomer horse battery" };

afterEach(() => {
	vi.useRealTimers();
});

async function admin() {
	const hub = testApp();
	const session = await signedIn(hub.app);
	return { hub, admin: session };
}

async function newProject(hub: Hub, admin: TestSession, name = "Site"): Promise<number> {
	const response = await call(hub.app, "POST", "/api/v1/projects", { session: admin, body: { name } });
	return ((await response.json()) as { id: number }).id;
}

async function invite(hub: Hub, session: TestSession, body: unknown): Promise<LinkBody> {
	const response = await call(hub.app, "POST", "/api/v1/invitations", { session, body });
	expect(response.status).toBe(201);
	return (await response.json()) as LinkBody;
}

const tokenOf = (link: string) => link.split("/").at(-1) ?? "";
const json = async (response: Response) => ({ status: response.status, body: await response.json() });
const accept = (hub: Hub, link: string, body: unknown = NEWCOMER, options: { origin?: string | null } = {}) =>
	call(hub.app, "POST", `/api/v1/invitations/accept/${tokenOf(link)}`, { body, ...options });
const preview = (hub: Hub, link: string) => call(hub.app, "GET", `/api/v1/invitations/accept/${tokenOf(link)}`);

describe("POST /api/v1/invitations", () => {
	it("invites a member with chosen projects and answers the link once, storing only the token's hash", async () => {
		const { hub, admin: session } = await admin();
		const projectId = await newProject(hub, session);
		const access = { scope: "projects", projects: [{ projectId, rights: READ }] };

		const { invitation, link, emailed } = await invite(hub, session, {
			email: "Nora@Example.com",
			role: "member",
			access,
		});

		expect(invitation).toEqual({
			id: expect.any(Number),
			email: "nora@example.com",
			role: "member",
			access,
			invitedBy: ADMIN.name,
			createdAt: expect.any(String),
			expiresAt: expect.any(String),
		});
		expect(link).toMatch(new RegExp(`^${HUB_URL}/invitations/[A-Za-z0-9_-]{43}$`));
		// Without SMTP the link is only shown (e-mailed with it: email-job.test.ts).
		expect(emailed).toBe(false);
		const row = hub.db.select().from(invitations).get();
		expect(row?.tokenHash).toBe(createHash("sha256").update(tokenOf(link)).digest("base64url"));
		expect(JSON.stringify(row)).not.toContain(tokenOf(link));
		expect(new Date(invitation.expiresAt).getTime() - Date.now()).toBeGreaterThan(7 * DAY - 60_000);
	});

	it("invites an admin without access, and a member with every project", async () => {
		const { hub, admin: session } = await admin();

		const asAdmin = await invite(hub, session, { email: "ann@example.com", role: "admin" });
		const asMember = await invite(hub, session, {
			email: "max@example.com",
			role: "member",
			access: { scope: "all", rights: READ },
		});

		expect(asAdmin.invitation).toMatchObject({ role: "admin", access: null });
		expect(asMember.invitation).toMatchObject({ role: "member", access: { scope: "all", rights: READ } });
	});

	it.each([
		[{ email: "nora@example.com", role: "member", access: { scope: "projects", projects: [] } }, "an empty selection"],
		[{ email: "nora@example.com", role: "member" }, "a member without access"],
		[{ email: "not an e-mail", role: "admin" }, "a wrong e-mail"],
		[{ email: "nora@example.com", role: "owner" }, "an unknown role"],
	])("refuses %j (%s)", async (body: unknown, _case: string) => {
		const { hub, admin: session } = await admin();

		const response = await call(hub.app, "POST", "/api/v1/invitations", { session, body });

		expect(await json(response)).toMatchObject({ status: 400, body: { code: "hub_invalid_request" } });
		expect(hub.db.select().from(invitations).all()).toEqual([]);
	});

	it("refuses a project that does not exist", async () => {
		const { hub, admin: session } = await admin();
		const body = {
			email: "nora@example.com",
			role: "member",
			access: { scope: "projects", projects: [{ projectId: 999, rights: READ }] },
		};

		const response = await call(hub.app, "POST", "/api/v1/invitations", { session, body });

		expect(await json(response)).toMatchObject({ status: 400, body: { code: "hub_invalid_request" } });
	});

	it("refuses the e-mail of an existing account, and of an open invitation", async () => {
		const { hub, admin: session } = await admin();
		await invite(hub, session, { email: "nora@example.com", role: "admin" });

		const taken = await call(hub.app, "POST", "/api/v1/invitations", {
			session,
			body: { email: ADMIN.email.toUpperCase(), role: "admin" },
		});
		const again = await call(hub.app, "POST", "/api/v1/invitations", {
			session,
			body: { email: "nora@example.com", role: "admin" },
		});

		expect(await json(taken)).toMatchObject({ status: 409, body: { code: "hub_email_taken" } });
		expect(await json(again)).toMatchObject({ status: 409, body: { code: "hub_invitation_exists" } });
	});

	it("is for admins only", async () => {
		const { hub } = await admin();
		const member = await memberSignedIn(hub, { scope: "all", rights: READ });

		const response = await call(hub.app, "POST", "/api/v1/invitations", {
			session: member,
			body: { email: "nora@example.com", role: "admin" },
		});

		expect(await json(response)).toMatchObject({ status: 403, body: { code: "hub_forbidden" } });
	});

	it("needs a session and the CSRF token", async () => {
		const { hub, admin: session } = await admin();
		const body = { email: "nora@example.com", role: "admin" };

		const signedOut = await call(hub.app, "POST", "/api/v1/invitations", { body });
		const noToken = await call(hub.app, "POST", "/api/v1/invitations", { session, body, csrfToken: null });

		expect(signedOut.status).toBe(401);
		expect(await json(noToken)).toMatchObject({ status: 403, body: { code: "hub_csrf_invalid" } });
	});
});

describe("GET /api/v1/invitations", () => {
	it("lists the open invitations, expired ones included, not the accepted or cancelled ones", async () => {
		const { hub, admin: session } = await admin();
		const accepted = await invite(hub, session, { email: "acc@example.com", role: "admin" });
		await accept(hub, accepted.link);
		const cancelled = await invite(hub, session, { email: "can@example.com", role: "admin" });
		await call(hub.app, "DELETE", `/api/v1/invitations/${cancelled.invitation.id}`, { session });
		const open = await invite(hub, session, { email: "open@example.com", role: "admin" });

		const response = await call(hub.app, "GET", "/api/v1/invitations", { session });

		expect(await json(response)).toEqual({ status: 200, body: { invitations: [open.invitation] } });
	});

	it("is for admins only", async () => {
		const { hub } = await admin();
		const member = await memberSignedIn(hub, { scope: "all", rights: READ });

		const response = await call(hub.app, "GET", "/api/v1/invitations", { session: member });

		expect(response.status).toBe(403);
	});
});

describe("GET /api/v1/invitations/accept/{token}", () => {
	it("shows the invited e-mail, the role and who invited, without a session", async () => {
		const { hub, admin: session } = await admin();
		const { link } = await invite(hub, session, { email: "nora@example.com", role: "admin" });

		expect(await json(await preview(hub, link))).toEqual({
			status: 200,
			body: { email: "nora@example.com", role: "admin", invitedBy: ADMIN.name },
		});
	});

	it("answers 404 for an unknown token", async () => {
		const { hub } = await admin();

		const response = await preview(hub, `${HUB_URL}/invitations/unknown`);

		expect(await json(response)).toMatchObject({ status: 404, body: { code: "hub_not_found" } });
	});

	it("tells an expired invitation apart", async () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		const { hub, admin: session } = await admin();
		const { link } = await invite(hub, session, { email: "nora@example.com", role: "admin" });

		vi.setSystemTime(Date.now() + 7 * DAY + 1000);

		expect(await json(await preview(hub, link))).toMatchObject({
			status: 410,
			body: { code: "hub_invitation_expired" },
		});
		expect(await json(await accept(hub, link))).toMatchObject({
			status: 410,
			body: { code: "hub_invitation_expired" },
		});
		expect(hub.db.select().from(user).where(eq(user.email, "nora@example.com")).get()).toBeUndefined();
	});

	it("still opens an invitation just before its expiry", async () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		const { hub, admin: session } = await admin();
		const { link } = await invite(hub, session, { email: "nora@example.com", role: "admin" });

		vi.setSystemTime(Date.now() + 7 * DAY - 60_000);

		expect((await preview(hub, link)).status).toBe(200);
	});

	it("tells a used and a cancelled invitation apart", async () => {
		const { hub, admin: session } = await admin();
		const used = await invite(hub, session, { email: "used@example.com", role: "admin" });
		await accept(hub, used.link);
		const cancelled = await invite(hub, session, { email: "can@example.com", role: "admin" });
		await call(hub.app, "DELETE", `/api/v1/invitations/${cancelled.invitation.id}`, { session });

		expect(await json(await preview(hub, used.link))).toMatchObject({
			status: 410,
			body: { code: "hub_invitation_used" },
		});
		expect(await json(await preview(hub, cancelled.link))).toMatchObject({
			status: 410,
			body: { code: "hub_invitation_cancelled" },
		});
	});
});

describe("POST /api/v1/invitations/accept/{token}", () => {
	it("creates the member with their access, signs them in and answers Me", async () => {
		const { hub, admin: session } = await admin();
		const projectId = await newProject(hub, session);
		const { link } = await invite(hub, session, {
			email: "nora@example.com",
			role: "member",
			access: { scope: "projects", projects: [{ projectId, rights: READ }] },
		});

		const response = await accept(hub, link);

		expect(response.status).toBe(201);
		const me = (await response.json()) as { user: { id: string }; csrfToken: string };
		expect(me).toEqual({
			user: {
				id: expect.any(String),
				name: NEWCOMER.name,
				email: "nora@example.com",
				role: "member",
				language: "en",
				languageChoice: null,
			},
			csrfToken: expect.any(String),
			hub: { name: "FixThisPlz", notificationRefreshSeconds: 30 },
			twoFactor: { enabled: false, required: false },
			tips: { enabled: true },
		});
		expect(hub.db.select().from(memberAccess).where(eq(memberAccess.userId, me.user.id)).all()).toEqual([
			{ userId: me.user.id, projectId, ...READ },
		]);
		const newcomer = { cookie: cookieOf(response), csrfToken: me.csrfToken };
		const projects = await json(await call(hub.app, "GET", "/api/v1/projects", { session: newcomer }));
		expect(projects.body.projects.map((p: { id: number }) => p.id)).toEqual([projectId]);
		const signIn = await call(hub.app, "POST", "/api/v1/sign-in", {
			body: { email: "nora@example.com", password: NEWCOMER.password },
		});
		expect(signIn.status).toBe(200);
	});

	it("creates an admin without access rows", async () => {
		const { hub, admin: session } = await admin();
		const { link } = await invite(hub, session, { email: "ann@example.com", role: "admin" });

		const me = await json(await accept(hub, link));

		expect(me.body.user.role).toBe("admin");
		expect(hub.db.select().from(memberAccess).all()).toEqual([]);
	});

	it("drops the chosen projects deleted since the invitation, never widening the access", async () => {
		const { hub, admin: session } = await admin();
		const kept = await newProject(hub, session, "Kept");
		const gone = await newProject(hub, session, "Gone");
		const { link } = await invite(hub, session, {
			email: "nora@example.com",
			role: "member",
			access: {
				scope: "projects",
				projects: [
					{ projectId: kept, rights: READ },
					{ projectId: gone, rights: READ },
				],
			},
		});
		await call(hub.app, "DELETE", `/api/v1/projects/${gone}`, { session });

		expect((await accept(hub, link)).status).toBe(201);
		expect(hub.db.select({ projectId: memberAccess.projectId }).from(memberAccess).all()).toEqual([
			{ projectId: kept },
		]);
	});

	it("cannot be used twice", async () => {
		const { hub, admin: session } = await admin();
		const { link } = await invite(hub, session, { email: "nora@example.com", role: "admin" });
		await accept(hub, link);

		const again = await accept(hub, link, { name: "Someone else", password: "another horse battery" });

		expect(await json(again)).toMatchObject({ status: 410, body: { code: "hub_invitation_used" } });
		expect(hub.db.select().from(user).where(eq(user.email, "nora@example.com")).all()).toHaveLength(1);
	});

	it("refuses an e-mail registered since the invitation, and leaves the invitation open", async () => {
		const { hub, admin: session } = await admin();
		const { link } = await invite(hub, session, { email: "mia@example.com", role: "admin" });
		await memberSignedIn(hub, null, "mia@example.com");

		const response = await accept(hub, link);

		expect(await json(response)).toMatchObject({ status: 409, body: { code: "hub_email_taken" } });
		expect(hub.db.select({ acceptedAt: invitations.acceptedAt }).from(invitations).get()).toEqual({
			acceptedAt: null,
		});
	});

	it.each([
		[{ name: "Nora", password: "short" }, "a short password"],
		[{ name: "  ", password: NEWCOMER.password }, "an empty name"],
	])("refuses %j (%s)", async (body) => {
		const { hub, admin: session } = await admin();
		const { link } = await invite(hub, session, { email: "nora@example.com", role: "admin" });

		expect(await json(await accept(hub, link, body))).toMatchObject({
			status: 400,
			body: { code: "hub_invalid_request" },
		});
	});

	it("needs the hub's Origin but no CSRF token, since there is no session yet", async () => {
		const { hub, admin: session } = await admin();
		const { link } = await invite(hub, session, { email: "nora@example.com", role: "admin" });

		const elsewhere = await accept(hub, link, NEWCOMER, { origin: "https://evil.example" });
		const fromHub = await accept(hub, link);

		expect(await json(elsewhere)).toMatchObject({ status: 403, body: { code: "hub_origin_refused" } });
		expect(fromHub.status).toBe(201);
	});

	it("answers 404 for an unknown token", async () => {
		const { hub } = await admin();

		const response = await accept(hub, `${HUB_URL}/invitations/unknown`);

		expect(await json(response)).toMatchObject({ status: 404, body: { code: "hub_not_found" } });
	});
});

describe("POST /api/v1/invitations/{id}/resend", () => {
	it("answers a new link valid 7 days and makes the old one invalid", async () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		const { hub, admin: session } = await admin();
		const first = await invite(hub, session, { email: "nora@example.com", role: "admin" });
		vi.setSystemTime(Date.now() + 6 * DAY);

		const response = await call(hub.app, "POST", `/api/v1/invitations/${first.invitation.id}/resend`, { session });

		expect(response.status).toBe(200);
		const second = (await response.json()) as LinkBody;
		expect(second.link).not.toBe(first.link);
		expect(second.emailed).toBe(false);
		expect(new Date(second.invitation.expiresAt).getTime()).toBeGreaterThan(Date.now() + 7 * DAY - 60_000);
		expect((await preview(hub, first.link)).status).toBe(404);
		vi.setSystemTime(Date.now() + 3 * DAY);
		expect((await accept(hub, second.link)).status).toBe(201);
	});

	it("revives an expired invitation", async () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		const { hub, admin: session } = await admin();
		const first = await invite(hub, session, { email: "nora@example.com", role: "admin" });
		vi.setSystemTime(Date.now() + 8 * DAY);
		// The admin's own session expired with the week: sign in again.
		const again = await signInAgain(hub.app);

		const response = await call(hub.app, "POST", `/api/v1/invitations/${first.invitation.id}/resend`, {
			session: again,
		});

		expect((await preview(hub, ((await response.json()) as LinkBody).link)).status).toBe(200);
	});

	it("answers 404 for an accepted, cancelled or unknown invitation", async () => {
		const { hub, admin: session } = await admin();
		const used = await invite(hub, session, { email: "used@example.com", role: "admin" });
		await accept(hub, used.link);
		const cancelled = await invite(hub, session, { email: "can@example.com", role: "admin" });
		await call(hub.app, "DELETE", `/api/v1/invitations/${cancelled.invitation.id}`, { session });

		for (const id of [used.invitation.id, cancelled.invitation.id, 999]) {
			const response = await call(hub.app, "POST", `/api/v1/invitations/${id}/resend`, { session });
			expect(await json(response)).toMatchObject({ status: 404, body: { code: "hub_not_found" } });
		}
	});

	it("is for admins only", async () => {
		const { hub, admin: session } = await admin();
		const { invitation } = await invite(hub, session, { email: "nora@example.com", role: "admin" });
		const member = await memberSignedIn(hub, { scope: "all", rights: READ });

		const response = await call(hub.app, "POST", `/api/v1/invitations/${invitation.id}/resend`, { session: member });

		expect(response.status).toBe(403);
	});
});

describe("DELETE /api/v1/invitations/{id}", () => {
	it("cancels an open invitation, so its e-mail can be invited again", async () => {
		const { hub, admin: session } = await admin();
		const { invitation, link } = await invite(hub, session, { email: "nora@example.com", role: "admin" });

		const response = await call(hub.app, "DELETE", `/api/v1/invitations/${invitation.id}`, { session });

		expect(response.status).toBe(204);
		expect((await accept(hub, link)).status).toBe(410);
		await invite(hub, session, { email: "nora@example.com", role: "admin" });
	});

	it("answers 404 for an accepted or unknown invitation, and 403 to a member", async () => {
		const { hub, admin: session } = await admin();
		const used = await invite(hub, session, { email: "used@example.com", role: "admin" });
		await accept(hub, used.link);
		const member = await memberSignedIn(hub, { scope: "all", rights: READ });

		const accepted = await call(hub.app, "DELETE", `/api/v1/invitations/${used.invitation.id}`, { session });
		const unknown = await call(hub.app, "DELETE", "/api/v1/invitations/999", { session });
		const byMember = await call(hub.app, "DELETE", "/api/v1/invitations/999", { session: member });

		expect(accepted.status).toBe(404);
		expect(unknown.status).toBe(404);
		expect(byMember.status).toBe(403);
	});
});

describe("accepting signs in a fresh session", () => {
	it("gives the newcomer exactly one session", async () => {
		const { hub, admin: adminSession } = await admin();
		const { link } = await invite(hub, adminSession, { email: "nora@example.com", role: "admin" });

		const me = await json(await accept(hub, link));

		expect(hub.db.select().from(session).where(eq(session.userId, me.body.user.id)).all()).toHaveLength(1);
	});
});
