import { afterEach, describe, expect, it, vi } from "vitest";
import { replaceMemberAccess } from "../src/server/access.js";
import { listAudit } from "../src/server/audit.js";
import { createProject } from "../src/server/projects.js";
import type { MemberAccess } from "../src/shared/access.js";
import { ADMIN, call, keyFor, MEMBER_PASSWORD, memberSignedIn, signedIn, testApp } from "./helpers.js";
import { addReport } from "./report-fixtures.js";

const json = async (response: Response) => ({ status: response.status, body: await response.json() });

// The management API: not the health checks, nor the public endpoint, registered before its guards (spec §7.1).
const isManagement = (path: string) => path.startsWith("/api/v1/") && !path.startsWith("/api/v1/projects/{publicKey}/");

type Operation = { method: string; path: string; sessionOnly: boolean };

async function operations(app: ReturnType<typeof testApp>["app"]): Promise<Operation[]> {
	const document = (await (await app.request("/api/v1/openapi.json")).json()) as {
		paths: Record<string, Record<string, { "x-session-only"?: boolean }>>;
	};
	return Object.entries(document.paths)
		.filter(([path]) => isManagement(path))
		.flatMap(([path, methods]) =>
			Object.entries(methods).map(([method, operation]) => ({
				method: method.toUpperCase(),
				// Any value fills a parameter: what is checked here comes before the handler looks for the resource.
				path: path.replaceAll(/\{[^}]+\}/g, "999"),
				sessionOnly: operation["x-session-only"] === true,
			})),
		);
}

const SESSION_ONLY = [
	"GET /api/v1/setup",
	"POST /api/v1/setup",
	"POST /api/v1/sign-in",
	"POST /api/v1/sign-out",
	"GET /api/v1/sign-in/options",
	"POST /api/v1/sign-in/link",
	"POST /api/v1/sign-in/link/verify",
	"POST /api/v1/password/forgot",
	"POST /api/v1/password/reset",
	"POST /api/v1/me/password",
	"GET /api/v1/me/sessions",
	"DELETE /api/v1/me/sessions/999",
	"GET /api/v1/me/keys",
	"POST /api/v1/me/keys",
	"DELETE /api/v1/me/keys/999",
	"GET /api/v1/me/two-factor",
	"POST /api/v1/me/two-factor/setup",
	"POST /api/v1/me/two-factor/confirm",
	"POST /api/v1/me/two-factor/disable",
	"POST /api/v1/me/two-factor/recovery-codes",
	"POST /api/v1/sign-in/two-factor",
	"DELETE /api/v1/users/999/two-factor",
	"GET /api/v1/api-keys",
	"DELETE /api/v1/api-keys/999",
];

// A hub whose admin raised the key limits, so a sweep of every operation stays under them, and a member's key.
async function hubWithMemberKey({ readOnly = false, access = null as MemberAccess | null } = {}) {
	const hub = testApp();
	const admin = await signedIn(hub.app);
	await call(hub.app, "PATCH", "/api/v1/settings/security", {
		session: admin,
		body: { apiKeyRequestsPerMinute: 6000, invalidKeysPerAddress: 1000 },
	});
	const member = await memberSignedIn(hub, access);
	const key = await keyFor(hub.app, member, { password: MEMBER_PASSWORD, readOnly });
	return { hub, admin, member, key };
}

afterEach(() => {
	vi.useRealTimers();
});

describe("every operation of the OpenAPI document with an API key", () => {
	it("lists the session-only operations, and only those, as x-session-only", async () => {
		const { hub } = await hubWithMemberKey();

		const marked = (await operations(hub.app)).filter((operation) => operation.sessionOnly);

		expect(marked.map(({ method, path }) => `${method} ${path}`).sort()).toEqual([...SESSION_ONLY].sort());
	});

	it("never answers 401 or a browser-write refusal; session-only ones answer 403 hub_key_not_allowed", async () => {
		const { hub, key } = await hubWithMemberKey();

		for (const { method, path, sessionOnly } of await operations(hub.app)) {
			const body = method === "GET" || method === "HEAD" ? undefined : {};
			const answer = await call(hub.app, method, path, { key, body, origin: null });
			const code = answer.headers.get("content-type")?.includes("json") ? (await answer.json()).code : undefined;
			const seen = `${method} ${path}: ${answer.status} ${code}`;
			expect(answer.status, seen).not.toBe(401);
			expect(["hub_origin_refused", "hub_csrf_invalid"], seen).not.toContain(code);
			if (sessionOnly) expect([answer.status, code], seen).toEqual([403, "hub_key_not_allowed"]);
			else expect(code, seen).not.toBe("hub_key_not_allowed");
		}
	});

	it("with a read-only key, answers every write 403 hub_key_read_only, and no read", async () => {
		const { hub, key } = await hubWithMemberKey({ readOnly: true });

		for (const { method, path } of await operations(hub.app)) {
			const write = method !== "GET" && method !== "HEAD";
			const answer = await call(hub.app, method, path, { key, body: write ? {} : undefined, origin: null });
			const code = answer.headers.get("content-type")?.includes("json") ? (await answer.json()).code : undefined;
			const seen = `${method} ${path}: ${answer.status} ${code}`;
			if (write) expect([answer.status, code], seen).toEqual([403, "hub_key_read_only"]);
			else expect(code, seen).not.toBe("hub_key_read_only");
		}
	});

	it("with an expired, revoked or unknown key, answers 401 everywhere", async () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		const { hub, member, key } = await hubWithMemberKey();
		const ops = await operations(hub.app);
		const [mine] = (await json(await call(hub.app, "GET", "/api/v1/me/keys", { session: member }))).body.keys;
		vi.setSystemTime(new Date(mine.expiresAt));

		for (const { method, path } of ops) {
			const answer = await call(hub.app, method, path, { key, body: method === "GET" ? undefined : {} });
			expect(answer.status, `${method} ${path}`).toBe(401);
		}
		vi.useRealTimers();
		expect((await call(hub.app, "GET", "/api/v1/me", { key: `${key}x` })).status).toBe(401);
		expect((await call(hub.app, "GET", "/api/v1/me", { key: "not-a-key" })).status).toBe(401);
		expect(
			(await call(hub.app, "GET", "/api/v1/me", { headers: { authorization: `Basic ${btoa("a:b")}` } })).status,
		).toBe(401);
	});
});

describe("a request with an API key", () => {
	it("is decided by the key, whatever cookie comes with it", async () => {
		const { hub, member, key } = await hubWithMemberKey();
		const [mine] = (await json(await call(hub.app, "GET", "/api/v1/me/keys", { session: member }))).body.keys;

		const me = await json(await call(hub.app, "GET", "/api/v1/me", { key, session: member }));
		expect(me).toMatchObject({ status: 200, body: { user: { email: "mia@example.com" }, csrfToken: null } });
		await call(hub.app, "DELETE", `/api/v1/me/keys/${mine.id}`, { session: member });

		expect(await json(await call(hub.app, "GET", "/api/v1/me", { key, session: member }))).toEqual({
			status: 401,
			body: { code: "hub_unauthenticated", message: expect.any(String) },
		});
	});

	it("is only one sent as Bearer sk_…: another Authorization header leaves the session cookie to decide, uncounted", async () => {
		const hub = testApp();
		const admin = await signedIn(hub.app);
		await call(hub.app, "PATCH", "/api/v1/settings/security", {
			session: admin,
			body: { invalidKeysPerAddress: 3 },
		});
		const proxyHeaders = [`Basic ${btoa("a:b")}`, "Bearer eyJhbGciOiJIUzI1NiJ9.e30.x", "Negotiate abc"];

		for (let round = 0; round < 3; round++) {
			for (const authorization of proxyHeaders) {
				const answer = await call(hub.app, "GET", "/api/v1/me", { session: admin, headers: { authorization } });
				expect(answer.status, authorization).toBe(200);
			}
		}
		const key = await keyFor(hub.app, admin);
		expect((await call(hub.app, "GET", "/api/v1/me", { key })).status).toBe(200);
	});

	it("has its owner's rights as they are now: a project they lost answers 404, as for a session", async () => {
		const hub = testApp();
		await signedIn(hub.app);
		const shop = createProject(hub.db, { name: "Shop", color: "orange" });
		const other = createProject(hub.db, { name: "Other", color: "green" });
		const reportId = await addReport(hub, shop.id);
		const rights = { reports: "write", settings: "read", notifications: "read" } as const;
		const member = await memberSignedIn(hub, { scope: "projects", projects: [{ projectId: shop.id, rights }] });
		const key = await keyFor(hub.app, member, { password: MEMBER_PASSWORD });
		const userId = (await json(await call(hub.app, "GET", "/api/v1/me", { session: member }))).body.user.id;

		expect((await call(hub.app, "GET", `/api/v1/reports/${reportId}`, { key })).status).toBe(200);
		replaceMemberAccess(hub.db, userId, { scope: "projects", projects: [{ projectId: other.id, rights }] });

		for (const who of [{ key }, { session: member }]) {
			expect((await call(hub.app, "GET", `/api/v1/reports/${reportId}`, who)).status).toBe(404);
			expect((await call(hub.app, "GET", `/api/v1/projects/${shop.id}`, who)).status).toBe(404);
		}
	});

	it("writes without an Origin or a CSRF token, and the audit names the key, never its secret", async () => {
		const hub = testApp();
		const admin = await signedIn(hub.app);
		const key = await keyFor(hub.app, admin, { name: "Deploy" });

		const answer = await call(hub.app, "POST", "/api/v1/projects", {
			key,
			origin: null,
			body: { name: "Shop", color: "orange" },
		});

		expect(answer.status).toBe(201);
		const [entry] = listAudit(hub.db, { group: "projects" }).entries;
		expect(entry).toMatchObject({
			action: "project.created",
			actor: { name: ADMIN.name },
			data: { via: { key: "Deploy", prefix: key.slice(0, 11) } },
		});
		expect(JSON.stringify(entry)).not.toContain(key);
	});

	it("is refused 429 past the requests per minute of the key, as the setting says now", async () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		const { hub, admin, key } = await hubWithMemberKey();
		await call(hub.app, "PATCH", "/api/v1/settings/security", {
			session: admin,
			body: { apiKeyRequestsPerMinute: 10 },
		});

		const statuses = [];
		for (let request = 0; request < 11; request++) {
			statuses.push((await call(hub.app, "GET", "/api/v1/me", { key })).status);
		}
		expect(statuses.slice(0, 10)).toEqual(Array(10).fill(200));
		expect(await json(await call(hub.app, "GET", "/api/v1/me", { key }))).toEqual({
			status: 429,
			body: { code: "hub_rate_limited", message: expect.any(String) },
		});
		await call(hub.app, "PATCH", "/api/v1/settings/security", {
			session: admin,
			body: { apiKeyRequestsPerMinute: 20 },
		});
		expect((await call(hub.app, "GET", "/api/v1/me", { key })).status).toBe(200);
		vi.setSystemTime(Date.now() + 60_000);
		await call(hub.app, "PATCH", "/api/v1/settings/security", {
			session: admin,
			body: { apiKeyRequestsPerMinute: 10 },
		});
		expect((await call(hub.app, "GET", "/api/v1/me", { key })).status).toBe(200);
	});

	it("is refused 429 from an address that sent too many invalid keys, valid ones included, for the window", async () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		const hub = testApp();
		const admin = await signedIn(hub.app);
		await call(hub.app, "PATCH", "/api/v1/settings/security", {
			session: admin,
			body: { invalidKeysPerAddress: 5, invalidKeysWindowMinutes: 2 },
		});
		const key = await keyFor(hub.app, admin);
		const from = (address: string, secret: string) => call(hub.app, "GET", "/api/v1/me", { key: secret, address });

		for (let attempt = 0; attempt < 5; attempt++) expect((await from("198.51.100.7", "sk_wrong")).status).toBe(401);

		expect((await json(await from("198.51.100.7", key))).body.code).toBe("hub_rate_limited");
		expect((await from("198.51.100.8", key)).status).toBe(200);
		expect((await call(hub.app, "GET", "/api/v1/me", { session: admin, address: "198.51.100.7" })).status).toBe(200);
		vi.setSystemTime(Date.now() + 120_000);
		expect((await from("198.51.100.7", key)).status).toBe(200);
	});

	it("writes the key's last use, at most once a minute", async () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		const hub = testApp();
		const admin = await signedIn(hub.app);
		const key = await keyFor(hub.app, admin);
		const lastUsed = async () =>
			(await json(await call(hub.app, "GET", "/api/v1/me/keys", { session: admin }))).body.keys[0].lastUsedAt;

		await call(hub.app, "GET", "/api/v1/me", { key });
		const first = await lastUsed();
		vi.setSystemTime(Date.now() + 30_000);
		await call(hub.app, "GET", "/api/v1/me", { key });
		expect(await lastUsed()).toBe(first);
		vi.setSystemTime(Date.now() + 30_000);
		await call(hub.app, "GET", "/api/v1/me", { key });
		expect(Date.parse(await lastUsed())).toBe(Date.parse(first) + 60_000);
	});
});
