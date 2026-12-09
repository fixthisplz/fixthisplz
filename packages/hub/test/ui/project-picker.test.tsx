// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Project } from "../../src/shared/projects.js";
import { ProjectPicker } from "../../src/ui/ProjectPicker.js";

afterEach(cleanup);

const project = (id: number, name: string): Project => ({
	id,
	name,
	color: "purple",
	createdAt: "2026-11-24T10:00:00.000Z",
	archivedAt: null,
	rights: { reports: "write", settings: "read", notifications: "none" },
	key: null,
	masking: null,
	widgetDisplay: null,
});
const PROJECTS = [project(1, "Boulangerie Martin"), project(2, "Café Léon"), project(3, "Atelier Nord")];

const options = () => screen.queryAllByRole("option").map((option) => option.textContent);
const active = (combobox: HTMLElement) =>
	document.getElementById(combobox.getAttribute("aria-activedescendant") ?? "")?.textContent;

function Controlled({ initial, onChange }: { initial: number | null; onChange: (value: number | null) => void }) {
	const [value, setValue] = useState(initial);
	return (
		<ProjectPicker
			label="Project"
			projects={PROJECTS}
			value={value}
			allLabel="All projects"
			onChange={(next) => {
				setValue(next);
				onChange(next);
			}}
		/>
	);
}

describe("ProjectPicker, one project or all", () => {
	function setup(initial: number | null = null) {
		const onChange = vi.fn();
		render(<Controlled initial={initial} onChange={onChange} />);
		return { onChange, combobox: screen.getByRole("combobox", { name: "Project" }) as HTMLInputElement };
	}

	it("shows the choice in the field: all projects, or the chosen one", () => {
		expect(setup().combobox.value).toBe("All projects");
		cleanup();
		expect(setup(2).combobox.value).toBe("Café Léon");
	});

	it("offers All projects first, then every project, from the current choice", () => {
		const { combobox } = setup(2);
		fireEvent.keyDown(combobox, { key: "ArrowDown" });
		expect(options()).toEqual(["All projects", "Boulangerie Martin", "Café Léon", "Atelier Nord"]);
		expect(active(combobox)).toBe("Café Léon");
	});

	it("filters by the typed text and picks with Enter, the field showing the pick", () => {
		const { combobox, onChange } = setup();
		fireEvent.change(combobox, { target: { value: "leon" } });
		expect(options()).toEqual(["Café Léon"]);
		fireEvent.keyDown(combobox, { key: "Enter" });
		expect(onChange).toHaveBeenCalledWith(2);
		expect(combobox.value).toBe("Café Léon");
		expect(screen.queryAllByRole("option")).toEqual([]);
	});

	it("goes back to every project with All projects", () => {
		const { combobox, onChange } = setup(2);
		fireEvent.keyDown(combobox, { key: "ArrowDown" });
		fireEvent.keyDown(combobox, { key: "ArrowUp" });
		fireEvent.keyDown(combobox, { key: "ArrowUp" });
		fireEvent.keyDown(combobox, { key: "Enter" });
		expect(onChange).toHaveBeenCalledWith(null);
		expect(combobox.value).toBe("All projects");
	});

	it("closes, then puts the choice back, with Escape, and does so when the focus leaves", () => {
		const { combobox, onChange } = setup(1);
		fireEvent.change(combobox, { target: { value: "caf" } });
		fireEvent.keyDown(combobox, { key: "Escape" });
		expect(screen.queryAllByRole("option")).toEqual([]);
		expect(combobox.value).toBe("caf");
		fireEvent.keyDown(combobox, { key: "Escape" });
		expect(combobox.value).toBe("Boulangerie Martin");
		fireEvent.change(combobox, { target: { value: "nord" } });
		fireEvent.blur(combobox);
		expect(combobox.value).toBe("Boulangerie Martin");
		expect(onChange).not.toHaveBeenCalled();
	});

	it("scrolls the active option into view, on opening and as it moves", () => {
		const scrolled = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
		const { combobox } = setup(3);
		fireEvent.keyDown(combobox, { key: "ArrowDown" });
		expect(scrolled.mock.contexts.at(-1)).toBe(screen.getByRole("option", { name: "Atelier Nord" }));
		fireEvent.keyDown(combobox, { key: "ArrowDown" });
		expect(scrolled.mock.contexts.at(-1)).toBe(screen.getByRole("option", { name: "All projects" }));
		expect(scrolled).toHaveBeenLastCalledWith({ block: "nearest" });
		scrolled.mockRestore();
	});

	it("picks the option clicked", () => {
		const { combobox, onChange } = setup();
		fireEvent.click(combobox);
		fireEvent.click(screen.getByRole("option", { name: "Atelier Nord" }));
		expect(onChange).toHaveBeenCalledWith(3);
	});
});

describe("ProjectPicker, several projects", () => {
	it("offers the projects not chosen yet, picks one and clears the text", () => {
		const onPick = vi.fn();
		render(<ProjectPicker label="Add a project" projects={PROJECTS} excluded={[1]} onPick={onPick} />);
		const combobox = screen.getByRole("combobox", { name: "Add a project" }) as HTMLInputElement;
		fireEvent.keyDown(combobox, { key: "ArrowDown" });
		expect(options()).toEqual(["Café Léon", "Atelier Nord"]);
		fireEvent.keyDown(combobox, { key: "ArrowDown" });
		fireEvent.keyDown(combobox, { key: "Enter" });
		expect(onPick).toHaveBeenCalledWith(3);
		expect(combobox.value).toBe("");
	});
});
