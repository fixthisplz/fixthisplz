// @vitest-environment happy-dom
import { DEFAULT_MASKED_PARAMS, type MaskingSettings } from "@fixthisplz/schema";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project } from "../../src/shared/projects.js";
import { api } from "../../src/ui/api.js";
import { messages } from "../../src/ui/messages.js";
import { MaskingSection } from "../../src/ui/pages/project/MaskingSection.js";
import { useProject } from "../../src/ui/project-queries.js";
import { queryKeys } from "../../src/ui/query-client.js";

// A PATCH answers the project with the masking it was sent, as the hub does; reads stay pending (the cache serves).
vi.mock("../../src/ui/api.js", async (original) => ({
	...(await original()),
	api: { get: vi.fn(() => new Promise<never>(() => {})), patch: vi.fn() },
}));

const text = messages.projects;
const PROJECT: Project = {
	id: 4,
	name: "Shop",
	color: "purple",
	createdAt: "2026-11-24T10:00:00.000Z",
	archivedAt: null,
	rights: { reports: "write", settings: "write", notifications: "none" },
	key: {
		publicKey: "pk_abc",
		endpoint: "https://hub/api/v1/projects/pk_abc/reports",
		settingsUrl: "https://hub/api/v1/projects/pk_abc/widget-settings",
		widgetUrl: "https://hub/widget.js",
		previousKeyExpiresAt: null,
	},
	masking: { enabled: true, keys: ["token", "ticket"] },
	widgetDisplay: null,
};

beforeEach(() => {
	vi.mocked(api.patch).mockReset();
	vi.mocked(api.patch).mockImplementation(async (_path, body) => ({
		...PROJECT,
		masking: (body as { masking: MaskingSettings }).masking,
	}));
});
afterEach(cleanup);

function Harness({ canEdit }: { canEdit: boolean }) {
	const project = useProject(PROJECT.id).data;
	return project?.masking ? (
		<MaskingSection projectId={project.id} masking={project.masking} canEdit={canEdit} />
	) : null;
}

function setup({
	masking = PROJECT.masking,
	canEdit = true,
}: {
	masking?: MaskingSettings | null;
	canEdit?: boolean;
} = {}) {
	const client = new QueryClient();
	client.setQueryData(queryKeys.project(PROJECT.id), { ...PROJECT, masking });
	render(
		<QueryClientProvider client={client}>
			<Harness canEdit={canEdit} />
		</QueryClientProvider>,
	);
	return { box: screen.getByRole("checkbox", { name: text.maskingToggle }) as HTMLInputElement };
}

const words = () =>
	within(screen.getByRole("list", { name: text.maskedParamsLabel }))
		.getAllByRole("listitem")
		.map((item) => item.firstChild?.textContent);
const field = () => screen.getByRole("textbox", { name: text.maskedParam }) as HTMLInputElement;
const sent = () => vi.mocked(api.patch).mock.calls.map(([path, body]) => [path, body]);

describe("MaskingSection", () => {
	it("shows the setting: checked, with its words", () => {
		const { box } = setup();

		expect(box.checked).toBe(true);
		expect(words()).toEqual(["token", "ticket"]);
	});

	it("turns masking off: the list goes, a warning says nothing is masked, the change is saved", async () => {
		const { box } = setup();

		fireEvent.click(box);

		expect(await screen.findByText(text.maskingOff)).not.toBeNull();
		expect(screen.queryByRole("list", { name: text.maskedParamsLabel })).toBeNull();
		expect(sent()).toEqual([[`/projects/${PROJECT.id}`, { masking: { enabled: false, keys: ["token", "ticket"] } }]]);
		expect(await screen.findByText(text.saved)).not.toBeNull();
		fireEvent.click(box);
		await waitFor(() => expect(words()).toEqual(["token", "ticket"]));
	});

	it("adds a word with Enter, normalised, and empties the field", async () => {
		setup();

		fireEvent.change(field(), { target: { value: " Order_ID " } });
		fireEvent.submit(field());

		await waitFor(() =>
			expect(sent()).toEqual([
				[`/projects/${PROJECT.id}`, { masking: { enabled: true, keys: ["token", "ticket", "order_id"] } }],
			]),
		);
		await waitFor(() => expect(words()).toEqual(["token", "ticket", "order_id"]));
		expect(field().value).toBe("");
	});

	it.each([
		["a b", text.maskedParamInvalid],
		["", text.maskedParamInvalid],
		["TOKEN", text.maskedParamExists],
	])("refuses %j with a message on the field, sending nothing", (value, message) => {
		setup();

		fireEvent.change(field(), { target: { value } });
		fireEvent.click(screen.getByRole("button", { name: text.addMaskedParam }));

		expect(field().getAttribute("aria-invalid")).toBe("true");
		expect(document.getElementById(field().getAttribute("aria-describedby") ?? "")?.textContent).toBe(message);
		expect(
			document.getElementById(field().getAttribute("aria-describedby") ?? "")?.closest('[role="alert"]'),
		).not.toBeNull();
		expect(api.patch).not.toHaveBeenCalled();
	});

	it("removes a word, then puts the focus on the field", async () => {
		setup();

		fireEvent.click(screen.getByRole("button", { name: text.removeMaskedParam("token") }));

		await waitFor(() =>
			expect(sent()).toEqual([[`/projects/${PROJECT.id}`, { masking: { enabled: true, keys: ["ticket"] } }]]),
		);
		await waitFor(() => expect(words()).toEqual(["ticket"]));
		expect(document.activeElement).toBe(field());
	});

	it("restores the suggested list, offered only when the words differ from it", async () => {
		setup();

		fireEvent.click(screen.getByRole("button", { name: text.restoreMaskedParams }));

		await waitFor(() =>
			expect(sent()).toEqual([
				[`/projects/${PROJECT.id}`, { masking: { enabled: true, keys: [...DEFAULT_MASKED_PARAMS] } }],
			]),
		);
		await waitFor(() => expect(words()).toEqual([...DEFAULT_MASKED_PARAMS]));
		expect(screen.queryByRole("button", { name: text.restoreMaskedParams })).toBeNull();
	});

	it("shows a change at once while it saves, and ignores another one meanwhile", async () => {
		vi.mocked(api.patch).mockImplementation(() => new Promise<never>(() => {}));
		const { box } = setup();

		fireEvent.click(box);
		await waitFor(() => expect(api.patch).toHaveBeenCalledTimes(1));
		expect(box.checked).toBe(false);
		fireEvent.click(box);

		expect(box.checked).toBe(false);
		expect(api.patch).toHaveBeenCalledTimes(1);
	});

	it("shows a failed save", async () => {
		vi.mocked(api.patch).mockRejectedValue(new Error("offline"));
		const { box } = setup();

		fireEvent.click(box);

		expect(await screen.findByText(messages.errors.unexpected)).not.toBeNull();
		expect(box.checked).toBe(true);
	});

	it("is read-only without settings: write: no buttons, no field, the box disabled", () => {
		const { box } = setup({ canEdit: false });

		expect(box.disabled).toBe(true);
		expect(words()).toEqual(["token", "ticket"]);
		expect(screen.queryAllByRole("button")).toEqual([]);
		expect(screen.queryByRole("textbox")).toBeNull();
	});
});
