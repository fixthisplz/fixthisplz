// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Checkbox } from "../../src/ui/Checkbox.js";

afterEach(cleanup);

function Controlled({ onChange }: { onChange: (checked: boolean) => void }) {
	const [checked, setChecked] = useState(true);
	return (
		<Checkbox
			label="Mask sensitive data"
			hint="Values of listed parameters"
			checked={checked}
			onChange={(next) => {
				setChecked(next);
				onChange(next);
			}}
		/>
	);
}

describe("Checkbox", () => {
	it("is a checkbox named by its label, described by its hint", () => {
		render(<Controlled onChange={() => {}} />);

		const box = screen.getByRole("checkbox", { name: "Mask sensitive data" }) as HTMLInputElement;
		expect(box.checked).toBe(true);
		expect(document.getElementById(box.getAttribute("aria-describedby") ?? "")?.textContent).toBe(
			"Values of listed parameters",
		);
	});

	it("toggles from the keyboard (Space) and by a click on its label", () => {
		const onChange = vi.fn();
		render(<Controlled onChange={onChange} />);
		const box = screen.getByRole("checkbox") as HTMLInputElement;

		box.focus();
		fireEvent.keyDown(box, { key: " " });
		fireEvent.keyUp(box, { key: " " });
		fireEvent.click(box);
		expect(box.checked).toBe(false);
		fireEvent.click(screen.getByText("Mask sensitive data"));
		expect(box.checked).toBe(true);
		expect(onChange.mock.calls).toEqual([[false], [true]]);
	});

	it("does not change while disabled", () => {
		const onChange = vi.fn();
		render(<Checkbox label="Mask" checked disabled onChange={onChange} />);

		fireEvent.click(screen.getByRole("checkbox"));

		expect(onChange).not.toHaveBeenCalled();
	});
});
