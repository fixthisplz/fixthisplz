// @vitest-environment happy-dom
import { DEFAULT_APPEARANCE, DEFAULT_DISPLAY } from "@fixthisplz/schema";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project } from "../../src/shared/projects.js";
import {
	effectiveWidgetDisplay,
	mergeWidgetDisplay,
	type StoredWidgetDisplay,
	type WidgetDisplayPatch,
} from "../../src/shared/widget-display.js";
import { api } from "../../src/ui/api.js";
import { messages } from "../../src/ui/messages.js";
import { WidgetDisplaySection } from "../../src/ui/pages/project/WidgetDisplaySection.js";
import { useProject } from "../../src/ui/project-queries.js";
import { queryKeys } from "../../src/ui/query-client.js";

// A PATCH answers the project with the change merged, as the hub does; the origins are those of `ORIGINS`.
vi.mock("../../src/ui/api.js", async (original) => ({
	...(await original()),
	api: { get: vi.fn(), patch: vi.fn() },
}));

const text = messages.projects;
const names = text.widgetFields;
const ORIGINS = ["https://shop.example", "https://staging.shop.example"];
const PROJECT: Project = {
	id: 4,
	name: "Shop",
	color: "purple",
	createdAt: "2026-11-24T10:00:00.000Z",
	archivedAt: null,
	rights: { reports: "write", settings: "write", notifications: "none" },
	key: null,
	masking: { enabled: true, keys: [] },
	widgetDisplay: effectiveWidgetDisplay(null),
};

let stored: StoredWidgetDisplay | null = null;

beforeEach(() => {
	stored = null;
	vi.mocked(api.get).mockReset();
	vi.mocked(api.get).mockImplementation(async (path) =>
		path.endsWith("/origins") ? { origins: ORIGINS } : new Promise<never>(() => {}),
	);
	vi.mocked(api.patch).mockReset();
	vi.mocked(api.patch).mockImplementation(async (_path, body) => {
		stored = mergeWidgetDisplay(stored, (body as { widgetDisplay: WidgetDisplayPatch }).widgetDisplay);
		return { ...PROJECT, widgetDisplay: effectiveWidgetDisplay(stored) };
	});
});
afterEach(cleanup);

function Harness({ canEdit }: { canEdit: boolean }) {
	const project = useProject(PROJECT.id).data;
	return project?.widgetDisplay ? (
		<WidgetDisplaySection projectId={project.id} widgetDisplay={project.widgetDisplay} canEdit={canEdit} />
	) : null;
}

function setup({ initial = null, canEdit = true }: { initial?: StoredWidgetDisplay | null; canEdit?: boolean } = {}) {
	stored = initial;
	const client = new QueryClient();
	client.setQueryData(queryKeys.project(PROJECT.id), { ...PROJECT, widgetDisplay: effectiveWidgetDisplay(initial) });
	render(
		<QueryClientProvider client={client}>
			<Harness canEdit={canEdit} />
		</QueryClientProvider>,
	);
}

const sent = () =>
	vi.mocked(api.patch).mock.calls.map(([, body]) => (body as { widgetDisplay: unknown }).widgetDisplay);
const radio = (name: string) => screen.getByRole("radio", { name: new RegExp(`^${name}`) }) as HTMLInputElement;
const field = (name: string) => screen.getByLabelText(name, { selector: "input" }) as HTMLInputElement;
const spin = (name: string) => screen.getByRole("spinbutton", { name }) as HTMLInputElement;
const restoreOf = (name: string) =>
	screen.queryByRole("button", { name: messages.deliverySettings.restoreLabel(name) });
const preview = () => screen.getByRole("figure", { name: new RegExp(`^${text.preview}`) });
const previewButton = () => preview().querySelector<HTMLElement>(".preview-button");

/** Types a value and leaves the field, which saves it. */
function typeAndLeave(input: HTMLInputElement, value: string) {
	fireEvent.change(input, { target: { value } });
	fireEvent.blur(input);
}

describe("WidgetDisplaySection", () => {
	it("shows the defaults: always shown, no reveal duration, no restore button", () => {
		setup();

		expect(radio(text.modes.always.label).checked).toBe(true);
		expect(screen.queryByRole("spinbutton", { name: names.revealDays })).toBeNull();
		expect(field(names.linkName).value).toBe(DEFAULT_DISPLAY.linkName);
		expect(screen.queryAllByRole("button", { name: /^Restore the default/ })).toEqual([]);
	});

	it("switches the mode at once, showing the reveal duration only for reveal, and saves the duration typed", async () => {
		setup();

		fireEvent.click(radio(text.modes.reveal.label));
		await waitFor(() => expect(sent()).toEqual([{ display: { mode: "reveal" } }]));
		typeAndLeave(spin(names.revealDays), "14");
		await waitFor(() => expect(sent()).toContainEqual({ display: { revealDays: 14 } }));
		expect(await screen.findByText(text.saved)).not.toBeNull();
		fireEvent.click(radio(text.modes.hidden.label));

		await waitFor(() => expect(screen.queryByRole("spinbutton", { name: names.revealDays })).toBeNull());
		expect(sent().at(-1)).toEqual({ display: { mode: "hidden" } });
	});

	it("refuses a reveal duration out of its bounds, sending nothing", async () => {
		setup({ initial: { display: { mode: "reveal" } } });

		typeAndLeave(spin(names.revealDays), "400");

		expect(await screen.findByText(text.outOfBounds(names.revealDays, 1, 365))).not.toBeNull();
		expect(api.patch).not.toHaveBeenCalled();
	});

	it("lists a review link per allowed site with the link name, each with its copy button", async () => {
		setup({ initial: { display: { linkName: "review" } } });

		const list = await screen.findByRole("list", { name: text.reviewLinks });

		expect(
			within(list)
				.getAllByRole("listitem")
				.map((item) => item.querySelector(".mono")?.textContent),
		).toEqual(["https://shop.example/?review", "https://staging.shop.example/?review"]);
		expect(screen.getByRole("button", { name: text.copyReviewLink("https://staging.shop.example") })).not.toBeNull();
		expect(screen.getByText(text.reviewLinksHint)).not.toBeNull();
	});

	it("says where to add a site when the project has none", async () => {
		vi.mocked(api.get).mockResolvedValue({ origins: [] });
		setup();

		expect(await screen.findByText(text.reviewLinksEmpty)).not.toBeNull();
	});

	it("saves a review link name, lowercased, and refuses an invalid one with a message on the field", async () => {
		setup();

		typeAndLeave(field(names.linkName), "bad name");
		expect(field(names.linkName).getAttribute("aria-invalid")).toBe("true");
		expect(screen.getByText(text.linkNameInvalid)).not.toBeNull();
		expect(api.patch).not.toHaveBeenCalled();

		typeAndLeave(field(names.linkName), "Review-1");
		await waitFor(() => expect(sent()).toEqual([{ display: { linkName: "review-1" } }]));
		expect(field(names.linkName).getAttribute("aria-invalid")).toBe("false");
	});

	it("restores each changed value to its default with null, offered only while it differs", async () => {
		setup({
			initial: {
				display: { linkName: "review" },
				appearance: { position: "top-left", buttonSize: 60, accentColor: "#00AA00", theme: "dark" },
			},
		});

		for (const name of [names.linkName, names.position, names.buttonSize, names.accentColor, names.theme]) {
			fireEvent.click(restoreOf(name) as HTMLElement);
		}

		await waitFor(() => expect(stored).toBeNull());
		expect(sent()).toEqual([
			{ display: { linkName: null } },
			{ appearance: { position: null } },
			{ appearance: { buttonSize: null } },
			{ appearance: { accentColor: null } },
			{ appearance: { theme: null } },
		]);
		expect(screen.queryAllByRole("button", { name: /^Restore the default/ })).toEqual([]);
		expect(spin(names.buttonSize).value).toBe(String(DEFAULT_APPEARANCE.buttonSize));
	});

	it("saves a colour typed as #rrggbb, uppercased, and refuses another code with a message", async () => {
		setup();
		const code = field(names.buttonColor);

		typeAndLeave(code, "#12345");
		expect(code.getAttribute("aria-invalid")).toBe("true");
		expect(screen.getByText(messages.hexColor.invalid)).not.toBeNull();
		expect(api.patch).not.toHaveBeenCalled();

		fireEvent.change(code, { target: { value: "#00aa55" } });
		fireEvent.keyDown(code, { key: "Enter" });
		await waitFor(() => expect(sent()).toEqual([{ appearance: { buttonColor: "#00AA55" } }]));
		expect(code.value).toBe("#00AA55");
		expect(screen.queryByText(messages.hexColor.invalid)).toBeNull();
	});

	it("saves a colour chosen with the picker once it closes", async () => {
		setup();
		const picker = screen.getByLabelText(messages.hexColor.pick(names.accentColor)) as HTMLInputElement;

		fireEvent.input(picker, { target: { value: "#ff8800" } });
		expect(api.patch).not.toHaveBeenCalled();
		fireEvent.change(picker, { target: { value: "#ff8800" } });

		await waitFor(() => expect(sent()).toEqual([{ appearance: { accentColor: "#FF8800" } }]));
	});

	it("draws the preview from the values: the button's place, size, colour and icon, the accent and radius", async () => {
		setup({
			initial: {
				appearance: { position: "top-left", buttonSize: 60, buttonColor: "#FFEE00", accentColor: "#003366", radius: 0 },
			},
		});

		const button = previewButton();
		expect(button?.dataset.position).toBe("top-left");
		expect(button?.style.width).toBe("60px");
		// A light button gets a black icon, a dark accent white text.
		expect(button?.style.color).toMatch(/^(#000000|rgb\(0, 0, 0\))$/);
		const primary = preview().querySelectorAll<HTMLElement>(".preview-btn.primary");
		expect([...primary].map((item) => item.style.color)).toEqual(
			expect.arrayContaining([expect.stringMatching(/^(#ffffff|rgb\(255, 255, 255\))$/)]),
		);
		expect(preview().querySelector<HTMLElement>(".preview-dialog")?.style.borderRadius).toBe("0px");

		fireEvent.click(radio(text.icons.flag));
		fireEvent.click(radio(text.themes.light));
		await waitFor(() =>
			expect(preview().querySelector('[data-palette="dark"]')?.hasAttribute("data-unused")).toBe(true),
		);
		expect(previewButton()?.querySelectorAll("path")).toHaveLength(2);
	});

	it("is read-only without settings: write: every field disabled, no restore, the links still copyable", async () => {
		setup({ initial: { display: { mode: "reveal" }, appearance: { buttonSize: 60 } }, canEdit: false });

		for (const input of screen.getAllByRole("radio")) expect((input as HTMLInputElement).disabled).toBe(true);
		for (const input of screen.getAllByRole("spinbutton")) expect((input as HTMLInputElement).disabled).toBe(true);
		expect(field(names.label).disabled).toBe(true);
		expect(field(names.buttonColor).disabled).toBe(true);
		expect(screen.getByRole("combobox", { name: names.position }).hasAttribute("disabled")).toBe(true);
		expect(screen.queryAllByRole("button", { name: /^Restore the default/ })).toEqual([]);
		expect(await screen.findByRole("button", { name: text.copyReviewLink("https://shop.example") })).not.toBeNull();
	});

	it("shows a failed save", async () => {
		vi.mocked(api.patch).mockRejectedValue(new Error("offline"));
		setup();

		fireEvent.click(radio(text.modes.hidden.label));

		expect(await screen.findByText(messages.errors.unexpected)).not.toBeNull();
		expect(radio(text.modes.always.label).checked).toBe(true);
	});
});
