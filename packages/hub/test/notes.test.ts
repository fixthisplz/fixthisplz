import { asc, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { replaceMemberAccess } from "../src/server/access.js";
import { insertAccount } from "../src/server/auth/accounts.js";
import { noteMentions, reportActivity, user } from "../src/server/db/schema/index.js";
import { addReportNote } from "../src/server/notes.js";
import { createProject } from "../src/server/projects.js";
import { findReport } from "../src/server/reports.js";
import { deleteUser } from "../src/server/team.js";
import type { Rights } from "../src/shared/access.js";
import { MAX_MENTIONS } from "../src/shared/limits.js";
import { ADMIN, call, memberSignedIn, signedIn, type TestSession, testApp } from "./helpers.js";
import { addReport } from "./report-fixtures.js";

type Hub = ReturnType<typeof testApp>;

const NONE: Rights = { reports: "none", settings: "none", notifications: "none" };
const only = (area: keyof Rights, level: Rights[keyof Rights]): Rights => ({ ...NONE, [area]: level });

/**
 * An admin, projects A and B with one report each, the signed-in members Mia (`rights` on A) and Max (writes A's
 * reports), and people never signed in: Rita writes A's reports, Ray reads them, Sam writes A's settings only, Bob
 * writes B's reports.
 */
async function hubWith(rights: Rights = only("reports", "write")) {
	const hub = testApp();
	const admin = await signedIn(hub.app);
	const a = createProject(hub.db, { name: "A", color: "purple" });
	const b = createProject(hub.db, { name: "B", color: "green" });
	const inA = await addReport(hub, a.id);
	const inB = await addReport(hub, b.id);
	const access = (projectId: number, personRights: Rights) => ({
		scope: "projects" as const,
		projects: [{ projectId, rights: personRights }],
	});
	const mia = await memberSignedIn(hub, access(a.id, rights));
	const max = await memberSignedIn(hub, access(a.id, only("reports", "write")), "max@example.com");
	const person = (name: string, projectId: number, personRights: Rights) => {
		const id = insertAccount(hub.db, { name, email: `${name}@example.com`, role: "member", passwordHash: "unused" });
		replaceMemberAccess(hub.db, id, access(projectId, personRights));
		return id;
	};
	const rita = person("Rita", a.id, only("reports", "write"));
	const ray = person("Ray", a.id, only("reports", "read"));
	const sam = person("Sam", a.id, only("settings", "write"));
	const bob = person("Bob", b.id, only("reports", "write"));
	const idOf = (email: string) => hub.db.select().from(user).where(eq(user.email, email)).get()?.id ?? "";
	return {
		hub,
		admin,
		mia,
		max,
		a,
		b,
		inA,
		inB,
		rita,
		ray,
		sam,
		bob,
		adminId: idOf(ADMIN.email),
		miaId: idOf("mia@example.com"),
		maxId: idOf("max@example.com"),
	};
}

const json = async (response: Response) => ({ status: response.status, body: await response.json() });
const send = (hub: Hub, method: string, path: string, session: TestSession, body?: unknown) =>
	call(hub.app, method, path, { session, body });
const history = (hub: Hub, reportId: number) =>
	hub.db
		.select({ kind: reportActivity.kind, userId: reportActivity.userId, body: reportActivity.body })
		.from(reportActivity)
		.where(eq(reportActivity.reportId, reportId))
		.orderBy(asc(reportActivity.id))
		.all();
const mentionsOf = (hub: Hub, noteId: number) =>
	hub.db
		.select({ userId: noteMentions.userId })
		.from(noteMentions)
		.where(eq(noteMentions.activityId, noteId))
		.all()
		.map((row) => row.userId)
		.sort();
const addNote = async (hub: Hub, reportId: number, session: TestSession, body: unknown) => {
	const answer = await json(await send(hub, "POST", `/api/v1/reports/${reportId}/notes`, session, body));
	expect(answer.status).toBe(201);
	return answer.body as { id: number };
};

describe("addReportNote()", () => {
	it("stores a note with its author and mentions, answering it with the mentioned names", async () => {
		const { hub, inA, rita, ray } = await hubWith();
		const row = findReport(hub.db, inA);
		if (!row) throw new Error("No report");

		const entry = addReportNote(hub.db, row, rita, { body: "Ray, see this.", mentions: [ray] });

		expect(entry).toEqual({
			id: expect.any(Number),
			at: expect.any(String),
			kind: "note",
			user: { id: rita, name: "Rita" },
			fromValue: null,
			toValue: null,
			body: "Ray, see this.",
			editedAt: null,
			mentions: [{ id: ray, name: "Ray" }],
		});
	});
});

describe("POST /api/v1/reports/{id}/notes with mentions", () => {
	it("stores the people who read the project's reports, answering them by name", async () => {
		const { hub, mia, inA, rita, ray } = await hubWith();

		const { status, body } = await json(
			await send(hub, "POST", `/api/v1/reports/${inA}/notes`, mia, { body: "@Ray @Rita look", mentions: [ray, rita] }),
		);

		expect(status).toBe(201);
		expect(body).toMatchObject({
			editedAt: null,
			mentions: [
				{ id: ray, name: "Ray" },
				{ id: rita, name: "Rita" },
			],
		});
		expect(mentionsOf(hub, body.id)).toEqual([ray, rita].sort());
	});

	it("refuses someone who does not read the project's reports, a deleted person, repeats and too many", async () => {
		const { hub, mia, inA, ray, sam, bob } = await hubWith();
		const tooMany = Array.from({ length: MAX_MENTIONS + 1 }, (_, index) => `user-${index}`);

		for (const mentions of [[sam], [bob], ["gone"], [ray, ray], tooMany]) {
			const answer = await json(
				await send(hub, "POST", `/api/v1/reports/${inA}/notes`, mia, { body: "Look", mentions }),
			);
			expect(answer.status).toBe(400);
			expect(answer.body.code).toBe("hub_invalid_request");
		}
		expect(history(hub, inA).map((entry) => entry.kind)).toEqual(["created"]);
	});
});

describe("GET /api/v1/reports/{id}/activity", () => {
	it("answers each note's mentions and edit date, and no mentions on other entries", async () => {
		const { hub, mia, inA, ray } = await hubWith();
		await addNote(hub, inA, mia, { body: "@Ray", mentions: [ray] });

		const { body } = await json(await send(hub, "GET", `/api/v1/reports/${inA}/activity`, mia));

		expect(body.activity.map((entry: { kind: string; mentions: unknown; editedAt: unknown }) => entry)).toMatchObject([
			{ kind: "created", mentions: [], editedAt: null },
			{ kind: "note", mentions: [{ id: ray, name: "Ray" }], editedAt: null },
		]);
	});

	it("drops the mention of a person whose account is deleted", async () => {
		const { hub, mia, inA, ray, adminId } = await hubWith();
		const note = await addNote(hub, inA, mia, { body: "@Ray", mentions: [ray] });

		deleteUser(hub.db, adminId, ray);

		expect(mentionsOf(hub, note.id)).toEqual([]);
	});
});

describe("PATCH /api/v1/reports/{id}/notes/{noteId}", () => {
	it("lets the author replace the body and the mentions, dating the edit", async () => {
		const { hub, mia, inA, ray, rita } = await hubWith();
		const note = await addNote(hub, inA, mia, { body: "@Ray", mentions: [ray] });

		const { status, body } = await json(
			await send(hub, "PATCH", `/api/v1/reports/${inA}/notes/${note.id}`, mia, {
				body: "  @Rita instead ",
				mentions: [rita],
			}),
		);

		expect(status).toBe(200);
		expect(body).toMatchObject({ id: note.id, body: "@Rita instead", mentions: [{ id: rita, name: "Rita" }] });
		expect(body.editedAt).toEqual(expect.any(String));
		expect(mentionsOf(hub, note.id)).toEqual([rita]);
	});

	it("drops every mention when the edit gives none", async () => {
		const { hub, mia, inA, ray } = await hubWith();
		const note = await addNote(hub, inA, mia, { body: "@Ray", mentions: [ray] });

		await send(hub, "PATCH", `/api/v1/reports/${inA}/notes/${note.id}`, mia, { body: "Nobody" });

		expect(mentionsOf(hub, note.id)).toEqual([]);
	});

	it("keeps a mention the note already had, though that person no longer reads the project", async () => {
		const { hub, mia, inA, a, ray } = await hubWith();
		const note = await addNote(hub, inA, mia, { body: "@Ray look", mentions: [ray] });
		replaceMemberAccess(hub.db, ray, { scope: "projects", projects: [{ projectId: a.id, rights: NONE }] });

		const { status } = await json(
			await send(hub, "PATCH", `/api/v1/reports/${inA}/notes/${note.id}`, mia, {
				body: "@Ray look here",
				mentions: [ray],
			}),
		);

		expect(status).toBe(200);
		expect(mentionsOf(hub, note.id)).toEqual([ray]);
	});

	it("refuses anyone but the author, admins included (403), and a mention who cannot read (400)", async () => {
		const { hub, admin, mia, max, inA, sam } = await hubWith();
		const note = await addNote(hub, inA, mia, { body: "Mine" });

		const byAdmin = await send(hub, "PATCH", `/api/v1/reports/${inA}/notes/${note.id}`, admin, { body: "Theirs" });
		const byMax = await send(hub, "PATCH", `/api/v1/reports/${inA}/notes/${note.id}`, max, { body: "Theirs" });
		const badMention = await send(hub, "PATCH", `/api/v1/reports/${inA}/notes/${note.id}`, mia, {
			body: "Mine",
			mentions: [sam],
		});

		expect([byAdmin.status, byMax.status, badMention.status]).toEqual([403, 403, 400]);
		expect(history(hub, inA).at(-1)?.body).toBe("Mine");
	});

	it("refuses an author who no longer writes the reports (403)", async () => {
		const { hub, mia, inA, a, miaId } = await hubWith();
		const note = await addNote(hub, inA, mia, { body: "Mine" });
		replaceMemberAccess(hub.db, miaId, {
			scope: "projects",
			projects: [{ projectId: a.id, rights: only("reports", "read") }],
		});

		const response = await send(hub, "PATCH", `/api/v1/reports/${inA}/notes/${note.id}`, mia, { body: "Edited" });

		expect(response.status).toBe(403);
	});

	it("answers 404 for a note of another report, an entry that is not a note, or a hidden report", async () => {
		const { hub, admin, mia, inA, inB } = await hubWith();
		const onA = await addNote(hub, inA, mia, { body: "Mine" });
		const createdId = hub.db.select().from(reportActivity).where(eq(reportActivity.kind, "created")).get()?.id;

		const statuses = [
			(await send(hub, "PATCH", `/api/v1/reports/${inB}/notes/${onA.id}`, admin, { body: "x" })).status,
			(await send(hub, "PATCH", `/api/v1/reports/${inA}/notes/${createdId}`, admin, { body: "x" })).status,
			(await send(hub, "PATCH", `/api/v1/reports/${inA}/notes/99999`, mia, { body: "x" })).status,
			(await send(hub, "PATCH", `/api/v1/reports/${inB}/notes/${onA.id}`, mia, { body: "x" })).status,
		];

		expect(statuses).toEqual([404, 404, 404, 404]);
	});
});

describe("DELETE /api/v1/reports/{id}/notes/{noteId}", () => {
	it("lets the author or an admin delete a note, its mentions going, a note_deleted entry by the deleter taking its place", async () => {
		const { hub, admin, mia, inA, ray, miaId, adminId } = await hubWith();
		for (const [session, deleter] of [
			[mia, miaId],
			[admin, adminId],
		] as const) {
			const note = await addNote(hub, inA, mia, { body: "@Ray", mentions: [ray] });

			const response = await send(hub, "DELETE", `/api/v1/reports/${inA}/notes/${note.id}`, session);

			expect(response.status).toBe(204);
			expect(mentionsOf(hub, note.id)).toEqual([]);
			expect(history(hub, inA).at(-1)).toEqual({ kind: "note_deleted", userId: deleter, body: null });
		}
		expect(history(hub, inA).map((entry) => entry.kind)).toEqual(["created", "note_deleted", "note_deleted"]);
	});

	it.each([
		["another member", only("reports", "write"), 403],
		["a reader", only("reports", "read"), 403],
		["someone who cannot read the reports", only("settings", "write"), 404],
	] as const)("refuses someone else's note to %s", async (_who, rights, expected) => {
		const { hub, mia, max, inA } = await hubWith(rights);
		const note = await addNote(hub, inA, max, { body: "Max's" });

		const response = await send(hub, "DELETE", `/api/v1/reports/${inA}/notes/${note.id}`, mia);

		expect(response.status).toBe(expected);
		expect(history(hub, inA).map((entry) => entry.kind)).toEqual(["created", "note"]);
	});

	it("answers 404 for an entry that is not a note of this report", async () => {
		const { hub, admin, mia, inA, inB } = await hubWith();
		const onA = await addNote(hub, inA, mia, { body: "Mine" });

		const response = await send(hub, "DELETE", `/api/v1/reports/${inB}/notes/${onA.id}`, admin);

		expect(response.status).toBe(404);
		expect(history(hub, inA).map((entry) => entry.kind)).toEqual(["created", "note"]);
	});
});

describe("GET /api/v1/projects/{id}/mentionable", () => {
	it("lists who reads the project's reports, admins first, never people of other projects", async () => {
		const { hub, mia, a, adminId, maxId, miaId, rita, ray } = await hubWith();

		const { status, body } = await json(await send(hub, "GET", `/api/v1/projects/${a.id}/mentionable`, mia));

		expect(status).toBe(200);
		expect(body.people.map((person: { id: string }) => person.id)).toEqual([adminId, maxId, miaId, ray, rita]);
		expect(body.people[0]).toEqual({ id: adminId, name: ADMIN.name });
	});

	it("answers 403 to a reader and 404 when the project is hidden", async () => {
		const { hub: readerHub, mia: reader, a } = await hubWith(only("reports", "read"));
		const { hub, mia, b } = await hubWith();

		const forReader = await send(readerHub, "GET", `/api/v1/projects/${a.id}/mentionable`, reader);
		const hidden = await send(hub, "GET", `/api/v1/projects/${b.id}/mentionable`, mia);

		expect([forReader.status, hidden.status]).toEqual([403, 404]);
	});
});
