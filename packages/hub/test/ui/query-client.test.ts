import { describe, expect, it } from "vitest";
import { ApiError } from "../../src/ui/api.js";
import { createQueryClient, queryKeys, shouldRetry } from "../../src/ui/query-client.js";

const ME = {
	user: { id: "u1", name: "Ada", email: "ada@example.com", role: "admin" },
	csrfToken: "token-1",
	hub: { name: "FixThisPlz", notificationRefreshSeconds: 30 },
	twoFactor: { enabled: false, required: false },
	tips: { enabled: false },
};
const expired = () => Promise.reject(new ApiError(401, "hub_unauthenticated", "Sign in first."));

describe("shouldRetry", () => {
	it("never retries an answer the server refused (4xx)", () => {
		expect(shouldRetry(0, new ApiError(404, "hub_not_found", "Not found"))).toBe(false);
	});

	it("retries server errors and network failures twice", () => {
		const serverError = new ApiError(503, "hub_unexpected_response", "Service unavailable");
		expect(shouldRetry(0, serverError)).toBe(true);
		expect(shouldRetry(1, new TypeError("Failed to fetch"))).toBe(true);
		expect(shouldRetry(2, serverError)).toBe(false);
	});
});

describe("createQueryClient", () => {
	it("forgets the user when a query finds the session ended", async () => {
		const client = createQueryClient();
		client.setQueryData(queryKeys.me, ME);

		await client.fetchQuery({ queryKey: ["sessions"], queryFn: expired }).catch(() => undefined);

		expect(client.getQueryData(queryKeys.me)).toBeNull();
	});

	it("forgets the user when a change finds the session ended", async () => {
		const client = createQueryClient();
		client.setQueryData(queryKeys.me, ME);

		await client
			.getMutationCache()
			.build(client, { mutationFn: expired })
			.execute(undefined)
			.catch(() => undefined);

		expect(client.getQueryData(queryKeys.me)).toBeNull();
	});

	it("drops the user's other answers but keeps the routing guard's", async () => {
		const client = createQueryClient();
		client.setQueryData(queryKeys.me, ME);
		client.setQueryData(queryKeys.setup, { needed: false });
		client.setQueryData(queryKeys.sessions, { sessions: [] });

		await client.fetchQuery({ queryKey: ["reports"], queryFn: expired }).catch(() => undefined);

		expect(client.getQueryData(queryKeys.sessions)).toBeUndefined();
		expect(client.getQueryData(queryKeys.setup)).toEqual({ needed: false });
		expect(client.getQueryCache().find({ queryKey: queryKeys.me })?.state.data).toBeNull();
	});

	it("keeps the user on other failures", async () => {
		const client = createQueryClient();
		client.setQueryData(queryKeys.me, ME);

		await client
			.fetchQuery({ queryKey: ["sessions"], queryFn: () => Promise.reject(new ApiError(404, "hub_not_found", "")) })
			.catch(() => undefined);

		expect(client.getQueryData(queryKeys.me)).toEqual(ME);
	});
});
