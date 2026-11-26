import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { jobs } from "../src/server/db/schema/index.js";
import { enqueue } from "../src/server/jobs/queue.js";
import { call, memberSignedIn, signedIn, testApp } from "./helpers.js";

const json = async (response: Response) => ({ status: response.status, body: await response.json() });

async function hubWithJob() {
	const hub = testApp();
	const admin = await signedIn(hub.app);
	hub.db.transaction((tx) =>
		enqueue(tx, { kind: "email.send", payload: { template: "passwordChanged", userId: "u" }, runAt: hub.clock.now() }),
	);
	const id = hub.db.select().from(jobs).get()?.id ?? 0;
	return { hub, admin, id };
}

describe("jobs routes", () => {
	it("lists the queue with its counters and recurring jobs", async () => {
		const { hub, admin, id } = await hubWithJob();

		const answer = await json(await call(hub.app, "GET", "/api/v1/jobs?state=pending&kind=email", { session: admin }));

		expect(answer).toEqual({
			status: 200,
			body: {
				counts: { pending: 1, running: 0, retrying: 0, dead: 0 },
				jobs: [expect.objectContaining({ id, kind: "email", state: "pending" })],
				next: null,
				recurring: [],
			},
		});
	});

	it.each(["state=done", "kind=sms", "cursor=abc"])("refuses the filter %s", async (query) => {
		const { hub, admin } = await hubWithJob();
		const answer = await json(await call(hub.app, "GET", `/api/v1/jobs?${query}`, { session: admin }));
		expect(answer).toEqual({ status: 400, body: { code: "hub_invalid_request", message: expect.any(String) } });
	});

	it("cancels a pending job, then retries it; a second cancel is a state conflict", async () => {
		const { hub, admin, id } = await hubWithJob();

		const cancelled = await json(await call(hub.app, "POST", `/api/v1/jobs/${id}/cancel`, { session: admin }));
		expect(cancelled).toEqual({
			status: 200,
			body: { job: expect.objectContaining({ id, state: "dead", lastError: "Cancelled" }) },
		});
		expect(await json(await call(hub.app, "POST", `/api/v1/jobs/${id}/cancel`, { session: admin }))).toEqual({
			status: 409,
			body: { code: "hub_job_state", message: expect.any(String) },
		});
		const retried = await json(await call(hub.app, "POST", `/api/v1/jobs/${id}/retry`, { session: admin }));
		expect(retried.body.job).toMatchObject({ id, state: "pending" });
	});

	it("answers 404 for an unknown or done job", async () => {
		const { hub, admin, id } = await hubWithJob();
		hub.db.update(jobs).set({ doneAt: new Date() }).where(eq(jobs.id, id)).run();
		for (const path of [`/api/v1/jobs/${id}/retry`, "/api/v1/jobs/9999/cancel"]) {
			expect((await json(await call(hub.app, "POST", path, { session: admin }))).body.code).toBe("hub_not_found");
		}
	});

	it.each([
		["GET", "/api/v1/jobs"],
		["POST", "/api/v1/jobs/{id}/retry"],
		["POST", "/api/v1/jobs/{id}/cancel"],
	])("%s %s is for admins only", async (method, template) => {
		const { hub, id } = await hubWithJob();
		const path = template.replace("{id}", String(id));
		const member = await memberSignedIn(hub, {
			scope: "all",
			rights: { reports: "write", settings: "write", notifications: "write" },
		});
		expect((await json(await call(hub.app, method, path, { session: member }))).body.code).toBe("hub_forbidden");
		expect((await call(hub.app, method, path)).status).toBe(401);
	});

	it.each(["retry", "cancel"])("refuses a %s without the hub's Origin or CSRF token", async (action) => {
		const { hub, admin, id } = await hubWithJob();
		const path = `/api/v1/jobs/${id}/${action}`;
		const evil = await json(await call(hub.app, "POST", path, { session: admin, origin: "https://evil.example" }));
		expect(evil.body.code).toBe("hub_origin_refused");
		expect((await json(await call(hub.app, "POST", path, { session: admin, csrfToken: null }))).body.code).toBe(
			"hub_csrf_invalid",
		);
	});
});
