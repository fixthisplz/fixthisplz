import { describe, expect, it } from "vitest";
import { clientAddress } from "../src/server/http/client-address.js";
import { call, signedIn, signInAgain, testApp } from "./helpers.js";

describe("security headers", () => {
	it.each([
		["a dashboard page", "/inbox"],
		["an API answer", "/api/v1/setup"],
	])("are on %s", async (_case, path) => {
		const { app } = testApp();

		const response = await call(app, "GET", path);

		expect(response.headers.get("content-security-policy")).toBe(
			"default-src 'self'; img-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
		);
		expect(response.headers.get("x-content-type-options")).toBe("nosniff");
		expect(response.headers.get("referrer-policy")).toBe("same-origin");
		expect(response.headers.get("permissions-policy")).toBe(
			"camera=(), microphone=(), geolocation=(), payment=(), usb=()",
		);
	});

	it("allow no inline script", async () => {
		const { app } = testApp();

		const policy = (await call(app, "GET", "/inbox")).headers.get("content-security-policy") ?? "";

		expect(policy).not.toContain("unsafe-inline");
		expect(policy).not.toContain("script-src");
	});
});

describe("browser writes to /api/v1", () => {
	it.each([
		["without an Origin", null],
		["from another origin", "https://evil.example.net"],
		["from the hub's host over another scheme", "http://bugs.example.com"],
	])("are refused %s", async (_case, origin) => {
		const { app } = testApp();
		const session = await signedIn(app);

		const response = await call(app, "PATCH", "/api/v1/me", { session, origin, body: { name: "Mallory" } });

		expect(response.status).toBe(403);
		expect(await response.json()).toMatchObject({ code: "hub_origin_refused" });
	});

	it("are refused without the session's CSRF token", async () => {
		const { app } = testApp();
		const session = await signedIn(app);

		const response = await call(app, "PATCH", "/api/v1/me", { session, csrfToken: null, body: { name: "Mallory" } });

		expect(response.status).toBe(403);
		expect(await response.json()).toMatchObject({ code: "hub_csrf_invalid" });
	});

	it("are refused with the CSRF token of another session", async () => {
		const { app } = testApp();
		const session = await signedIn(app);
		const other = await signInAgain(app);

		const response = await call(app, "PATCH", "/api/v1/me", {
			session,
			csrfToken: other.csrfToken,
			body: { name: "Mallory" },
		});

		expect(response.status).toBe(403);
		expect(await response.json()).toMatchObject({ code: "hub_csrf_invalid" });
	});

	it("go through from the hub's origin with the session's token", async () => {
		const { app } = testApp();
		const session = await signedIn(app);

		const response = await call(app, "PATCH", "/api/v1/me", { session, body: { name: "Ada Lovelace" } });

		expect(response.status).toBe(200);
	});

	it("leave reads alone", async () => {
		const { app } = testApp();
		const session = await signedIn(app);

		const response = await call(app, "GET", "/api/v1/me", { session, origin: null });

		expect(response.status).toBe(200);
	});
});

describe("clientAddress", () => {
	it("is the socket's address when the hub is not behind a proxy", () => {
		expect(clientAddress({ forwardedFor: "198.51.100.1", socketAddress: "203.0.113.1", trustProxy: false })).toBe(
			"203.0.113.1",
		);
	});

	it("is the address the proxy appended last to X-Forwarded-For behind a proxy", () => {
		expect(
			clientAddress({ forwardedFor: "10.0.0.1, 198.51.100.1", socketAddress: "203.0.113.1", trustProxy: true }),
		).toBe("198.51.100.1");
	});

	it("falls back to the socket's address when the proxy sent no X-Forwarded-For", () => {
		expect(clientAddress({ forwardedFor: undefined, socketAddress: "203.0.113.1", trustProxy: true })).toBe(
			"203.0.113.1",
		);
	});
});
