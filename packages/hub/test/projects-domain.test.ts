import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { projects } from "../src/server/db/schema/index.js";
import {
	addOrigin,
	createProject,
	createPublicKey,
	listOrigins,
	PUBLIC_KEY_GRACE_MS,
	projectForPublicKey,
	removeOrigin,
	replacePublicKey,
	reportEndpoint,
	updateProject,
} from "../src/server/projects.js";
import { testDatabase } from "./helpers.js";

const GRACE = { grace: true };
const START = new Date("2026-11-24T10:00:00Z");

afterEach(() => {
	vi.useRealTimers();
});

const at = (time: Date | number) => {
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.setSystemTime(time);
};

describe("createPublicKey", () => {
	it("draws a new pk_ key each time", () => {
		const keys = new Set(Array.from({ length: 50 }, createPublicKey));

		expect(keys.size).toBe(50);
		for (const key of keys) expect(key).toMatch(/^pk_[A-Za-z0-9_-]{24}$/);
	});
});

describe("reportEndpoint", () => {
	it("is the hub's public report URL for the key", () => {
		expect(reportEndpoint("https://bugs.example.com", "pk_abc")).toBe(
			"https://bugs.example.com/api/v1/projects/pk_abc/reports",
		);
	});
});

describe("projectForPublicKey", () => {
	it("finds a project by its current key", () => {
		const { db } = testDatabase();
		const project = createProject(db, { name: "Site", color: "purple" });

		expect(projectForPublicKey(db, project.publicKey)).toMatchObject({ id: project.id });
	});

	it("finds nothing for an unknown key", () => {
		const { db } = testDatabase();
		createProject(db, { name: "Site", color: "purple" });

		expect(projectForPublicKey(db, "pk_unknown")).toBeUndefined();
	});

	it("keeps the replaced key working for 24 hours, not longer", () => {
		const { db } = testDatabase();
		at(START);
		const project = createProject(db, { name: "Site", color: "purple" });
		const replaced = replacePublicKey(db, project.id, GRACE);

		expect(replaced.publicKey).not.toBe(project.publicKey);
		expect(replaced.previousKeyExpiresAt).toEqual(new Date(START.getTime() + PUBLIC_KEY_GRACE_MS));
		at(START.getTime() + PUBLIC_KEY_GRACE_MS - 1);
		expect(projectForPublicKey(db, project.publicKey)).toMatchObject({ id: project.id });
		expect(projectForPublicKey(db, replaced.publicKey)).toMatchObject({ id: project.id });
		at(START.getTime() + PUBLIC_KEY_GRACE_MS);
		expect(projectForPublicKey(db, project.publicKey)).toBeUndefined();
		expect(projectForPublicKey(db, replaced.publicKey)).toMatchObject({ id: project.id });
	});

	it("ends the grace of an older key at once when the key is replaced again", () => {
		const { db } = testDatabase();
		const first = createProject(db, { name: "Site", color: "purple" });
		const second = replacePublicKey(db, first.id, GRACE);
		replacePublicKey(db, first.id, GRACE);

		expect(projectForPublicKey(db, first.publicKey)).toBeUndefined();
		expect(projectForPublicKey(db, second.publicKey)).toMatchObject({ id: first.id });
	});

	it("stops the replaced key and one still in its grace at once without grace", () => {
		const { db } = testDatabase();
		const first = createProject(db, { name: "Site", color: "purple" });
		const second = replacePublicKey(db, first.id, GRACE);
		const third = replacePublicKey(db, first.id, { grace: false });

		expect(third).toMatchObject({ previousPublicKey: null, previousKeyExpiresAt: null });
		expect(projectForPublicKey(db, first.publicKey)).toBeUndefined();
		expect(projectForPublicKey(db, second.publicKey)).toBeUndefined();
		expect(projectForPublicKey(db, third.publicKey)).toMatchObject({ id: first.id });
	});

	it("finds nothing for an archived project, by either key", () => {
		const { db } = testDatabase();
		const project = createProject(db, { name: "Site", color: "purple" });
		const replaced = replacePublicKey(db, project.id, GRACE);
		updateProject(db, project.id, { archived: true });

		expect(projectForPublicKey(db, project.publicKey)).toBeUndefined();
		expect(projectForPublicKey(db, replaced.publicKey)).toBeUndefined();
	});
});

describe("updateProject", () => {
	it("archives once and keeps the first archive date", () => {
		const { db } = testDatabase();
		at(START);
		const project = createProject(db, { name: "Site", color: "purple" });
		updateProject(db, project.id, { archived: true });
		at(START.getTime() + 1000);

		expect(updateProject(db, project.id, { archived: true }).archivedAt).toEqual(START);
		expect(updateProject(db, project.id, { archived: false }).archivedAt).toBeNull();
	});

	it("changes only the fields given", () => {
		const { db } = testDatabase();
		const project = createProject(db, { name: "Site", color: "purple" });

		expect(updateProject(db, project.id, { color: "green" })).toMatchObject({ name: "Site", color: "green" });
		expect(db.select().from(projects).where(eq(projects.id, project.id)).get()).toMatchObject({ color: "green" });
	});
});

describe("origins", () => {
	it("adds each origin once and lists them sorted", () => {
		const { db } = testDatabase();
		const { id } = createProject(db, { name: "Site", color: "purple" });

		expect(addOrigin(db, id, "https://www.example.com")).toBe(true);
		expect(addOrigin(db, id, "https://example.com")).toBe(true);
		expect(addOrigin(db, id, "https://example.com")).toBe(false);
		expect(listOrigins(db, id)).toEqual(["https://example.com", "https://www.example.com"]);
	});

	it("removes an origin, and tells when there was none", () => {
		const { db } = testDatabase();
		const { id } = createProject(db, { name: "Site", color: "purple" });
		addOrigin(db, id, "https://example.com");

		expect(removeOrigin(db, id, "https://example.com")).toBe(true);
		expect(removeOrigin(db, id, "https://example.com")).toBe(false);
		expect(listOrigins(db, id)).toEqual([]);
	});
});
