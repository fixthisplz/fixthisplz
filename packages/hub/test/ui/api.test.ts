import { describe, expect, it, vi } from "vitest";
import { ApiError, CSRF_HEADER, createApiClient } from "../../src/ui/api.js";

function json(body: unknown, init: ResponseInit = {}): Response {
	return new Response(JSON.stringify(body), {
		...init,
		headers: { "Content-Type": "application/json", ...init.headers },
	});
}

function lastRequest(fetchMock: ReturnType<typeof vi.fn>): { url: string; init: RequestInit; headers: Headers } {
	const [url, init] = fetchMock.mock.calls.at(-1) as [string, RequestInit];
	return { url, init, headers: new Headers(init.headers) };
}

describe("createApiClient", () => {
	it("prefixes paths with /api/v1, sends the session cookie and returns the JSON body", async () => {
		const fetchMock = vi.fn(async () => json({ id: 1 }));
		const api = createApiClient(fetchMock);

		const body = await api.get<{ id: number }>("/me");

		expect(body).toEqual({ id: 1 });
		const { url, init, headers } = lastRequest(fetchMock);
		expect(url).toBe("/api/v1/me");
		expect(init.method).toBe("GET");
		expect(init.credentials).toBe("same-origin");
		expect(headers.get("Accept")).toBe("application/json");
	});

	it("posts a JSON body with the CSRF token and answers a file as a Blob", async () => {
		const fetchMock = vi.fn(async () => new Response(Uint8Array.from([0x50, 0x4b]), { status: 200 }));
		const api = createApiClient(fetchMock);
		api.setCsrfToken("token");

		const blob = await api.postForBlob("/privacy/reporter/export", { email: "a@example.com" });

		expect(new Uint8Array(await blob.arrayBuffer())).toEqual(Uint8Array.from([0x50, 0x4b]));
		const { init, headers } = lastRequest(fetchMock);
		expect(init.method).toBe("POST");
		expect(init.body).toBe('{"email":"a@example.com"}');
		expect(headers.get(CSRF_HEADER)).toBe("token");
	});

	it("throws the hub's error when a file is refused", async () => {
		const api = createApiClient(
			vi.fn(async () => json({ code: "hub_privacy_changed", message: "m" }, { status: 409 })),
		);
		await expect(api.postForBlob("/x", {})).rejects.toEqual(new ApiError(409, "hub_privacy_changed", "m"));
	});

	it("reads the seconds of a refusal's Retry-After, null without one", async () => {
		const locked = createApiClient(
			vi.fn(async () =>
				json({ code: "hub_sign_in_locked", message: "m" }, { status: 429, headers: { "Retry-After": "3600" } }),
			),
		);
		const refused = createApiClient(vi.fn(async () => json({ code: "hub_forbidden", message: "m" }, { status: 403 })));

		await expect(locked.post("/sign-in/two-factor", {})).rejects.toMatchObject({ retryAfterSeconds: 3600 });
		await expect(refused.get("/x")).rejects.toMatchObject({ retryAfterSeconds: null });
	});

	it("sends a JSON body on writes", async () => {
		const fetchMock = vi.fn(async () => json({ ok: true }));
		const api = createApiClient(fetchMock);

		await api.patch("/reports/4", { status: "fixed" });

		const { init, headers } = lastRequest(fetchMock);
		expect(init.method).toBe("PATCH");
		expect(init.body).toBe('{"status":"fixed"}');
		expect(headers.get("Content-Type")).toBe("application/json");
	});

	it("sends a JSON body with PUT and with DELETE", async () => {
		const fetchMock = vi.fn(async () => json({}));
		const api = createApiClient(fetchMock);

		await api.put("/statuses/order", { keys: ["new", "seen"] });
		expect(lastRequest(fetchMock).init.method).toBe("PUT");
		expect(lastRequest(fetchMock).init.body).toBe('{"keys":["new","seen"]}');

		await api.delete("/statuses/fixed", { moveTo: "seen" });
		expect(lastRequest(fetchMock).init.method).toBe("DELETE");
		expect(lastRequest(fetchMock).init.body).toBe('{"moveTo":"seen"}');
		expect(lastRequest(fetchMock).headers.get("Content-Type")).toBe("application/json");
	});

	it("adds the CSRF token to writes once it is known, never to reads", async () => {
		const fetchMock = vi.fn(async () => json({}));
		const api = createApiClient(fetchMock);

		await api.post("/sign-in", { email: "ada@example.com", password: "correct horse battery" });
		expect(lastRequest(fetchMock).headers.has(CSRF_HEADER)).toBe(false);

		api.setCsrfToken("token-1");
		await api.get("/me");
		expect(lastRequest(fetchMock).headers.has(CSRF_HEADER)).toBe(false);

		await api.delete("/reports/4");
		expect(lastRequest(fetchMock).headers.get(CSRF_HEADER)).toBe("token-1");
	});

	it("stops sending the CSRF token once it is cleared", async () => {
		const fetchMock = vi.fn(async () => json({}));
		const api = createApiClient(fetchMock);

		api.setCsrfToken("token-1");
		api.setCsrfToken(null);
		await api.post("/sign-out");

		expect(lastRequest(fetchMock).headers.has(CSRF_HEADER)).toBe(false);
	});

	it("returns undefined for 204 No Content", async () => {
		const api = createApiClient(vi.fn(async () => new Response(null, { status: 204 })));

		await expect(api.delete("/reports/4")).resolves.toBeUndefined();
	});

	it("returns undefined for a 202 Accepted without a body", async () => {
		const api = createApiClient(vi.fn(async () => new Response(null, { status: 202 })));

		await expect(api.post("/password/forgot", { email: "ada@example.com" })).resolves.toBeUndefined();
	});

	it("maps a { code, message } error body to an ApiError", async () => {
		const api = createApiClient(
			vi.fn(async () => json({ code: "hub_forbidden", message: "You cannot change this report." }, { status: 403 })),
		);

		const error = await api.patch("/reports/4", { status: "fixed" }).catch((caught: unknown) => caught);

		expect(error).toBeInstanceOf(ApiError);
		expect(error).toMatchObject({ status: 403, code: "hub_forbidden", message: "You cannot change this report." });
	});

	it("maps an error without a { code, message } body to hub_unexpected_response", async () => {
		const api = createApiClient(vi.fn(async () => new Response("<h1>Bad gateway</h1>", { status: 502 })));

		const error = await api.get("/me").catch((caught: unknown) => caught);

		expect(error).toBeInstanceOf(ApiError);
		expect(error).toMatchObject({ status: 502, code: "hub_unexpected_response" });
	});
});
