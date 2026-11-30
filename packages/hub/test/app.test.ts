import { describe, expect, it, vi } from "vitest";
import { ADMIN, call, HUB_URL, signedIn, testApp } from "./helpers.js";

describe("createApp", () => {
	it("serves the OpenAPI document with every route", async () => {
		const response = await testApp().app.request("/api/v1/openapi.json");

		expect(response.status).toBe(200);
		const document = await response.json();
		expect(document).toMatchObject({ openapi: "3.1.0", info: { title: "FixThisPlz hub API" } });
		const methods = Object.fromEntries(
			Object.entries(document.paths as Record<string, Record<string, unknown>>).map(([path, operations]) => [
				path,
				Object.keys(operations).sort(),
			]),
		);
		expect(methods).toEqual({
			"/health/live": ["get"],
			"/health/ready": ["get"],
			"/api/v1/setup": ["get", "post"],
			"/api/v1/sign-in": ["post"],
			"/api/v1/sign-out": ["post"],
			"/api/v1/sign-in/options": ["get"],
			"/api/v1/password/forgot": ["post"],
			"/api/v1/sign-in/link": ["post"],
			"/api/v1/password/reset": ["post"],
			"/api/v1/sign-in/link/verify": ["post"],
			"/api/v1/sign-in/two-factor": ["post"],
			"/api/v1/me": ["get", "patch"],
			"/api/v1/me/preferences": ["get", "patch"],
			"/api/v1/me/tips": ["delete", "get"],
			"/api/v1/me/tips/{id}/dismiss": ["post"],
			"/api/v1/me/two-factor": ["get"],
			"/api/v1/me/two-factor/setup": ["post"],
			"/api/v1/me/two-factor/confirm": ["post"],
			"/api/v1/me/two-factor/disable": ["post"],
			"/api/v1/me/two-factor/recovery-codes": ["post"],
			"/api/v1/me/notifications": ["get", "put"],
			"/api/v1/me/password": ["post"],
			"/api/v1/me/sessions": ["get"],
			"/api/v1/me/sessions/{id}": ["delete"],
			"/api/v1/me/keys": ["get", "post"],
			"/api/v1/me/keys/{id}": ["delete"],
			"/api/v1/api-keys": ["get"],
			"/api/v1/api-keys/{id}": ["delete"],
			"/api/v1/notifications": ["get"],
			"/api/v1/notifications/unread": ["get"],
			"/api/v1/notifications/{id}/read": ["post"],
			"/api/v1/notifications/read-all": ["post"],
			"/api/v1/projects": ["get", "post"],
			"/api/v1/projects/{id}": ["delete", "get", "patch"],
			"/api/v1/projects/{id}/origins": ["delete", "get", "post"],
			"/api/v1/projects/{id}/members": ["get"],
			"/api/v1/projects/{id}/key": ["post"],
			"/api/v1/projects/{id}/assignees": ["get"],
			"/api/v1/projects/{id}/mentionable": ["get"],
			"/api/v1/projects/{id}/statuses": ["post"],
			"/api/v1/projects/{id}/statuses/order": ["put"],
			"/api/v1/projects/{id}/statuses/{key}": ["delete", "patch"],
			"/api/v1/projects/{id}/priorities": ["post"],
			"/api/v1/projects/{id}/priorities/order": ["put"],
			"/api/v1/projects/{id}/priorities/{key}": ["delete", "patch"],
			"/api/v1/projects/{id}/webhooks": ["get", "post"],
			"/api/v1/projects/{id}/webhooks/{wid}": ["delete", "get", "patch"],
			"/api/v1/projects/{id}/webhooks/{wid}/test": ["post"],
			"/api/v1/projects/{id}/webhooks/{wid}/secret": ["get", "post"],
			"/api/v1/projects/{id}/webhooks/{wid}/deliveries": ["get"],
			"/api/v1/projects/{id}/webhooks/{wid}/deliveries/{did}/redeliver": ["post"],
			"/api/v1/projects/{publicKey}/reports": ["options", "post"],
			"/api/v1/projects/{publicKey}/widget-settings": ["get"],
			"/api/v1/reports": ["get"],
			"/api/v1/reports.csv": ["get"],
			"/api/v1/reports/unread": ["get"],
			"/api/v1/reports/bulk": ["post"],
			"/api/v1/reports/{id}": ["delete", "get", "patch"],
			"/api/v1/reports/{id}/seen": ["post"],
			"/api/v1/reports/{id}/position": ["put"],
			"/api/v1/reports/{id}/notes": ["post"],
			"/api/v1/reports/{id}/notes/{noteId}": ["delete", "patch"],
			"/api/v1/reports/{id}/activity": ["get"],
			"/api/v1/reports/{id}/screenshot.jpg": ["get"],
			"/api/v1/statuses": ["get"],
			"/api/v1/priorities": ["get"],
			"/api/v1/invitations": ["get", "post"],
			"/api/v1/invitations/{id}": ["delete"],
			"/api/v1/invitations/{id}/resend": ["post"],
			"/api/v1/invitations/accept/{token}": ["get", "post"],
			"/api/v1/users": ["get"],
			"/api/v1/users/{id}": ["delete", "get", "patch"],
			"/api/v1/users/{id}/two-factor": ["delete"],
			"/api/v1/settings/general": ["get", "patch"],
			"/api/v1/settings/delivery": ["get", "patch"],
			"/api/v1/settings/privacy": ["get", "patch"],
			"/api/v1/settings/passwords": ["get", "patch"],
			"/api/v1/settings/security": ["get", "patch"],
			"/api/v1/settings/backups": ["get", "patch"],
			"/api/v1/settings/email": ["delete", "get", "put"],
			"/api/v1/settings/email/test": ["post"],
			"/api/v1/jobs": ["get"],
			"/api/v1/jobs/{id}/retry": ["post"],
			"/api/v1/jobs/{id}/cancel": ["post"],
			"/api/v1/audit": ["get"],
			"/api/v1/backups": ["get", "post"],
			"/api/v1/backups/{name}": ["delete", "get"],
			"/api/v1/status": ["get"],
			"/api/v1/privacy/retention/preview": ["get"],
			"/api/v1/privacy/retention/run": ["post"],
			"/api/v1/privacy/reporter/search": ["post"],
			"/api/v1/privacy/reporter/export": ["post"],
			"/api/v1/privacy/reporter/erase": ["post"],
		});
	});
});

describe("the caller", () => {
	it("is nobody without a session and the signed-in person with one", async () => {
		const { app } = testApp();
		const session = await signedIn(app);

		expect((await call(app, "GET", "/api/v1/me")).status).toBe(401);
		const me = await call(app, "GET", "/api/v1/me", { session });
		expect(me.status).toBe(200);
		expect(await me.json()).toMatchObject({ user: { email: ADMIN.email, role: "admin" } });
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
