// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../../src/ui/api.js";
import { messages } from "../../src/ui/messages.js";
import { ApiDocsPage } from "../../src/ui/pages/ApiDocsPage.js";
import { queryKeys } from "../../src/ui/query-client.js";

vi.mock("../../src/ui/api.js", async (original) => ({ ...(await original()), api: { get: vi.fn() } }));

const text = messages.apiDocs;
const either = [{ bearer: [] }, { session: [] }];
const DOCUMENT = {
	openapi: "3.1.0",
	paths: {
		"/api/v1/projects": {
			post: {
				tags: ["Projects"],
				summary: "Create a project (admin)",
				description: "Answers the project, as `GET /api/v1/projects/{id}` does.",
				security: either,
				requestBody: {
					content: {
						"application/json": {
							schema: {
								type: "object",
								required: ["name"],
								properties: {
									name: { type: "string", description: "Its name" },
									masking: {
										type: "object",
										properties: { enabled: { type: "boolean", description: "Masks the context" } },
									},
								},
							},
						},
					},
				},
				responses: {
					201: { description: "The project", content: { "application/json": { schema: { type: "object" } } } },
					403: { description: "Not an admin (`hub_forbidden`)" },
				},
			},
		},
		"/api/v1/reports.csv": {
			get: {
				tags: ["Reports"],
				summary: "Export reports",
				security: either,
				parameters: [
					{
						name: "q",
						in: "query",
						required: false,
						schema: { type: "string" },
						description: "Words to find, `,` between them",
					},
				],
				responses: { 200: { description: "CSV", content: { "text/csv": { schema: { type: "string" } } } } },
			},
		},
		"/api/v1/me/password": {
			post: {
				tags: ["Me"],
				summary: "Change one's password",
				security: [{ session: [] }],
				"x-session-only": true,
				responses: { 200: { description: "Me" } },
			},
		},
	},
	components: { schemas: {} },
};

beforeEach(() => {
	vi.mocked(api.get).mockResolvedValue(DOCUMENT);
});
afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

function renderPage(signedIn: boolean) {
	const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	client.setQueryData(
		queryKeys.me,
		signedIn
			? {
					user: {
						id: "u1",
						name: "Ada",
						email: "ada@example.com",
						role: "admin",
						language: "en",
						languageChoice: null,
					},
					csrfToken: "t",
					hub: { name: "FixThisPlz", notificationRefreshSeconds: 30 },
					twoFactor: { enabled: false, required: false },
					tips: { enabled: false },
				}
			: null,
	);
	const router = createMemoryRouter([{ path: "/api/docs", Component: ApiDocsPage }], { initialEntries: ["/api/docs"] });
	render(
		<QueryClientProvider client={client}>
			<RouterProvider router={router} />
		</QueryClientProvider>,
	);
}

describe("the API reference", () => {
	it("reads the OpenAPI document and lists its sections, signed out with a way to sign in", async () => {
		renderPage(false);
		const nav = await screen.findByRole("navigation", { name: text.sections });

		expect(api.get).toHaveBeenCalledWith("/openapi.json");
		expect(
			within(nav)
				.getAllByRole("link")
				.map((link) => link.textContent),
		).toEqual(["Projects", "Reports", "Me"]);
		expect(screen.getByRole("link", { name: text.signIn }).getAttribute("href")).toBe("/sign-in");
		expect(screen.getByRole("heading", { level: 2, name: "Projects" })).not.toBeNull();
	});

	it("links to one's keys signed in", async () => {
		renderPage(true);

		expect((await screen.findByRole("link", { name: text.yourKeys })).getAttribute("href")).toBe("/profile/keys");
	});

	it("shows an operation's rights, fields, nested fields and error codes", async () => {
		renderPage(false);
		const operation = await screen.findByRole("article", { name: /POST \/api\/v1\/projects$/ });

		expect(within(operation).getByText(text.write)).not.toBeNull();
		expect(within(operation).getByText("Its name")).not.toBeNull();
		expect(within(operation).getByText(text.schemaOf("masking"))).not.toBeNull();
		expect(within(operation).getByText("Masks the context")).not.toBeNull();
		expect(within(operation).getByText("hub_forbidden", { selector: ".docs-errors code" })).not.toBeNull();
		const password = screen.getByRole("article", { name: /POST \/api\/v1\/me\/password$/ });
		expect(within(password).getByText(text.sessionOnly)).not.toBeNull();
		expect(within(password).queryByRole("tablist")).toBeNull();
	});

	it("shows the header to send as code, its colon as it is typed", async () => {
		renderPage(false);

		const header = await screen.findByText("Authorization: Bearer sk_…", { selector: ".pane-intro code" });
		expect(header).not.toBeNull();
	});

	it("shows what the descriptions put in backticks as code, never the backticks", async () => {
		renderPage(false);
		const operation = await screen.findByRole("article", { name: /POST \/api\/v1\/projects$/ });
		const csv = screen.getByRole("article", { name: /GET \/api\/v1\/reports\.csv$/ });

		expect(within(operation).getByText("GET /api/v1/projects/{id}", { selector: "code" })).not.toBeNull();
		expect(within(operation).getByText("hub_forbidden", { selector: ".docs-answer summary code" })).not.toBeNull();
		expect(within(csv).getByText(",", { selector: "td code" })).not.toBeNull();
		expect(document.querySelector(".docs-main")?.textContent).not.toContain("`");
	});

	it("gives each operation a key may call examples in four languages, the key from FIXTHISPLZ_KEY", async () => {
		renderPage(false);
		const operation = await screen.findByRole("article", { name: /GET \/api\/v1\/reports\.csv$/ });
		const tabs = within(operation).getByRole("tablist", { name: text.examples });

		expect(within(operation).getByRole("tabpanel").textContent).toContain('-H "Authorization: Bearer $FIXTHISPLZ_KEY"');
		expect(within(operation).getByRole("tabpanel").textContent).toContain("-o export.csv");
		fireEvent.click(within(tabs).getByRole("tab", { name: "Python" }));
		expect(within(operation).getByRole("tabpanel").textContent).toContain("os.environ['FIXTHISPLZ_KEY']");
		fireEvent.keyDown(within(tabs).getByRole("tab", { name: "Python" }), { key: "ArrowLeft" });
		expect(within(tabs).getByRole("tab", { name: "JavaScript" }).getAttribute("aria-selected")).toBe("true");
	});

	it("lets the keyboard reach an example's code, which scrolls sideways (WCAG 2.1.1)", async () => {
		renderPage(false);
		const operation = await screen.findByRole("article", { name: /GET \/api\/v1\/reports\.csv$/ });
		const code = within(operation).getByRole("tabpanel").querySelector("pre");

		expect(code?.tabIndex).toBe(0);
	});
});
