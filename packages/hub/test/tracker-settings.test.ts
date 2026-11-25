import { asc, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { reportActivity, reports, user } from "../src/server/db/schema/index.js";
import { createProject } from "../src/server/projects.js";
import { MAX_PRIORITIES, MAX_STATUSES } from "../src/shared/limits.js";
import { call, memberSignedIn, signedIn, type TestSession, testApp } from "./helpers.js";
import { addReport } from "./report-fixtures.js";

type Hub = ReturnType<typeof testApp>;

/** An admin, a project with two reports, and a member who writes its reports and settings. */
async function hubWithReports() {
	const hub = testApp();
	const admin = await signedIn(hub.app);
	const project = createProject(hub.db, { name: "A", color: "purple" });
	const first = await addReport(hub, project.id);
	const second = await addReport(hub, project.id);
	const write = { reports: "write", settings: "write", notifications: "write" } as const;
	const member = await memberSignedIn(hub, { scope: "all", rights: write });
	return { hub, admin, member, project, first, second };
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
const keysOf = async (hub: Hub, list: "statuses" | "priorities", session: TestSession) => {
	const { body } = await json(await call(hub.app, "GET", `/api/v1/${list}`, { session }));
	return (body[list] as { key: string }[]).map((entry) => entry.key);
};
const adminId = (hub: Hub) => hub.db.select({ id: user.id }).from(user).where(eq(user.role, "admin")).get();

const WRITES = [
	["POST", "/api/v1/statuses", { label: "Blocked", color: "red" }],
	["PATCH", "/api/v1/statuses/confirmed", { label: "Accepted" }],
	["PUT", "/api/v1/statuses/order", { keys: ["new"] }],
	["DELETE", "/api/v1/statuses/confirmed", { moveTo: "seen" }],
	["POST", "/api/v1/priorities", { label: "Urgent", color: "red" }],
	["PATCH", "/api/v1/priorities/high", { label: "Major" }],
	["PUT", "/api/v1/priorities/order", { keys: ["low"] }],
	["DELETE", "/api/v1/priorities/high", { moveTo: "low" }],
] as const;

describe("signed out", () => {
	it("answers 401 on every tracker settings change", async () => {
		const hub = testApp();
		await signedIn(hub.app);

		for (const [method, path, body] of WRITES) {
			const { status, body: answer } = await json(await call(hub.app, method, path, { body }));
			expect([method, path, status, answer.code]).toEqual([method, path, 401, "hub_unauthenticated"]);
		}
	});
});

describe("a member", () => {
	it("reads the statuses and priorities but changes none, even with every right on every project", async () => {
		const { hub, admin, member } = await hubWithReports();
		const before = [await keysOf(hub, "statuses", admin), await keysOf(hub, "priorities", admin)];

		for (const [method, path, body] of WRITES) {
			const { status, body: answer } = await json(await send(hub, method, path, member, body));
			expect([method, path, status, answer.code]).toEqual([method, path, 403, "hub_forbidden"]);
		}
		expect([await keysOf(hub, "statuses", member), await keysOf(hub, "priorities", member)]).toEqual(before);
	});

	it("gets 403, not 404, for a status that does not exist", async () => {
		const { hub, member } = await hubWithReports();

		const response = await send(hub, "PATCH", "/api/v1/statuses/nope", member, { label: "X" });

		expect(response.status).toBe(403);
	});
});

describe("POST /api/v1/statuses", () => {
	it("adds a status at the end, with a key made from its trimmed label", async () => {
		const hub = testApp();
		const admin = await signedIn(hub.app);

		const { status, body } = await json(
			await send(hub, "POST", "/api/v1/statuses", admin, { label: "  Prêt à tester ", color: "orange" }),
		);

		expect(status).toBe(201);
		expect(body).toEqual({
			key: "pret_a_tester",
			label: "Prêt à tester",
			color: "orange",
			position: 7,
			isDone: false,
			isLocked: false,
		});
		expect((await keysOf(hub, "statuses", admin)).at(-1)).toBe("pret_a_tester");
	});

	it("keeps keys unique and takes the done flag", async () => {
		const hub = testApp();
		const admin = await signedIn(hub.app);

		const { body } = await json(
			await send(hub, "POST", "/api/v1/statuses", admin, { label: "Fixed", color: "green", isDone: true }),
		);

		expect(body).toMatchObject({ key: "fixed_2", label: "Fixed", isDone: true });
	});

	it("refuses a colour outside the palette and an empty or too long label", async () => {
		const hub = testApp();
		const admin = await signedIn(hub.app);

		for (const body of [
			{ label: "Blocked", color: "#ff0000" },
			{ label: "   ", color: "red" },
			{ label: "x".repeat(41), color: "red" },
			{ label: "Blocked", color: "red", isLocked: true },
		]) {
			const answer = await json(await send(hub, "POST", "/api/v1/statuses", admin, body));
			expect([body, answer.status, answer.body.code]).toEqual([body, 400, "hub_invalid_request"]);
		}
	});

	it(`refuses a status beyond ${MAX_STATUSES}`, async () => {
		const hub = testApp();
		const admin = await signedIn(hub.app);
		for (let index = 7; index < MAX_STATUSES; index++) {
			const response = await send(hub, "POST", "/api/v1/statuses", admin, { label: `Step ${index}`, color: "grey" });
			expect(response.status).toBe(201);
		}

		const { status, body } = await json(
			await send(hub, "POST", "/api/v1/statuses", admin, { label: "One too many", color: "grey" }),
		);

		expect([status, body.code]).toEqual([409, "hub_tracker_limit"]);
		expect(await keysOf(hub, "statuses", admin)).toHaveLength(MAX_STATUSES);
	});
});

describe("PATCH /api/v1/statuses/{key}", () => {
	it("renames and recolours a status, and gives it back the dashboard's name with a null label", async () => {
		const hub = testApp();
		const admin = await signedIn(hub.app);

		const renamed = await json(
			await send(hub, "PATCH", "/api/v1/statuses/confirmed", admin, { label: " Accepted ", color: "green" }),
		);
		const reset = await json(await send(hub, "PATCH", "/api/v1/statuses/confirmed", admin, { label: null }));

		expect(renamed).toEqual({
			status: 200,
			body: { key: "confirmed", label: "Accepted", color: "green", position: 2, isDone: false, isLocked: false },
		});
		expect(reset.body).toMatchObject({ key: "confirmed", label: null, color: "green" });
	});

	it("renames and recolours a locked status, but never makes it done", async () => {
		const hub = testApp();
		const admin = await signedIn(hub.app);

		const renamed = await json(
			await send(hub, "PATCH", "/api/v1/statuses/new", admin, { label: "To triage", color: "orange" }),
		);
		const done = await json(await send(hub, "PATCH", "/api/v1/statuses/seen", admin, { isDone: true }));

		expect(renamed.body).toMatchObject({ key: "new", label: "To triage", color: "orange", isLocked: true });
		expect([done.status, done.body.code]).toEqual([409, "hub_status_locked"]);
	});

	it("dates its reports done when it becomes done, and clears the date when it stops being done", async () => {
		const { hub, admin, first, second } = await hubWithReports();
		await send(hub, "PATCH", `/api/v1/reports/${first}`, admin, { status: "confirmed" });

		await send(hub, "PATCH", "/api/v1/statuses/confirmed", admin, { isDone: true });
		const doneAt = reportOf(hub, first)?.doneAt;
		await send(hub, "PATCH", "/api/v1/statuses/confirmed", admin, { isDone: false });

		expect(doneAt).toBeInstanceOf(Date);
		expect(reportOf(hub, first)?.doneAt).toBeNull();
		expect(reportOf(hub, second)?.doneAt).toBeNull();
		expect(activityOf(hub, first).map((entry) => entry.kind)).toEqual(["created", "status"]);
	});

	it("answers 404 for a status that does not exist and 400 for an empty change", async () => {
		const hub = testApp();
		const admin = await signedIn(hub.app);

		const unknown = await json(await send(hub, "PATCH", "/api/v1/statuses/nope", admin, { label: "X" }));
		const empty = await json(await send(hub, "PATCH", "/api/v1/statuses/confirmed", admin, {}));

		expect([unknown.status, unknown.body.code]).toEqual([404, "hub_not_found"]);
		expect([empty.status, empty.body.code]).toEqual([400, "hub_invalid_request"]);
	});
});

describe("PUT /api/v1/statuses/order", () => {
	const ORDER = ["new", "seen", "in_progress", "confirmed", "fixed", "duplicate", "wont_fix"];

	it("puts the statuses in the order given", async () => {
		const hub = testApp();
		const admin = await signedIn(hub.app);

		const { status, body } = await json(await send(hub, "PUT", "/api/v1/statuses/order", admin, { keys: ORDER }));

		expect(status).toBe(200);
		expect(body.statuses.map((entry: { key: string }) => entry.key)).toEqual(ORDER);
		expect(body.statuses.map((entry: { position: number }) => entry.position)).toEqual([0, 1, 2, 3, 4, 5, 6]);
		expect(await keysOf(hub, "statuses", admin)).toEqual(ORDER);
	});

	it("refuses a list that is not every status once", async () => {
		const hub = testApp();
		const admin = await signedIn(hub.app);

		for (const keys of [ORDER.slice(1), [...ORDER, "nope"], [...ORDER.slice(1), "seen"], [...ORDER, "new"]]) {
			const answer = await json(await send(hub, "PUT", "/api/v1/statuses/order", admin, { keys }));
			expect([keys, answer.status, answer.body.code]).toEqual([keys, 400, "hub_invalid_request"]);
		}
		expect(await keysOf(hub, "statuses", admin)).toEqual([
			"new",
			"seen",
			"confirmed",
			"in_progress",
			"fixed",
			"wont_fix",
			"duplicate",
		]);
	});
});

describe("DELETE /api/v1/statuses/{key}", () => {
	it("moves its reports to another status, with one history entry each, then deletes it", async () => {
		const { hub, admin, first, second } = await hubWithReports();
		await send(hub, "PATCH", `/api/v1/reports/${first}`, admin, { status: "confirmed" });
		await send(hub, "PATCH", `/api/v1/reports/${second}`, admin, { status: "confirmed" });
		const changedAt = reportOf(hub, first)?.statusChangedAt?.getTime() ?? 0;

		const response = await send(hub, "DELETE", "/api/v1/statuses/confirmed", admin, { moveTo: "fixed" });

		expect(response.status).toBe(204);
		expect(await keysOf(hub, "statuses", admin)).not.toContain("confirmed");
		for (const id of [first, second]) {
			const row = reportOf(hub, id);
			expect(row?.status).toBe("fixed");
			expect(row?.doneAt).toBeInstanceOf(Date);
			expect(row?.statusChangedAt?.getTime()).toBeGreaterThanOrEqual(changedAt);
			expect(activityOf(hub, id).at(-1)).toEqual({
				kind: "status",
				userId: adminId(hub)?.id,
				fromValue: "confirmed",
				toValue: "fixed",
			});
		}
	});

	it("refuses to delete a locked status", async () => {
		const hub = testApp();
		const admin = await signedIn(hub.app);

		for (const key of ["new", "seen"]) {
			const { status, body } = await json(
				await send(hub, "DELETE", `/api/v1/statuses/${key}`, admin, { moveTo: "confirmed" }),
			);
			expect([key, status, body.code]).toEqual([key, 409, "hub_status_locked"]);
		}
		expect(await keysOf(hub, "statuses", admin)).toContain("new");
	});

	it("refuses a destination that does not exist or is the status itself, and moves nothing", async () => {
		const { hub, admin, first } = await hubWithReports();
		await send(hub, "PATCH", `/api/v1/reports/${first}`, admin, { status: "confirmed" });

		for (const moveTo of ["nope", "confirmed"]) {
			const answer = await json(await send(hub, "DELETE", "/api/v1/statuses/confirmed", admin, { moveTo }));
			expect([moveTo, answer.status, answer.body.code]).toEqual([moveTo, 400, "hub_invalid_request"]);
		}
		const missing = await json(await send(hub, "DELETE", "/api/v1/statuses/confirmed", admin, {}));

		expect(missing.status).toBe(400);
		expect(reportOf(hub, first)?.status).toBe("confirmed");
	});

	it("answers 404 for a status that does not exist", async () => {
		const hub = testApp();
		const admin = await signedIn(hub.app);

		const { status, body } = await json(await send(hub, "DELETE", "/api/v1/statuses/nope", admin, { moveTo: "new" }));

		expect([status, body.code]).toEqual([404, "hub_not_found"]);
	});
});

describe("POST /api/v1/priorities", () => {
	it("adds a priority at the end, and makes it the only default when asked", async () => {
		const hub = testApp();
		const admin = await signedIn(hub.app);

		const plain = await json(await send(hub, "POST", "/api/v1/priorities", admin, { label: "Urgent", color: "red" }));
		const preferred = await json(
			await send(hub, "POST", "/api/v1/priorities", admin, { label: "Normal", color: "grey", isDefault: true }),
		);
		const { body } = await json(await call(hub.app, "GET", "/api/v1/priorities", { session: admin }));

		expect(plain).toEqual({
			status: 201,
			body: { key: "urgent", label: "Urgent", color: "red", position: 4, isDefault: false },
		});
		expect(preferred.body).toMatchObject({ key: "normal_2", position: 5, isDefault: true });
		expect(body.priorities.filter((entry: { isDefault: boolean }) => entry.isDefault)).toEqual([preferred.body]);
	});

	it(`refuses a priority beyond ${MAX_PRIORITIES}`, async () => {
		const hub = testApp();
		const admin = await signedIn(hub.app);
		for (let index = 4; index < MAX_PRIORITIES; index++) {
			const response = await send(hub, "POST", "/api/v1/priorities", admin, { label: `P${index}`, color: "grey" });
			expect(response.status).toBe(201);
		}

		const { status, body } = await json(
			await send(hub, "POST", "/api/v1/priorities", admin, { label: "One too many", color: "grey" }),
		);

		expect([status, body.code]).toEqual([409, "hub_tracker_limit"]);
	});
});

describe("PATCH /api/v1/priorities/{key}", () => {
	it("renames, recolours and makes a priority the default, which new reports then take", async () => {
		const { hub, admin, project } = await hubWithReports();

		const { status, body } = await json(
			await send(hub, "PATCH", "/api/v1/priorities/high", admin, { label: "Major", color: "red", isDefault: true }),
		);
		const later = await addReport(hub, project.id);
		const { body: list } = await json(await call(hub.app, "GET", "/api/v1/priorities", { session: admin }));

		expect([status, body]).toEqual([200, { key: "high", label: "Major", color: "red", position: 2, isDefault: true }]);
		expect(list.priorities.filter((entry: { isDefault: boolean }) => entry.isDefault)).toHaveLength(1);
		expect(reportOf(hub, later)?.priority).toBe("high");
	});

	it("refuses to unset the default, so there is always one", async () => {
		const hub = testApp();
		const admin = await signedIn(hub.app);

		const { status, body } = await json(
			await send(hub, "PATCH", "/api/v1/priorities/normal", admin, { isDefault: false }),
		);

		expect([status, body.code]).toEqual([400, "hub_invalid_request"]);
	});

	it("answers 404 for a priority that does not exist", async () => {
		const hub = testApp();
		const admin = await signedIn(hub.app);

		const response = await send(hub, "PATCH", "/api/v1/priorities/nope", admin, { label: "X" });

		expect(response.status).toBe(404);
	});
});

describe("PUT /api/v1/priorities/order", () => {
	it("puts the priorities in the order given, and refuses a list that is not every priority once", async () => {
		const hub = testApp();
		const admin = await signedIn(hub.app);
		const order = ["critical", "high", "normal", "low"];

		const refused = await send(hub, "PUT", "/api/v1/priorities/order", admin, { keys: ["low", "normal", "high"] });
		const { status } = await json(await send(hub, "PUT", "/api/v1/priorities/order", admin, { keys: order }));

		expect(refused.status).toBe(400);
		expect(status).toBe(200);
		expect(await keysOf(hub, "priorities", admin)).toEqual(order);
	});
});

describe("DELETE /api/v1/priorities/{key}", () => {
	it("moves its reports to another priority, with one history entry each", async () => {
		const { hub, admin, first, second } = await hubWithReports();
		await send(hub, "POST", "/api/v1/reports/bulk", admin, { ids: [first, second], action: "priority", value: "high" });

		const response = await send(hub, "DELETE", "/api/v1/priorities/high", admin, { moveTo: "critical" });

		expect(response.status).toBe(204);
		expect(await keysOf(hub, "priorities", admin)).toEqual(["low", "normal", "critical"]);
		for (const id of [first, second]) {
			expect(reportOf(hub, id)?.priority).toBe("critical");
			expect(activityOf(hub, id).at(-1)).toEqual({
				kind: "priority",
				userId: adminId(hub)?.id,
				fromValue: "high",
				toValue: "critical",
			});
		}
	});

	it("needs a new default to delete the default, and takes one only then", async () => {
		const { hub, admin, project, first } = await hubWithReports();

		const without = await json(await send(hub, "DELETE", "/api/v1/priorities/normal", admin, { moveTo: "low" }));
		const itself = await json(
			await send(hub, "DELETE", "/api/v1/priorities/normal", admin, { moveTo: "low", newDefault: "normal" }),
		);
		const notDefault = await json(
			await send(hub, "DELETE", "/api/v1/priorities/high", admin, { moveTo: "low", newDefault: "low" }),
		);
		const deleted = await send(hub, "DELETE", "/api/v1/priorities/normal", admin, {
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
		expect(await keysOf(hub, "priorities", admin)).toEqual(["low", "high", "critical"]);
	});

	it("refuses a destination that does not exist or is the priority itself", async () => {
		const hub = testApp();
		const admin = await signedIn(hub.app);

		for (const moveTo of ["nope", "high"]) {
			const answer = await json(await send(hub, "DELETE", "/api/v1/priorities/high", admin, { moveTo }));
			expect([moveTo, answer.status, answer.body.code]).toEqual([moveTo, 400, "hub_invalid_request"]);
		}
		const unknown = await send(hub, "DELETE", "/api/v1/priorities/nope", admin, { moveTo: "low" });

		expect(unknown.status).toBe(404);
		expect(await keysOf(hub, "priorities", admin)).toContain("high");
	});
});
