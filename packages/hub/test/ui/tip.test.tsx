// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TipId } from "../../src/shared/tips.js";
import { api } from "../../src/ui/api.js";
import { messages } from "../../src/ui/messages.js";
import { Tip } from "../../src/ui/Tip.js";

vi.mock("../../src/ui/api.js", async (original) => ({
	...(await original()),
	api: { get: vi.fn(), post: vi.fn(), delete: vi.fn() },
}));

const text = messages.tips;
let tips: { enabled: boolean; dismissed: TipId[] };

beforeEach(() => {
	tips = { enabled: true, dismissed: [] };
	vi.mocked(api.get).mockImplementation(async () => tips);
	vi.mocked(api.post).mockResolvedValue(undefined);
});
afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

function renderTip(id: TipId) {
	const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	render(
		<QueryClientProvider client={client}>
			<main>
				<Tip id={id} />
				<section aria-labelledby="next">
					<h3 id="next">Next part</h3>
				</section>
			</main>
		</QueryClientProvider>,
	);
}

describe("Tip", () => {
	it("shows the tip as a note with its title and text", async () => {
		renderTip("retention");

		const note = await screen.findByRole("note");
		expect(note.textContent).toContain(text.items.retention.title);
		expect(note.textContent).toContain(text.items.retention.text);
	});

	it("hides it for good once asked, the focus moving to what follows", async () => {
		renderTip("retention");

		fireEvent.click(await screen.findByRole("button", { name: text.hideLabel(text.items.retention.title) }));

		await waitFor(() => expect(screen.queryByRole("note")).toBeNull());
		expect(api.post).toHaveBeenCalledWith("/me/tips/retention/dismiss");
		expect(document.activeElement?.textContent).toBe("Next part");
	});

	it("moves the focus to the next control when no heading follows, never to the top of the page", async () => {
		const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		render(
			<QueryClientProvider client={client}>
				<main>
					<h2>Profile</h2>
					<Tip id="api-keys-read-only" />
					<Tip id="retention" />
					<p>Your keys.</p>
					<button type="button">Create a key</button>
				</main>
			</QueryClientProvider>,
		);
		const hideOf = (id: "api-keys-read-only" | "retention") =>
			screen.findByRole("button", { name: text.hideLabel(text.items[id].title) });

		fireEvent.click(await hideOf("api-keys-read-only"));
		expect(document.activeElement).toBe(await hideOf("retention"));
		fireEvent.click(await hideOf("retention"));
		expect(document.activeElement).toBe(screen.getByRole("button", { name: "Create a key" }));
	});

	it("shows nothing for a hidden tip, nor while tips are off", async () => {
		tips = { enabled: true, dismissed: ["retention"] };
		renderTip("retention");
		await waitFor(() => expect(api.get).toHaveBeenCalled());
		expect(screen.queryByRole("note")).toBeNull();
		cleanup();

		tips = { enabled: false, dismissed: [] };
		renderTip("triage-first");
		await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
		expect(screen.queryByRole("note")).toBeNull();
	});
});
