import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
	type Actor,
	can,
	effectiveRights,
	isAdmin,
	loadActor,
	projectRefusal,
	replaceMemberAccess,
	visibleProjects,
} from "../src/server/access.js";
import type { HubDatabase } from "../src/server/db/database.js";
import { memberAccess, projects, user } from "../src/server/db/schema/index.js";
import { type AccessArea, type AccessLevel, memberAccessSchema, type Rights } from "../src/shared/access.js";
import { testDatabase } from "./helpers.js";

const NONE: Rights = { reports: "none", settings: "none", notifications: "none" };
const AREAS: AccessArea[] = ["reports", "settings", "notifications"];
const LEVELS: AccessLevel[] = ["none", "read", "write"];
const PROJECT = 7;
const OTHER_PROJECT = 8;

const admin = (): Actor => ({ id: "admin", role: "admin", access: [] });
const member = (access: Actor["access"]): Actor => ({ id: "member", role: "member", access });
const only = (area: AccessArea, level: AccessLevel): Rights => ({ ...NONE, [area]: level });

describe("can", () => {
	it("gives an admin every right on every project", () => {
		for (const area of [...AREAS, "any"] as const) {
			expect(can(admin(), PROJECT, area, "read")).toBe(true);
			expect(can(admin(), PROJECT, area, "write")).toBe(true);
		}
	});

	it("follows each area and level of a member's rights, write including read", () => {
		for (const scope of [null, PROJECT]) {
			for (const area of AREAS) {
				for (const level of LEVELS) {
					const actor = member([{ projectId: scope, rights: only(area, level) }]);
					for (const other of AREAS) {
						const held = other === area ? level : "none";
						expect(can(actor, PROJECT, other, "read")).toBe(held !== "none");
						expect(can(actor, PROJECT, other, "write")).toBe(held === "write");
					}
				}
			}
		}
	});

	it("gives a member with every project the same rights on any project, also a new one", () => {
		const actor = member([{ projectId: null, rights: only("reports", "read") }]);

		expect(can(actor, PROJECT, "reports", "read")).toBe(true);
		expect(can(actor, 12345, "reports", "read")).toBe(true);
	});

	it("gives a member with chosen projects nothing on the others", () => {
		const actor = member([{ projectId: PROJECT, rights: only("settings", "write") }]);

		expect(can(actor, OTHER_PROJECT, "settings", "read")).toBe(false);
		expect(can(actor, OTHER_PROJECT, "any", "read")).toBe(false);
	});

	it("reads each chosen project's own rights", () => {
		const actor = member([
			{ projectId: PROJECT, rights: only("reports", "write") },
			{ projectId: OTHER_PROJECT, rights: only("reports", "read") },
		]);

		expect(can(actor, PROJECT, "reports", "write")).toBe(true);
		expect(can(actor, OTHER_PROJECT, "reports", "write")).toBe(false);
		expect(can(actor, OTHER_PROJECT, "reports", "read")).toBe(true);
	});

	it("gives a member without access nothing", () => {
		expect(can(member([]), PROJECT, "any", "read")).toBe(false);
	});

	it("answers 'any' with whether one area reaches the level", () => {
		const notificationsOnly = member([{ projectId: PROJECT, rights: only("notifications", "read") }]);
		const nothing = member([{ projectId: PROJECT, rights: NONE }]);

		expect(can(notificationsOnly, PROJECT, "any", "read")).toBe(true);
		expect(can(notificationsOnly, PROJECT, "any", "write")).toBe(false);
		expect(can(nothing, PROJECT, "any", "read")).toBe(false);
	});
});

describe("effectiveRights", () => {
	it("gives an admin write in every area", () => {
		expect(effectiveRights(admin(), PROJECT)).toEqual({ reports: "write", settings: "write", notifications: "write" });
	});

	it("gives a member the levels can() grants on that project", () => {
		const rights: Rights = { reports: "write", settings: "read", notifications: "none" };
		const actor = member([{ projectId: PROJECT, rights }]);

		expect(effectiveRights(actor, PROJECT)).toEqual(rights);
		expect(effectiveRights(actor, OTHER_PROJECT)).toEqual(NONE);
	});
});

describe("projectRefusal", () => {
	it("hides a project the actor cannot see", () => {
		expect(projectRefusal(member([]), PROJECT, true)).toBe("hidden");
	});

	it("forbids a visible project's action the actor may not do", () => {
		const actor = member([{ projectId: PROJECT, rights: only("reports", "read") }]);

		expect(projectRefusal(actor, PROJECT, can(actor, PROJECT, "settings", "write"))).toBe("forbidden");
	});

	it("allows what the actor may do", () => {
		const actor = member([{ projectId: PROJECT, rights: only("settings", "write") }]);

		expect(projectRefusal(actor, PROJECT, can(actor, PROJECT, "settings", "write"))).toBeUndefined();
	});
});

describe("isAdmin", () => {
	it("is true only for an admin", () => {
		expect(isAdmin(admin())).toBe(true);
		expect(isAdmin(member([]))).toBe(false);
	});
});

function addUser(db: HubDatabase, id: string, role: "admin" | "member"): string {
	db.insert(user)
		.values({ id, name: id, email: `${id}@example.com`, role })
		.run();
	return id;
}

function addProjects(db: HubDatabase, count: number): number[] {
	return Array.from(
		{ length: count },
		(_, i) =>
			db
				.insert(projects)
				.values({ name: `P${i}`, color: "purple", publicKey: `pk_${i}` })
				.returning({ id: projects.id })
				.get().id,
	);
}

describe("loadActor", () => {
	it("reads a member's role and access rows", () => {
		const { db } = testDatabase();
		const [a] = addProjects(db, 1);
		addUser(db, "member", "member");
		db.insert(memberAccess)
			.values({ userId: "member", projectId: a as number, ...only("reports", "write") })
			.run();

		expect(loadActor(db, "member")).toEqual({
			id: "member",
			role: "member",
			access: [{ projectId: a, rights: only("reports", "write") }],
		});
	});

	it("answers undefined for an unknown user", () => {
		const { db } = testDatabase();

		expect(loadActor(db, "nobody")).toBeUndefined();
	});
});

describe("visibleProjects", () => {
	const visibleIds = (
		db: HubDatabase,
		actor: Actor,
		area: AccessArea | "any" = "any",
		level: "read" | "write" = "read",
	) =>
		db
			.select({ id: projects.id })
			.from(projects)
			.where(visibleProjects(actor, projects.id, area, level))
			.all()
			.map((row) => row.id);

	it("shows every project to an admin", () => {
		const { db } = testDatabase();
		const ids = addProjects(db, 3);

		expect(visibleIds(db, admin())).toEqual(ids);
	});

	it("shows every project to a member with every project at that level", () => {
		const { db } = testDatabase();
		const ids = addProjects(db, 2);
		const actor = member([{ projectId: null, rights: only("reports", "read") }]);

		expect(visibleIds(db, actor, "reports")).toEqual(ids);
		expect(visibleIds(db, actor, "reports", "write")).toEqual([]);
		expect(visibleIds(db, actor, "settings")).toEqual([]);
	});

	it("shows a member with chosen projects only those that reach the level", () => {
		const { db } = testDatabase();
		const [a, b, c] = addProjects(db, 3) as [number, number, number];
		const actor = member([
			{ projectId: a, rights: only("reports", "write") },
			{ projectId: b, rights: only("reports", "read") },
		]);

		expect(visibleIds(db, actor)).toEqual([a, b]);
		expect(visibleIds(db, actor, "reports", "write")).toEqual([a]);
		expect(visibleIds(db, actor, "settings")).toEqual([]);
		expect(visibleIds(db, actor)).not.toContain(c);
	});

	it("agrees with can() on every project", () => {
		const { db } = testDatabase();
		const [a, b] = addProjects(db, 2) as [number, number];
		const actors = [
			admin(),
			member([]),
			member([{ projectId: null, rights: only("notifications", "write") }]),
			member([{ projectId: b, rights: only("settings", "read") }]),
		];
		for (const actor of actors) {
			for (const area of [...AREAS, "any"] as const) {
				for (const level of ["read", "write"] as const) {
					const expected = [a, b].filter((id) => can(actor, id, area, level));
					expect(visibleIds(db, actor, area, level)).toEqual(expected);
				}
			}
		}
	});
});

describe("replaceMemberAccess", () => {
	const rowsOf = (db: HubDatabase, userId: string) =>
		db
			.select({ projectId: memberAccess.projectId, reports: memberAccess.reports })
			.from(memberAccess)
			.where(eq(memberAccess.userId, userId))
			.all();

	it("gives one row for every project, replacing chosen projects", () => {
		const { db } = testDatabase();
		const [a] = addProjects(db, 1) as [number];
		addUser(db, "member", "member");
		replaceMemberAccess(db, "member", {
			scope: "projects",
			projects: [{ projectId: a, rights: only("reports", "read") }],
		});

		replaceMemberAccess(db, "member", { scope: "all", rights: only("reports", "write") });

		expect(rowsOf(db, "member")).toEqual([{ projectId: null, reports: "write" }]);
	});

	it("gives one row per chosen project, replacing every project", () => {
		const { db } = testDatabase();
		const [a, b] = addProjects(db, 2) as [number, number];
		addUser(db, "member", "member");
		replaceMemberAccess(db, "member", { scope: "all", rights: only("reports", "write") });

		replaceMemberAccess(db, "member", {
			scope: "projects",
			projects: [
				{ projectId: a, rights: only("reports", "read") },
				{ projectId: b, rights: only("reports", "write") },
			],
		});

		expect(rowsOf(db, "member")).toEqual([
			{ projectId: a, reports: "read" },
			{ projectId: b, reports: "write" },
		]);
	});

	it("leaves other users' rows alone", () => {
		const { db } = testDatabase();
		addUser(db, "one", "member");
		addUser(db, "two", "member");
		replaceMemberAccess(db, "two", { scope: "all", rights: only("reports", "read") });

		replaceMemberAccess(db, "one", { scope: "all", rights: only("reports", "write") });

		expect(rowsOf(db, "two")).toEqual([{ projectId: null, reports: "read" }]);
	});

	it("changes nothing when a row is refused", () => {
		const { db } = testDatabase();
		addUser(db, "member", "member");
		replaceMemberAccess(db, "member", { scope: "all", rights: only("reports", "read") });

		expect(() =>
			replaceMemberAccess(db, "member", { scope: "projects", projects: [{ projectId: 999, rights: NONE }] }),
		).toThrow(/FOREIGN KEY/);
		expect(rowsOf(db, "member")).toEqual([{ projectId: null, reports: "read" }]);
	});
});

describe("memberAccessSchema", () => {
	it("refuses an empty selection of projects, which never means every project", () => {
		expect(memberAccessSchema.safeParse({ scope: "projects", projects: [] }).success).toBe(false);
	});

	it("refuses the same project twice", () => {
		const twice = { scope: "projects", projects: [1, 1].map((projectId) => ({ projectId, rights: NONE })) };

		expect(memberAccessSchema.safeParse(twice).success).toBe(false);
	});

	it("accepts every project or chosen projects", () => {
		expect(memberAccessSchema.safeParse({ scope: "all", rights: NONE }).success).toBe(true);
		expect(
			memberAccessSchema.safeParse({ scope: "projects", projects: [{ projectId: 1, rights: NONE }] }).success,
		).toBe(true);
	});

	it("refuses an unknown level", () => {
		expect(memberAccessSchema.safeParse({ scope: "all", rights: { ...NONE, reports: "admin" } }).success).toBe(false);
	});
});
