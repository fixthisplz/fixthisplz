// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DateField } from "../../src/ui/DateField.js";
import { messages } from "../../src/ui/messages.js";

afterEach(cleanup);

function Controlled() {
	const [value, setValue] = useState<string | null>("2026-11-03");
	return <DateField label="Received from" value={value} onChange={setValue} />;
}

describe("DateField", () => {
	it("shows the day in segments named by the label, with a calendar button and a clear button", () => {
		render(<DateField label="Received from" value="2026-11-03" onChange={() => {}} />);
		const group = screen.getByRole("group", { name: "Received from" });
		const segments = screen.getAllByRole("spinbutton").map((segment) => segment.textContent);
		expect(segments).toEqual(["11", "3", "2026"]);
		expect(group.querySelector("button[aria-label]")).not.toBeNull();
		expect(screen.getByRole("button", { name: messages.dateField.clear("Received from") })).not.toBeNull();
	});

	it("gives the day as YYYY-MM-DD when a segment changes, and null when cleared", () => {
		const onChange = vi.fn();
		render(<DateField label="Received from" value="2026-11-03" onChange={onChange} />);
		const [, day] = screen.getAllByRole("spinbutton");
		if (!day) throw new Error("no day segment");
		fireEvent.keyDown(day, { key: "ArrowUp" });
		expect(onChange).toHaveBeenLastCalledWith("2026-11-04");
		fireEvent.click(screen.getByRole("button", { name: messages.dateField.clear("Received from") }));
		expect(onChange).toHaveBeenLastCalledWith(null);
	});

	it("moves the focus to the first segment once cleared, not to the page", () => {
		render(<Controlled />);
		const clear = screen.getByRole("button", { name: messages.dateField.clear("Received from") });
		clear.focus();
		fireEvent.click(clear);
		const [first] = screen.getAllByRole("spinbutton");
		expect(first?.textContent).toBe("mm");
		expect(document.activeElement).toBe(first);
	});

	it("lets Enter and Space reach the clear button, which the field's group would cancel", () => {
		render(<DateField label="Received from" value="2026-11-03" onChange={() => {}} />);
		const clear = screen.getByRole("button", { name: messages.dateField.clear("Received from") });
		expect(fireEvent.keyDown(clear, { key: "Enter" })).toBe(true);
		expect(fireEvent.keyDown(clear, { key: " " })).toBe(true);
	});

	it("keeps a hidden label for screen readers only", () => {
		render(<DateField label="Received from" hideLabel value={null} onChange={() => {}} />);
		expect(screen.getByRole("group", { name: "Received from" })).not.toBeNull();
		expect(screen.getByText("Received from").className).toContain("sr");
	});

	it("has no clear button without a day", () => {
		render(<DateField label="Received until" value={null} onChange={() => {}} />);
		expect(screen.queryByRole("button", { name: messages.dateField.clear("Received until") })).toBeNull();
	});
});
