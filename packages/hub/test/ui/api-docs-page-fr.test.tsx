// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../../src/ui/api.js";
import { ApiDocsPage } from "../../src/ui/pages/ApiDocsPage.js";

// The dashboard reads its language from `<html lang>` as messages.ts loads: set before the imports run.
vi.hoisted(() => {
	document.documentElement.lang = "fr";
});
vi.mock("../../src/ui/api.js", async (original) => ({ ...(await original()), api: { get: vi.fn() } }));

const DOCUMENT = {
	openapi: "3.1.0",
	paths: {
		"/api/v1/reports": {
			get: {
				tags: ["Public endpoint"],
				summary: "List reports",
				security: [{ bearer: [] }],
				parameters: [
					{ name: "ids", in: "query", schema: { type: "array", items: { type: "integer" } }, description: "Ids" },
				],
				responses: { 200: { description: "The reports" } },
			},
		},
	},
	components: { schemas: {} },
};

afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

describe("the API reference in French", () => {
	it("marks the English section names, parameter places and types as English (WCAG 3.1.2)", async () => {
		vi.mocked(api.get).mockResolvedValue(DOCUMENT);
		const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		client.setQueryData(["me"], null);
		const router = createMemoryRouter([{ path: "/api/docs", Component: ApiDocsPage }], {
			initialEntries: ["/api/docs"],
		});
		render(
			<QueryClientProvider client={client}>
				<RouterProvider router={router} />
			</QueryClientProvider>,
		);

		const heading = await screen.findByRole("heading", { level: 2, name: "Public endpoint" });
		const nav = screen.getByRole("navigation");
		const operation = screen.getByRole("article");

		expect(heading.getAttribute("lang")).toBe("en");
		expect(within(nav).getByRole("link", { name: "Public endpoint" }).getAttribute("lang")).toBe("en");
		expect(within(operation).getByText("query").getAttribute("lang")).toBe("en");
		expect(within(operation).getByText("array of integer").getAttribute("lang")).toBe("en");
	});
});
