// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Select } from "../../src/ui/Select.js";

const OPTIONS = [
	{ value: "newest", label: "Newest first" },
	{ value: "oldest", label: "Oldest first" },
	{ value: "priority", label: "Highest priority first" },
];

afterEach(cleanup);

function Controlled({ onChange }: { onChange: (value: string) => void }) {
	const [value, setValue] = useState("newest");
	return (
		<Select
			label="Order"
			value={value}
			options={OPTIONS}
			onChange={(next) => {
				setValue(next);
				onChange(next);
			}}
		/>
	);
}

function setup() {
	const onChange = vi.fn();
	render(<Controlled onChange={onChange} />);
	const combobox = screen.getByRole("combobox", { name: "Order" });
	const listbox = () => screen.queryByRole("listbox");
	const active = () => document.getElementById(combobox.getAttribute("aria-activedescendant") ?? "")?.textContent;
	return { onChange, combobox, listbox, active };
}

describe("Select", () => {
	it("shows the chosen option, named by its label, closed", () => {
		const { combobox, listbox } = setup();
		expect(combobox.textContent).toContain("Newest first");
		expect(combobox.getAttribute("aria-expanded")).toBe("false");
		expect(listbox()).toBeNull();
	});

	it("opens on Down on the chosen option, moves with the arrows, Home and End, and picks with Enter", () => {
		const { combobox, listbox, active, onChange } = setup();
		combobox.focus();
		fireEvent.keyDown(combobox, { key: "ArrowDown" });
		expect(combobox.getAttribute("aria-expanded")).toBe("true");
		expect(listbox()).not.toBeNull();
		expect(active()).toBe("Newest first");
		fireEvent.keyDown(combobox, { key: "ArrowDown" });
		expect(active()).toBe("Oldest first");
		fireEvent.keyDown(combobox, { key: "End" });
		expect(active()).toBe("Highest priority first");
		fireEvent.keyDown(combobox, { key: "ArrowDown" });
		expect(active()).toBe("Highest priority first");
		fireEvent.keyDown(combobox, { key: "Home" });
		fireEvent.keyDown(combobox, { key: "ArrowDown" });
		fireEvent.keyDown(combobox, { key: "Enter" });
		expect(onChange).toHaveBeenCalledWith("oldest");
		expect(combobox.textContent).toContain("Oldest first");
		expect(listbox()).toBeNull();
		expect(document.activeElement).toBe(combobox);
	});

	it("picks with Space", () => {
		const { combobox, onChange } = setup();
		fireEvent.keyDown(combobox, { key: " " });
		fireEvent.keyDown(combobox, { key: "ArrowUp" });
		fireEvent.keyDown(combobox, { key: "ArrowDown" });
		fireEvent.keyDown(combobox, { key: " " });
		expect(onChange).toHaveBeenCalledWith("oldest");
	});

	it("closes with Escape without changing the value, and keeps the key from a dialog around it", () => {
		const { combobox, listbox, onChange } = setup();
		fireEvent.keyDown(combobox, { key: "ArrowDown" });
		fireEvent.keyDown(combobox, { key: "ArrowDown" });
		const notCancelled = fireEvent.keyDown(combobox, { key: "Escape" });
		expect(notCancelled).toBe(false);
		expect(listbox()).toBeNull();
		expect(onChange).not.toHaveBeenCalled();
		expect(combobox.textContent).toContain("Newest first");
	});

	it("moves to the option starting with the typed letters, opening the list", () => {
		const { combobox, active } = setup();
		fireEvent.keyDown(combobox, { key: "h" });
		expect(combobox.getAttribute("aria-expanded")).toBe("true");
		expect(active()).toBe("Highest priority first");
		fireEvent.keyDown(combobox, { key: "o" });
		expect(active()).toBe("Highest priority first");
	});

	it("picks the option clicked and closes when the focus leaves", () => {
		const { combobox, listbox, onChange } = setup();
		fireEvent.click(combobox);
		fireEvent.click(screen.getByRole("option", { name: "Highest priority first" }));
		expect(onChange).toHaveBeenCalledWith("priority");
		fireEvent.click(combobox);
		fireEvent.blur(combobox);
		expect(listbox()).toBeNull();
	});

	it("takes the focus on a click, so leaving it closes the list where a click does not focus a button (Safari)", () => {
		const { combobox, listbox } = setup();
		fireEvent.click(combobox);
		expect(document.activeElement).toBe(combobox);
		fireEvent.blur(combobox);
		expect(listbox()).toBeNull();
	});

	it("scrolls the active option into view as it moves", () => {
		const scrolled = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
		const { combobox, active } = setup();
		fireEvent.keyDown(combobox, { key: "ArrowDown" });
		fireEvent.keyDown(combobox, { key: "End" });
		expect(active()).toBe("Highest priority first");
		expect(scrolled.mock.contexts.at(-1)).toBe(screen.getByRole("option", { name: "Highest priority first" }));
		expect(scrolled).toHaveBeenLastCalledWith({ block: "nearest" });
		scrolled.mockRestore();
	});

	it("can hide its label from sight only", () => {
		render(
			<Select
				label="Priority"
				hideLabel
				value=""
				options={[{ value: "", label: "Any priority" }]}
				onChange={() => {}}
			/>,
		);
		const combobox = screen.getByRole("combobox", { name: "Priority" });
		expect(document.querySelector(`label[for="${combobox.id}"]`)?.className).toBe("sr");
	});
});
