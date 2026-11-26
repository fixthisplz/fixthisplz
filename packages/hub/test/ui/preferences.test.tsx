// @vitest-environment happy-dom
import { QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_PREFERENCES } from "../../src/shared/account.js";
import { ApiError, api } from "../../src/ui/api.js";
import { useChangePreferences, usePreferences } from "../../src/ui/preferences.js";
import { createQueryClient, queryKeys } from "../../src/ui/query-client.js";

vi.mock("../../src/ui/api.js", async (original) => ({
	...(await original()),
	api: { get: vi.fn(), patch: vi.fn() },
}));

afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

function setUp() {
	const client = createQueryClient();
	client.setDefaultOptions({ queries: { retry: false } });
	const wrapper = ({ children }: { children: ReactNode }) => (
		<QueryClientProvider client={client}>{children}</QueryClientProvider>
	);
	const hooks = renderHook(() => ({ preferences: usePreferences(), change: useChangePreferences() }), { wrapper });
	return { client, hooks };
}

describe("usePreferences", () => {
	it("answers the defaults until the hub answers, then the stored options", async () => {
		let answer: (value: unknown) => void = () => {};
		vi.mocked(api.get).mockReturnValue(new Promise((resolve) => (answer = resolve)));
		const { hooks } = setUp();
		expect(hooks.result.current.preferences).toEqual(DEFAULT_PREFERENCES);
		expect(api.get).toHaveBeenCalledWith("/me/preferences");
		act(() => answer({ closeReportOnClickOutside: true }));
		await waitFor(() => expect(hooks.result.current.preferences.closeReportOnClickOutside).toBe(true));
	});

	it("keeps the defaults when the hub fails to answer", async () => {
		vi.mocked(api.get).mockRejectedValue(new ApiError(500, "hub_internal_error", "Boom"));
		const { client, hooks } = setUp();
		await waitFor(() => expect(client.getQueryState(queryKeys.preferences)?.status).toBe("error"));
		expect(hooks.result.current.preferences).toEqual(DEFAULT_PREFERENCES);
	});
});

describe("useChangePreferences", () => {
	it("shows a change at once and stores the hub's answer", async () => {
		vi.mocked(api.get).mockResolvedValue({ closeReportOnClickOutside: false });
		let answer: (value: unknown) => void = () => {};
		vi.mocked(api.patch).mockReturnValue(new Promise((resolve) => (answer = resolve)));
		const { hooks } = setUp();
		await waitFor(() => expect(api.get).toHaveBeenCalled());
		act(() => hooks.result.current.change.mutate({ closeReportOnClickOutside: true }));
		await waitFor(() => expect(hooks.result.current.preferences.closeReportOnClickOutside).toBe(true));
		expect(api.patch).toHaveBeenCalledWith("/me/preferences", { closeReportOnClickOutside: true });
		act(() => answer({ closeReportOnClickOutside: true }));
		await waitFor(() => expect(hooks.result.current.change.isSuccess).toBe(true));
		expect(hooks.result.current.preferences.closeReportOnClickOutside).toBe(true);
	});

	it("puts the option back when the hub refuses the change", async () => {
		vi.mocked(api.get).mockResolvedValue({ closeReportOnClickOutside: false });
		vi.mocked(api.patch).mockRejectedValue(new ApiError(403, "hub_csrf_invalid", "No"));
		const { hooks } = setUp();
		await waitFor(() => expect(api.get).toHaveBeenCalled());
		act(() => hooks.result.current.change.mutate({ closeReportOnClickOutside: true }));
		await waitFor(() => expect(hooks.result.current.change.isError).toBe(true));
		expect(hooks.result.current.preferences.closeReportOnClickOutside).toBe(false);
	});
});
