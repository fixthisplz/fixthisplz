import { DEFAULT_MASKING } from "@fixthisplz/schema";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { insertAccount } from "../src/server/auth/accounts.js";
import { priorities, projects, statuses } from "../src/server/db/schema/index.js";
import {
	addOrigin,
	createProject,
	createPublicKey,
	deleteProject,
	listOrigins,
	PUBLIC_KEY_GRACE_MS,
	projectForPublicKey,
	projectHoldingKey,
	projectMasking,
	removeOrigin,
	replacePublicKey,
	reportEndpoint,
	updateProject,
	widgetSettingsUrl,
} from "../src/server/projects.js";
import { projectPriorities, projectStatuses } from "../src/server/reports.js";
import { DEFAULT_PRIORITIES, DEFAULT_STATUSES } from "../src/server/tracker.js";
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

describe("widgetSettingsUrl", () => {
	it("is the hub's public widget settings URL for the key, beside the report URL", () => {
		expect(widgetSettingsUrl("https://bugs.example.com", "pk_abc")).toBe(
			"https://bugs.example.com/api/v1/projects/pk_abc/widget-settings",
		);
	});
});

describe("projectMasking", () => {
	it("is on with the suggested words for a new project", () => {
		const { db } = testDatabase();

		expect(projectMasking(createProject(db, { name: "Site", color: "purple" }))).toEqual(DEFAULT_MASKING);
	});

	it("reads the setting updateProject() stored", () => {
		const { db } = testDatabase();
		const project = createProject(db, { name: "Site", color: "purple" });

		const updated = updateProject(db, project.id, { masking: { enabled: false, keys: ["ticket"] } });

		expect(projectMasking(updated)).toEqual({ enabled: false, keys: ["ticket"] });
		expect(updated).toMatchObject({ name: "Site", maskingEnabled: false, maskedParams: ["ticket"] });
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

describe("projectHoldingKey", () => {
	it("finds the project of a key that no longer opens it: archived, or replaced past its grace", () => {
		const { db } = testDatabase();
		at(START);
		const project = createProject(db, { name: "Site", color: "purple" });
		const replaced = replacePublicKey(db, project.id, GRACE);
		updateProject(db, project.id, { archived: true });
		at(START.getTime() + PUBLIC_KEY_GRACE_MS);

		expect(projectHoldingKey(db, replaced.publicKey)).toMatchObject({ id: project.id });
		expect(projectHoldingKey(db, project.publicKey)).toMatchObject({ id: project.id });
	});

	it("finds nothing for an unknown key, nor for one replaced without grace", () => {
		const { db } = testDatabase();
		const project = createProject(db, { name: "Site", color: "purple" });
		replacePublicKey(db, project.id, { grace: false });

		expect(projectHoldingKey(db, "pk_unknown")).toBeUndefined();
		expect(projectHoldingKey(db, project.publicKey)).toBeUndefined();
	});
});

describe("createProject() and deleteProject()", () => {
	it("give a new project the default statuses and priorities, and take them away with it", () => {
		const { db, dataDir } = testDatabase();
		const project = createProject(db, { name: "Site", color: "purple" });
		const other = createProject(db, { name: "Other", color: "green" });

		expect(projectStatuses(db, project.id).map((entry) => entry.key)).toEqual(
			DEFAULT_STATUSES.map((entry) => entry.key),
		);
		expect(projectPriorities(db, project.id).map((entry) => entry.key)).toEqual(
			DEFAULT_PRIORITIES.map((entry) => entry.key),
		);
		const adminId = insertAccount(db, { name: "Ada", email: "ada@example.com", role: "admin", passwordHash: "x" });
		deleteProject(db, dataDir, project.id, adminId);

		expect(db.select().from(statuses).where(eq(statuses.projectId, project.id)).all()).toEqual([]);
		expect(db.select().from(priorities).where(eq(priorities.projectId, project.id)).all()).toEqual([]);
		expect(projectStatuses(db, other.id)).toHaveLength(DEFAULT_STATUSES.length);
	});
});
