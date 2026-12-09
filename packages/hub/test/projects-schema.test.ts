import { DEFAULT_MASKED_PARAMS } from "@fixthisplz/schema";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import type { HubDatabase } from "../src/server/db/database.js";
import { invitations, memberAccess, projectOrigins, projects, user } from "../src/server/db/schema/index.js";
import { testDatabase } from "./helpers.js";

const READ_ONLY = { reports: "read", settings: "none", notifications: "none" } as const;
const IN_A_WEEK = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

function addUser(db: HubDatabase, id: string, role: "admin" | "member" = "member"): string {
	db.insert(user)
		.values({ id, name: id, email: `${id}@example.com`, role })
		.run();
	return id;
}

function addProject(db: HubDatabase, name = "Site", publicKey = `pk_${name}`): number {
	return db.insert(projects).values({ name, color: "purple", publicKey }).returning({ id: projects.id }).get().id;
}

describe("projects", () => {
	it("stores a project with its creation date and no archive date", () => {
		const { db } = testDatabase();

		const id = addProject(db);

		expect(db.select().from(projects).where(eq(projects.id, id)).get()).toEqual({
			id,
			name: "Site",
			color: "purple",
			publicKey: "pk_Site",
			previousPublicKey: null,
			previousKeyExpiresAt: null,
			createdAt: expect.any(Date),
			archivedAt: null,
			maskingEnabled: true,
			maskedParams: [...DEFAULT_MASKED_PARAMS],
			widgetDisplay: null,
		});
	});

	it("stores a project's masking setting, its words as JSON", () => {
		const { db } = testDatabase();
		const id = addProject(db);

		db.update(projects)
			.set({ maskingEnabled: false, maskedParams: ["ticket"] })
			.where(eq(projects.id, id))
			.run();

		expect(db.select().from(projects).get()).toMatchObject({ maskingEnabled: false, maskedParams: ["ticket"] });
	});

	it("refuses two projects with the same public key", () => {
		const { db } = testDatabase();
		addProject(db, "A", "pk_same");

		expect(() => addProject(db, "B", "pk_same")).toThrow(/UNIQUE/);
	});

	it("keeps a previous key only with its expiry", () => {
		const { db } = testDatabase();
		const id = addProject(db);

		expect(() => db.update(projects).set({ previousPublicKey: "pk_old" }).where(eq(projects.id, id)).run()).toThrow(
			/CHECK/,
		);
		db.update(projects)
			.set({ previousPublicKey: "pk_old", previousKeyExpiresAt: IN_A_WEEK })
			.where(eq(projects.id, id))
			.run();
		expect(db.select().from(projects).get()).toMatchObject({ previousPublicKey: "pk_old" });
	});

	it("never reuses the id of a deleted project", () => {
		const { db } = testDatabase();
		const first = addProject(db, "A");
		db.delete(projects).where(eq(projects.id, first)).run();

		expect(addProject(db, "B")).toBeGreaterThan(first);
	});

	it("refuses the same origin twice for one project, but not for two", () => {
		const { db } = testDatabase();
		const a = addProject(db, "A");
		const b = addProject(db, "B");
		db.insert(projectOrigins).values({ projectId: a, origin: "https://example.com" }).run();
		db.insert(projectOrigins).values({ projectId: b, origin: "https://example.com" }).run();

		expect(() => db.insert(projectOrigins).values({ projectId: a, origin: "https://example.com" }).run()).toThrow(
			/UNIQUE|PRIMARY/,
		);
	});

	it("deletes a project's origins and access rows with it", () => {
		const { db } = testDatabase();
		const id = addProject(db);
		const member = addUser(db, "member");
		db.insert(projectOrigins).values({ projectId: id, origin: "https://example.com" }).run();
		db.insert(memberAccess)
			.values({ userId: member, projectId: id, ...READ_ONLY })
			.run();

		db.delete(projects).where(eq(projects.id, id)).run();

		expect(db.select().from(projectOrigins).all()).toEqual([]);
		expect(db.select().from(memberAccess).all()).toEqual([]);
	});
});

describe("member_access", () => {
	it("allows one row for every project", () => {
		const { db } = testDatabase();
		const member = addUser(db, "member");
		db.insert(memberAccess)
			.values({ userId: member, projectId: null, ...READ_ONLY })
			.run();

		expect(() =>
			db
				.insert(memberAccess)
				.values({ userId: member, projectId: null, ...READ_ONLY })
				.run(),
		).toThrow(/UNIQUE/);
	});

	it("allows one row per chosen project", () => {
		const { db } = testDatabase();
		const member = addUser(db, "member");
		const a = addProject(db, "A");
		const b = addProject(db, "B");
		db.insert(memberAccess)
			.values([
				{ userId: member, projectId: a, ...READ_ONLY },
				{ userId: member, projectId: b, ...READ_ONLY },
			])
			.run();

		expect(() =>
			db
				.insert(memberAccess)
				.values({ userId: member, projectId: a, ...READ_ONLY })
				.run(),
		).toThrow(/UNIQUE/);
	});

	it("refuses a level other than none, read and write", () => {
		const { db } = testDatabase();
		const member = addUser(db, "member");

		expect(() =>
			db.$client
				.prepare(
					"INSERT INTO member_access (user_id, project_id, reports, settings, notifications) VALUES (?, NULL, 'admin', 'none', 'none')",
				)
				.run(member),
		).toThrow(/CHECK/);
	});

	it("goes with the user", () => {
		const { db } = testDatabase();
		const member = addUser(db, "member");
		db.insert(memberAccess)
			.values({ userId: member, projectId: null, ...READ_ONLY })
			.run();

		db.delete(user).where(eq(user.id, member)).run();

		expect(db.select().from(memberAccess).all()).toEqual([]);
	});
});

describe("invitations", () => {
	const invite = (db: HubDatabase, values: Partial<typeof invitations.$inferInsert> = {}) =>
		db
			.insert(invitations)
			.values({
				email: "new@example.com",
				role: "member",
				access: { scope: "all", rights: READ_ONLY },
				tokenHash: `hash-${Math.random()}`,
				invitedBy: addUser(db, `admin-${Math.random()}`, "admin"),
				expiresAt: IN_A_WEEK,
				...values,
			})
			.returning()
			.get();

	it("stores a member's access as JSON with a pending state", () => {
		const { db } = testDatabase();

		expect(invite(db)).toMatchObject({
			access: { scope: "all", rights: READ_ONLY },
			createdAt: expect.any(Date),
			acceptedAt: null,
			cancelledAt: null,
		});
	});

	it("needs access for a member and none for an admin", () => {
		const { db } = testDatabase();

		expect(() => invite(db, { access: null })).toThrow(/CHECK/);
		expect(() => invite(db, { role: "admin" })).toThrow(/CHECK/);
		expect(invite(db, { email: "boss@example.com", role: "admin", access: null })).toMatchObject({ role: "admin" });
	});

	it("keeps one open invitation per e-mail", () => {
		const { db } = testDatabase();
		const first = invite(db);

		expect(() => invite(db)).toThrow(/UNIQUE/);
		db.update(invitations).set({ cancelledAt: new Date() }).where(eq(invitations.id, first.id)).run();
		expect(invite(db)).toMatchObject({ email: "new@example.com" });
	});

	it("refuses two invitations with the same token hash", () => {
		const { db } = testDatabase();
		invite(db, { tokenHash: "same" });

		expect(() => invite(db, { email: "other@example.com", tokenHash: "same" })).toThrow(/UNIQUE/);
	});

	it("keeps the invitation when its author is deleted", () => {
		const { db } = testDatabase();
		const row = invite(db);

		db.delete(user)
			.where(eq(user.id, row.invitedBy as string))
			.run();

		expect(db.select().from(invitations).get()).toMatchObject({ id: row.id, invitedBy: null });
	});
});
