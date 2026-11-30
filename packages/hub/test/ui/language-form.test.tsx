// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../../src/ui/api.js";
import { messages } from "../../src/ui/messages.js";
import { LanguageForm } from "../../src/ui/pages/profile/LanguageForm.js";

vi.mock("../../src/ui/api.js", async (original) => ({ ...(await original()), api: { patch: vi.fn() } }));

const text = messages.profile;

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

function renderForm(choice: "en" | "fr" | null, reload = vi.fn()) {
	render(
		<QueryClientProvider client={new QueryClient()}>
			<LanguageForm choice={choice} reload={reload} />
		</QueryClientProvider>,
	);
	return reload;
}

describe("Profile → Account: the language", () => {
	it("shows automatic without a choice, then saves a language and reloads the page in it", async () => {
		vi.mocked(api.patch).mockResolvedValue({});
		const reload = renderForm(null);
		const language = screen.getByRole("combobox", { name: text.language });
		expect(language.textContent).toBe(text.languageAutomatic);

		fireEvent.click(language);
		fireEvent.click(screen.getByRole("option", { name: "Français" }));
		fireEvent.click(screen.getByRole("button", { name: text.saveLanguage }));

		await waitFor(() => expect(reload).toHaveBeenCalled());
		expect(api.patch).toHaveBeenCalledWith("/me", { language: "fr" });
	});

	it("goes back to automatic with null", async () => {
		vi.mocked(api.patch).mockResolvedValue({});
		const reload = renderForm("fr");
		expect(screen.getByRole("combobox", { name: text.language }).textContent).toBe("Français");

		fireEvent.click(screen.getByRole("combobox", { name: text.language }));
		fireEvent.click(screen.getByRole("option", { name: text.languageAutomatic }));
		fireEvent.click(screen.getByRole("button", { name: text.saveLanguage }));

		await waitFor(() => expect(reload).toHaveBeenCalled());
		expect(api.patch).toHaveBeenCalledWith("/me", { language: null });
	});
});
