import { and, asc, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { reportActivity, reports, statuses, user } from "../src/server/db/schema/index.js";
import { createProject } from "../src/server/projects.js";
import { MAX_PRIORITIES, MAX_STATUSES } from "../src/shared/limits.js";
import { call, memberSignedIn, signedIn, type TestSession, testApp } from "./helpers.js";
import { addReport } from "./report-fixtures.js";

type Hub = ReturnType<typeof testApp>;

const WRITE = { reports: "write", settings: "write", notifications: "write" } as const;

/** An admin and two projects, A and B; A has two reports. */
async function hubWithReports() {
	const hub = testApp();
	const admin = await signedIn(hub.app);
	const project = createProject(hub.db, { name: "A", color: "purple" });
	const other = createProject(hub.db, { name: "B", color: "green" });
	const first = await addReport(hub, project.id);
	const second = await addReport(hub, project.id);
	return { hub, admin, project, other, first, second, base: `/api/v1/projects/${project.id}` };
}

const json = async (response: Response) => ({ status: response.status, body: await response.json() });
const send = (hub: Hub, method: string, path: string, session: TestSession, body?: unknown) =>
	call(hub.app, method, path, { session, body });
const reportOf = (hub: Hub, id: number) => hub.db.select().from(reports).where(eq(reports.id, id)).get();
const activityOf = (hub: Hub, id: number) =>
	hub.db
		.select({
			kind: reportActivity.kind,
			userId: reportActivity.userId,
			fromValue: reportActivity.fromValue,
			toValue: reportActivity.toValue,
		})
		.from(reportActivity)
		.where(eq(reportActivity.reportId, id))
		.orderBy(asc(reportActivity.id))
		.all();
// A project's keys, in order, as `GET /statuses` or `GET /priorities` answers them.
const keysOf = async (hub: Hub, list: "statuses" | "priorities", session: TestSession, projectId: number) => {
	const { body } = await json(await call(hub.app, "GET", `/api/v1/${list}`, { session }));
	return (body[list] as { key: string; projectId: number }[])
		.filter((entry) => entry.projectId === projectId)
		.map((entry) => entry.key);
};
const resolvedOf = (hub: Hub, projectId: number) =>
	hub.db
		.select({ key: statuses.key, isDone: statuses.isDone })
		.from(statuses)
		.where(and(eq(statuses.projectId, projectId), eq(statuses.isResolved, true)))
		.all();
const adminId = (hub: Hub) => hub.db.select({ id: user.id }).from(user).where(eq(user.role, "admin")).get();

const writes = (base: string) =>
	[
		["POST", `${base}/statuses`, { label: "Blocked", color: "red" }],
		["PATCH", `${base}/statuses/confirmed`, { label: "Accepted" }],
		["PUT", `${base}/statuses/order`, { keys: ["new"] }],
		["DELETE", `${base}/statuses/confirmed`, { moveTo: "seen" }],
		["POST", `${base}/priorities`, { label: "Urgent", color: "red" }],
		["PATCH", `${base}/priorities/high`, { label: "Major" }],
		["PUT", `${base}/priorities/order`, { keys: ["low"] }],
		["DELETE", `${base}/priorities/high`, { moveTo: "low" }],
	] as const;

describe("signed out", () => {
	it("answers 401 on every tracker settings change", async () => {
		const { hub, base } = await hubWithReports();

		for (const [method, path, body] of writes(base)) {
			const { status, body: answer } = await json(await call(hub.app, method, path, { body }));
			expect([method, path, status, answer.code]).toEqual([method, path, 401, "hub_unauthenticated"]);
		}
	});
});

describe("a member", () => {
	it("reads the lists of the projects they see but changes none, even with every right (403)", async () => {
		const { hub, admin, project, base } = await hubWithReports();
		const member = await memberSignedIn(hub, { scope: "all", rights: WRITE });
		const before = await keysOf(hub, "statuses", admin, project.id);

		for (const [method, path, body] of writes(base)) {
			const { status, body: answer } = await json(await send(hub, method, path, member, body));
			expect([method, path, status, answer.code]).toEqual([method, path, 403, "hub_forbidden"]);
		}
		expect(await keysOf(hub, "statuses", member, project.id)).toEqual(before);
	});

	it("gets 403, not 404, for a status that does not exist in a project they see", async () => {
		const { hub, base } = await hubWithReports();
		const member = await memberSignedIn(hub, { scope: "all", rights: WRITE });

		const response = await send(hub, "PATCH", `${base}/statuses/nope`, member, { label: "X" });

		expect(response.status).toBe(403);
	});

	it("gets 404 for a project they do not see", async () => {
		const { hub, other, base } = await hubWithReports();
		const member = await memberSignedIn(hub, {
			scope: "projects",
			projects: [{ projectId: other.id, rights: WRITE }],
		});

		for (const [method, path, body] of writes(base)) {
			const { status, body: answer } = await json(await send(hub, method, path, member, body));
			expect([method, path, status, answer.code]).toEqual([method, path, 404, "hub_not_found"]);
		}
	});
});

describe("an admin", () => {
	it("gets 404 for a project that does not exist", async () => {
		const { hub, admin } = await hubWithReports();

		for (const [method, path, body] of writes("/api/v1/projects/999")) {
			const { status, body: answer } = await json(await send(hub, method, path, admin, body));
			expect([method, path, status, answer.code]).toEqual([method, path, 404, "hub_not_found"]);
		}
	});

	it("no longer has the hub-wide routes", async () => {
		const { hub, admin } = await hubWithReports();

		for (const [method, path, body] of writes("/api/v1")) {
			const response = await send(hub, method, path, admin, body);
			expect([method, path, response.status]).toEqual([method, path, 404]);
		}
	});
});

describe("POST /api/v1/projects/{id}/statuses", () => {
	it("adds a status at the end of the project's list only, with a key made from its trimmed label", async () => {
		const { hub, admin, project, other, base } = await hubWithReports();

		const { status, body } = await json(
			await send(hub, "POST", `${base}/statuses`, admin, { label: "  Prêt à tester ", color: "orange" }),
		);

		expect(status).toBe(201);
		expect(body).toEqual({
			projectId: project.id,
			key: "pret_a_tester",
			label: "Prêt à tester",
			color: "orange",
			position: 7,
			isDone: false,
			isLocked: false,
			isResolved: false,
		});
		expect((await keysOf(hub, "statuses", admin, project.id)).at(-1)).toBe("pret_a_tester");
		expect(await keysOf(hub, "statuses", admin, other.id)).not.toContain("pret_a_tester");
	});

	it("keeps keys unique in the project only, and takes the done flag", async () => {
		const { hub, admin, base, other } = await hubWithReports();

		const { body } = await json(
			await send(hub, "POST", `${base}/statuses`, admin, { label: "Fixed", color: "green", isDone: true }),
		);
		const inA = await json(await send(hub, "POST", `${base}/statuses`, admin, { label: "Blocked", color: "red" }));
		const inB = await json(
			await send(hub, "POST", `/api/v1/projects/${other.id}/statuses`, admin, { label: "Blocked", color: "red" }),
		);

		expect(body).toMatchObject({ key: "fixed_2", label: "Fixed", isDone: true, isResolved: false });
		expect([inA.body.key, inB.body.key]).toEqual(["blocked", "blocked"]);
	});

	it("makes a new resolved status done, and moves the flag to it", async () => {
		const { hub, admin, project, other, base } = await hubWithReports();

		const { body } = await json(
			await send(hub, "POST", `${base}/statuses`, admin, { label: "Shipped", color: "green", isResolved: true }),
		);

		expect(body).toMatchObject({ key: "shipped", isDone: true, isResolved: true });
		expect(resolvedOf(hub, project.id)).toEqual([{ key: "shipped", isDone: true }]);
		expect(resolvedOf(hub, other.id)).toEqual([{ key: "fixed", isDone: true }]);
	});

	it("refuses a colour outside the palette and an empty or too long label", async () => {
		const { hub, admin, base } = await hubWithReports();

		for (const body of [
			{ label: "Blocked", color: "#ff0000" },
			{ label: "   ", color: "red" },
			{ label: "x".repeat(41), color: "red" },
			{ label: "Blocked", color: "red", isLocked: true },
		]) {
			const answer = await json(await send(hub, "POST", `${base}/statuses`, admin, body));
			expect([body, answer.status, answer.body.code]).toEqual([body, 400, "hub_invalid_request"]);
		}
	});

	it(`refuses a status beyond ${MAX_STATUSES} in a project, not in another one`, async () => {
		const { hub, admin, other, base } = await hubWithReports();
		for (let index = 7; index < MAX_STATUSES; index++) {
			const response = await send(hub, "POST", `${base}/statuses`, admin, { label: `Step ${index}`, color: "grey" });
			expect(response.status).toBe(201);
		}

		const { status, body } = await json(
			await send(hub, "POST", `${base}/statuses`, admin, { label: "One too many", color: "grey" }),
		);
		const elsewhere = await send(hub, "POST", `/api/v1/projects/${other.id}/statuses`, admin, {
			label: "One too many",
			color: "grey",
		});

		expect([status, body.code]).toEqual([409, "hub_tracker_limit"]);
		expect(elsewhere.status).toBe(201);
	});
});

describe("PATCH /api/v1/projects/{id}/statuses/{key}", () => {
	it("renames and recolours a status, and gives it back the dashboard's name with a null label", async () => {
		const { hub, admin, project, other, base } = await hubWithReports();

		const renamed = await json(
			await send(hub, "PATCH", `${base}/statuses/confirmed`, admin, { label: " Accepted ", color: "green" }),
		);
		const reset = await json(await send(hub, "PATCH", `${base}/statuses/confirmed`, admin, { label: null }));
		const { body } = await json(await call(hub.app, "GET", "/api/v1/statuses", { session: admin }));

		expect(renamed).toEqual({
			status: 200,
			body: {
				projectId: project.id,
				key: "confirmed",
				label: "Accepted",
				color: "green",
				position: 2,
				isDone: false,
				isLocked: false,
				isResolved: false,
			},
		});
		expect(reset.body).toMatchObject({ key: "confirmed", label: null, color: "green" });
		expect(body.statuses).toContainEqual(
			expect.objectContaining({ projectId: other.id, key: "confirmed", color: "orange" }),
		);
	});

	it("renames and recolours a locked status, but never makes it done nor resolved", async () => {
		const { hub, admin, base } = await hubWithReports();

		const renamed = await json(
			await send(hub, "PATCH", `${base}/statuses/new`, admin, { label: "To triage", color: "orange" }),
		);
		const done = await json(await send(hub, "PATCH", `${base}/statuses/seen`, admin, { isDone: true }));
		const resolved = await json(await send(hub, "PATCH", `${base}/statuses/seen`, admin, { isResolved: true }));

		expect(renamed.body).toMatchObject({ key: "new", label: "To triage", color: "orange", isLocked: true });
		expect([done.status, done.body.code]).toEqual([409, "hub_status_locked"]);
		expect([resolved.status, resolved.body.code]).toEqual([409, "hub_status_locked"]);
	});

	it("dates its reports done when it becomes done, and clears the date when it stops being done", async () => {
		const { hub, admin, base, first, second } = await hubWithReports();
		await send(hub, "PATCH", `/api/v1/reports/${first}`, admin, { status: "confirmed" });

		await send(hub, "PATCH", `${base}/statuses/confirmed`, admin, { isDone: true });
		const doneAt = reportOf(hub, first)?.doneAt;
		await send(hub, "PATCH", `${base}/statuses/confirmed`, admin, { isDone: false });

		expect(doneAt).toBeInstanceOf(Date);
		expect(reportOf(hub, first)?.doneAt).toBeNull();
		expect(reportOf(hub, second)?.doneAt).toBeNull();
		expect(activityOf(hub, first).map((entry) => entry.kind)).toEqual(["created", "status"]);
	});

	it("only changes the status of its own project", async () => {
		const { hub, admin, other, base } = await hubWithReports();
		const inB = await addReport(hub, other.id);
		await send(hub, "PATCH", `/api/v1/reports/${inB}`, admin, { status: "confirmed" });

		await send(hub, "PATCH", `${base}/statuses/confirmed`, admin, { isDone: true });

		expect(reportOf(hub, inB)?.doneAt).toBeNull();
	});

	it("moves the resolved flag, making the status done and dating its reports", async () => {
		const { hub, admin, project, other, base, first } = await hubWithReports();
		await send(hub, "PATCH", `/api/v1/reports/${first}`, admin, { status: "in_progress" });

		const { status, body } = await json(
			await send(hub, "PATCH", `${base}/statuses/in_progress`, admin, { isResolved: true }),
		);

		expect(status).toBe(200);
		expect(body).toMatchObject({ key: "in_progress", isDone: true, isResolved: true });
		expect(resolvedOf(hub, project.id)).toEqual([{ key: "in_progress", isDone: true }]);
		expect(resolvedOf(hub, other.id)).toEqual([{ key: "fixed", isDone: true }]);
		expect(reportOf(hub, first)?.doneAt).toBeInstanceOf(Date);
	});

	it("keeps the resolved status done, and refuses to unset the flag", async () => {
		const { hub, admin, base } = await hubWithReports();

		const notDone = await json(await send(hub, "PATCH", `${base}/statuses/fixed`, admin, { isDone: false }));
		const both = await json(
			await send(hub, "PATCH", `${base}/statuses/confirmed`, admin, { isResolved: true, isDone: false }),
		);
		const unset = await json(await send(hub, "PATCH", `${base}/statuses/fixed`, admin, { isResolved: false }));

		expect([notDone.status, notDone.body.code]).toEqual([409, "hub_status_resolved"]);
		expect([both.status, both.body.code]).toEqual([409, "hub_status_resolved"]);
		expect([unset.status, unset.body.code]).toEqual([400, "hub_invalid_request"]);
	});

	it("answers 404 for a status that does not exist and 400 for an empty change", async () => {
		const { hub, admin, base } = await hubWithReports();

		const unknown = await json(await send(hub, "PATCH", `${base}/statuses/nope`, admin, { label: "X" }));
		const empty = await json(await send(hub, "PATCH", `${base}/statuses/confirmed`, admin, {}));

		expect([unknown.status, unknown.body.code]).toEqual([404, "hub_not_found"]);
		expect([empty.status, empty.body.code]).toEqual([400, "hub_invalid_request"]);
	});
});

describe("PUT /api/v1/projects/{id}/statuses/order", () => {
	const ORDER = ["new", "seen", "in_progress", "confirmed", "fixed", "duplicate", "wont_fix"];
	const DEFAULT = ["new", "seen", "confirmed", "in_progress", "fixed", "wont_fix", "duplicate"];

	it("puts the project's statuses in the order given", async () => {
		const { hub, admin, project, other, base } = await hubWithReports();

		const { status, body } = await json(await send(hub, "PUT", `${base}/statuses/order`, admin, { keys: ORDER }));

		expect(status).toBe(200);
		expect(body.statuses.map((entry: { key: string }) => entry.key)).toEqual(ORDER);
		expect(body.statuses.map((entry: { position: number }) => entry.position)).toEqual([0, 1, 2, 3, 4, 5, 6]);
		expect(await keysOf(hub, "statuses", admin, project.id)).toEqual(ORDER);
		expect(await keysOf(hub, "statuses", admin, other.id)).toEqual(DEFAULT);
	});

	it("refuses a list that is not every status once", async () => {
		const { hub, admin, project, base } = await hubWithReports();

		for (const keys of [ORDER.slice(1), [...ORDER, "nope"], [...ORDER.slice(1), "seen"], [...ORDER, "new"]]) {
			const answer = await json(await send(hub, "PUT", `${base}/statuses/order`, admin, { keys }));
			expect([keys, answer.status, answer.body.code]).toEqual([keys, 400, "hub_invalid_request"]);
		}
		expect(await keysOf(hub, "statuses", admin, project.id)).toEqual(DEFAULT);
	});
});

describe("DELETE /api/v1/projects/{id}/statuses/{key}", () => {
	it("moves its reports to another status, with one history entry each, then deletes it", async () => {
		const { hub, admin, project, other, base, first, second } = await hubWithReports();
		await send(hub, "PATCH", `/api/v1/reports/${first}`, admin, { status: "confirmed" });
		await send(hub, "PATCH", `/api/v1/reports/${second}`, admin, { status: "confirmed" });
		const changedAt = reportOf(hub, first)?.statusChangedAt?.getTime() ?? 0;

		const response = await send(hub, "DELETE", `${base}/statuses/confirmed`, admin, { moveTo: "wont_fix" });

		expect(response.status).toBe(204);
		expect(await keysOf(hub, "statuses", admin, project.id)).not.toContain("confirmed");
		expect(await keysOf(hub, "statuses", admin, other.id)).toContain("confirmed");
		for (const id of [first, second]) {
			const row = reportOf(hub, id);
			expect(row?.status).toBe("wont_fix");
			expect(row?.doneAt).toBeInstanceOf(Date);
			expect(row?.statusChangedAt?.getTime()).toBeGreaterThanOrEqual(changedAt);
			expect(activityOf(hub, id).at(-1)).toEqual({
				kind: "status",
				userId: adminId(hub)?.id,
				fromValue: "confirmed",
				toValue: "wont_fix",
			});
		}
	});

	it("refuses to delete a locked status", async () => {
		const { hub, admin, project, base } = await hubWithReports();

		for (const key of ["new", "seen"]) {
			const { status, body } = await json(
				await send(hub, "DELETE", `${base}/statuses/${key}`, admin, { moveTo: "confirmed" }),
			);
			expect([key, status, body.code]).toEqual([key, 409, "hub_status_locked"]);
		}
		expect(await keysOf(hub, "statuses", admin, project.id)).toContain("new");
	});

	it("refuses a destination that does not exist in the project or is the status itself, and moves nothing", async () => {
		const { hub, admin, other, base, first } = await hubWithReports();
		await send(hub, "PATCH", `/api/v1/reports/${first}`, admin, { status: "confirmed" });
		await send(hub, "POST", `/api/v1/projects/${other.id}/statuses`, admin, { label: "Elsewhere", color: "red" });

		for (const moveTo of ["nope", "confirmed", "elsewhere"]) {
			const answer = await json(await send(hub, "DELETE", `${base}/statuses/confirmed`, admin, { moveTo }));
			expect([moveTo, answer.status, answer.body.code]).toEqual([moveTo, 400, "hub_invalid_request"]);
		}
		const missing = await json(await send(hub, "DELETE", `${base}/statuses/confirmed`, admin, {}));

		expect(missing.status).toBe(400);
		expect(reportOf(hub, first)?.status).toBe("confirmed");
	});

	it("needs a new resolved status to delete the resolved one, and takes one only then", async () => {
		const { hub, admin, project, base, first, second } = await hubWithReports();
		await send(hub, "PATCH", `/api/v1/reports/${first}`, admin, { status: "fixed" });
		await send(hub, "PATCH", `/api/v1/reports/${second}`, admin, { status: "in_progress" });

		const refused = await Promise.all(
			[
				{ moveTo: "wont_fix" },
				{ moveTo: "wont_fix", newResolved: "fixed" },
				{ moveTo: "wont_fix", newResolved: "seen" },
				{ moveTo: "wont_fix", newResolved: "nope" },
			].map(async (body) => json(await send(hub, "DELETE", `${base}/statuses/fixed`, admin, body))),
		);
		const notResolved = await json(
			await send(hub, "DELETE", `${base}/statuses/duplicate`, admin, { moveTo: "wont_fix", newResolved: "wont_fix" }),
		);
		const deleted = await send(hub, "DELETE", `${base}/statuses/fixed`, admin, {
			moveTo: "confirmed",
			newResolved: "in_progress",
		});

		for (const answer of [...refused, notResolved]) {
			expect([answer.status, answer.body.code]).toEqual([400, "hub_invalid_request"]);
		}
		expect(deleted.status).toBe(204);
		expect(resolvedOf(hub, project.id)).toEqual([{ key: "in_progress", isDone: true }]);
		expect(reportOf(hub, first)).toMatchObject({ status: "confirmed", doneAt: null });
		expect(reportOf(hub, second)?.doneAt).toBeInstanceOf(Date);
	});

	it("dates the moved reports done when they move to the new resolved status", async () => {
		const { hub, admin, base, first } = await hubWithReports();
		await send(hub, "PATCH", `/api/v1/reports/${first}`, admin, { status: "fixed" });
		await send(hub, "PATCH", `${base}/statuses/fixed`, admin, { label: "Done" });

		await send(hub, "DELETE", `${base}/statuses/fixed`, admin, { moveTo: "confirmed", newResolved: "confirmed" });

		expect(reportOf(hub, first)).toMatchObject({ status: "confirmed", doneAt: expect.any(Date) });
	});

	it("answers 404 for a status that does not exist", async () => {
		const { hub, admin, base } = await hubWithReports();

		const { status, body } = await json(await send(hub, "DELETE", `${base}/statuses/nope`, admin, { moveTo: "new" }));

		expect([status, body.code]).toEqual([404, "hub_not_found"]);
	});
});

describe("POST /api/v1/projects/{id}/priorities", () => {
	it("adds a priority at the end, and makes it the project's only default when asked", async () => {
		const { hub, admin, project, other, base } = await hubWithReports();

		const plain = await json(await send(hub, "POST", `${base}/priorities`, admin, { label: "Urgent", color: "red" }));
		const preferred = await json(
			await send(hub, "POST", `${base}/priorities`, admin, { label: "Normal", color: "grey", isDefault: true }),
		);
		const { body } = await json(await call(hub.app, "GET", "/api/v1/priorities", { session: admin }));
		const defaults = (projectId: number) =>
			body.priorities.filter(
				(entry: { isDefault: boolean; projectId: number }) => entry.isDefault && entry.projectId === projectId,
			);

		expect(plain).toEqual({
			status: 201,
			body: { projectId: project.id, key: "urgent", label: "Urgent", color: "red", position: 4, isDefault: false },
		});
		expect(preferred.body).toMatchObject({ key: "normal_2", position: 5, isDefault: true });
		expect(defaults(project.id)).toEqual([preferred.body]);
		expect(defaults(other.id)).toEqual([expect.objectContaining({ key: "normal" })]);
	});

	it(`refuses a priority beyond ${MAX_PRIORITIES} in a project`, async () => {
		const { hub, admin, base } = await hubWithReports();
		for (let index = 4; index < MAX_PRIORITIES; index++) {
			const response = await send(hub, "POST", `${base}/priorities`, admin, { label: `P${index}`, color: "grey" });
			expect(response.status).toBe(201);
		}

		const { status, body } = await json(
			await send(hub, "POST", `${base}/priorities`, admin, { label: "One too many", color: "grey" }),
		);

		expect([status, body.code]).toEqual([409, "hub_tracker_limit"]);
	});
});

describe("PATCH /api/v1/projects/{id}/priorities/{key}", () => {
	it("renames, recolours and makes a priority the default, which the project's new reports then take", async () => {
		const { hub, admin, project, other, base } = await hubWithReports();

		const { status, body } = await json(
			await send(hub, "PATCH", `${base}/priorities/high`, admin, { label: "Major", color: "red", isDefault: true }),
		);
		const later = await addReport(hub, project.id);
		const elsewhere = await addReport(hub, other.id);

		expect([status, body]).toEqual([
			200,
			{ projectId: project.id, key: "high", label: "Major", color: "red", position: 2, isDefault: true },
		]);
		expect(reportOf(hub, later)?.priority).toBe("high");
		expect(reportOf(hub, elsewhere)?.priority).toBe("normal");
	});

	it("refuses to unset the default, so there is always one", async () => {
		const { hub, admin, base } = await hubWithReports();

		const { status, body } = await json(
			await send(hub, "PATCH", `${base}/priorities/normal`, admin, { isDefault: false }),
		);

		expect([status, body.code]).toEqual([400, "hub_invalid_request"]);
	});

	it("answers 404 for a priority that does not exist", async () => {
		const { hub, admin, base } = await hubWithReports();

		const response = await send(hub, "PATCH", `${base}/priorities/nope`, admin, { label: "X" });

		expect(response.status).toBe(404);
	});
});

describe("PUT /api/v1/projects/{id}/priorities/order", () => {
	it("puts the priorities in the order given, and refuses a list that is not every priority once", async () => {
		const { hub, admin, project, other, base } = await hubWithReports();
		const order = ["critical", "high", "normal", "low"];

		const refused = await send(hub, "PUT", `${base}/priorities/order`, admin, { keys: ["low", "normal", "high"] });
		const { status } = await json(await send(hub, "PUT", `${base}/priorities/order`, admin, { keys: order }));

		expect(refused.status).toBe(400);
		expect(status).toBe(200);
		expect(await keysOf(hub, "priorities", admin, project.id)).toEqual(order);
		expect(await keysOf(hub, "priorities", admin, other.id)).toEqual(["low", "normal", "high", "critical"]);
	});
});

describe("DELETE /api/v1/projects/{id}/priorities/{key}", () => {
	it("moves its reports to another priority, with one history entry each", async () => {
		const { hub, admin, project, other, base, first, second } = await hubWithReports();
		const inB = await addReport(hub, other.id);
		await send(hub, "POST", "/api/v1/reports/bulk", admin, {
			ids: [first, second, inB],
			action: "priority",
			value: "high",
		});

		const response = await send(hub, "DELETE", `${base}/priorities/high`, admin, { moveTo: "critical" });

		expect(response.status).toBe(204);
		expect(await keysOf(hub, "priorities", admin, project.id)).toEqual(["low", "normal", "critical"]);
		for (const id of [first, second]) {
			expect(reportOf(hub, id)?.priority).toBe("critical");
			expect(activityOf(hub, id).at(-1)).toEqual({
				kind: "priority",
				userId: adminId(hub)?.id,
				fromValue: "high",
				toValue: "critical",
			});
		}
		expect(reportOf(hub, inB)?.priority).toBe("high");
	});

	it("needs a new default to delete the default, and takes one only then", async () => {
		const { hub, admin, project, base, first } = await hubWithReports();

		const without = await json(await send(hub, "DELETE", `${base}/priorities/normal`, admin, { moveTo: "low" }));
		const itself = await json(
			await send(hub, "DELETE", `${base}/priorities/normal`, admin, { moveTo: "low", newDefault: "normal" }),
		);
		const notDefault = await json(
			await send(hub, "DELETE", `${base}/priorities/high`, admin, { moveTo: "low", newDefault: "low" }),
		);
		const deleted = await send(hub, "DELETE", `${base}/priorities/normal`, admin, {
			moveTo: "low",
			newDefault: "high",
		});
		const later = await addReport(hub, project.id);

		for (const answer of [without, itself, notDefault]) {
			expect([answer.status, answer.body.code]).toEqual([400, "hub_invalid_request"]);
		}
		expect(deleted.status).toBe(204);
		expect(reportOf(hub, first)?.priority).toBe("low");
		expect(reportOf(hub, later)?.priority).toBe("high");
		expect(await keysOf(hub, "priorities", admin, project.id)).toEqual(["low", "high", "critical"]);
	});

	it("refuses a destination that does not exist or is the priority itself", async () => {
		const { hub, admin, project, base } = await hubWithReports();

		for (const moveTo of ["nope", "high"]) {
			const answer = await json(await send(hub, "DELETE", `${base}/priorities/high`, admin, { moveTo }));
			expect([moveTo, answer.status, answer.body.code]).toEqual([moveTo, 400, "hub_invalid_request"]);
		}
		const unknown = await send(hub, "DELETE", `${base}/priorities/nope`, admin, { moveTo: "low" });

		expect(unknown.status).toBe(404);
		expect(await keysOf(hub, "priorities", admin, project.id)).toContain("high");
	});
});
