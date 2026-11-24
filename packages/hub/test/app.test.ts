import { describe, expect, it, vi } from "vitest";
import { ADMIN, call, HUB_URL, signedIn, testApp } from "./helpers.js";

describe("createApp", () => {
	it("answers the liveness check", async () => {
		const response = await testApp().app.request("/health/live");

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ status: "ok" });
	});

	it("is ready once the database is open and migrated", async () => {
		const response = await testApp().app.request("/health/ready");

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ status: "ok" });
	});

	it("is not ready when the database is closed", async () => {
		const { app, db } = testApp();
		db.$client.close();

		const response = await app.request("/health/ready");

		expect(response.status).toBe(503);
		expect(await response.json()).toEqual({ status: "unavailable" });
	});

	it("serves the OpenAPI document with every route", async () => {
		const response = await testApp().app.request("/api/v1/openapi.json");

		expect(response.status).toBe(200);
		const document = await response.json();
		expect(document).toMatchObject({ openapi: "3.1.0", info: { title: "FixThisPlz hub API" } });
		expect(Object.keys(document.paths)).toEqual(
			expect.arrayContaining([
				"/health/live",
				"/health/ready",
				"/api/v1/setup",
				"/api/v1/sign-in",
				"/api/v1/sign-out",
				"/api/v1/me",
				"/api/v1/me/password",
				"/api/v1/me/sessions",
				"/api/v1/me/sessions/{id}",
			]),
		);
	});
});

describe("errors outside the routes", () => {
	const post = (app: ReturnType<typeof testApp>["app"], body: string, contentType?: string) =>
		app.request(`${HUB_URL}/api/v1/sign-in`, {
			method: "POST",
			headers: { origin: HUB_URL, ...(contentType ? { "content-type": contentType } : {}) },
			body,
		});

	it("answers hub_invalid_request in JSON for a body that is not JSON", async () => {
		const response = await post(testApp().app, "{bad", "application/json");

		expect(response.status).toBe(400);
		expect(await response.json()).toMatchObject({ code: "hub_invalid_request", message: expect.any(String) });
	});

	it.each([undefined, "text/plain"])("answers hub_unsupported_media_type in JSON for a %s body", async (type) => {
		const response = await post(testApp().app, JSON.stringify({ email: ADMIN.email, password: "x" }), type);

		expect(response.status).toBe(415);
		expect(await response.json()).toMatchObject({ code: "hub_unsupported_media_type" });
	});

	it("answers hub_internal_error and logs one JSON entry without the request's body", async () => {
		const { app, db, logs } = testApp();
		await signedIn(app);
		db.$client.close();
		const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

		const response = await call(app, "POST", "/api/v1/sign-in", {
			body: { email: ADMIN.email, password: "hunter2-secret-password" },
		});

		expect(response.status).toBe(500);
		expect(await response.json()).toMatchObject({ code: "hub_internal_error" });
		const errors = logs.filter((entry) => entry.level === "error");
		expect(errors).toEqual([
			expect.objectContaining({ message: "unexpected error", method: "POST", path: "/api/v1/sign-in" }),
		]);
		expect(JSON.stringify(logs)).not.toContain("hunter2");
		expect(consoleError).not.toHaveBeenCalled();
		consoleError.mockRestore();
	});
});
