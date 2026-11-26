// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { messages } from "../../src/ui/messages.js";
import { SearchSelect } from "../../src/ui/SearchSelect.js";

afterEach(cleanup);

const OPTIONS = [
	{ value: "1:normal", label: "Shop - Normal" },
	{ value: "1:high", label: "Shop - High" },
	{ value: "2:normal", label: "Garden - Normal" },
];

const options = () => screen.queryAllByRole("option").map((option) => option.textContent);
const active = (combobox: HTMLElement) =>
	document.getElementById(combobox.getAttribute("aria-activedescendant") ?? "")?.textContent;

function One({ initial, onChange }: { initial: string; onChange: (value: string) => void }) {
	const [value, setValue] = useState(initial);
	return (
		<SearchSelect
			label="Priority"
			placeholder="Any priority"
			options={OPTIONS}
			value={value}
			onChange={(next) => {
				setValue(next);
				onChange(next);
			}}
		/>
	);
}

function setup(initial = "") {
	const onChange = vi.fn();
	render(<One initial={initial} onChange={onChange} />);
	return { onChange, combobox: screen.getByRole("combobox", { name: "Priority" }) as HTMLInputElement };
}

describe("SearchSelect, one choice", () => {
	it("shows the chosen option's label, or the placeholder when none is chosen", () => {
		const { combobox } = setup();
		expect(combobox.value).toBe("");
		expect(combobox.placeholder).toBe("Any priority");
		cleanup();
		expect(setup("1:high").combobox.value).toBe("Shop - High");
	});

	it("opens on the chosen option, and filters by the typed text ignoring case and accents", () => {
		const { combobox, onChange } = setup("2:normal");
		fireEvent.keyDown(combobox, { key: "ArrowDown" });
		expect(options()).toEqual(["Shop - Normal", "Shop - High", "Garden - Normal"]);
		expect(active(combobox)).toBe("Garden - Normal");

		fireEvent.change(combobox, { target: { value: "HOP - hi" } });
		expect(options()).toEqual(["Shop - High"]);
		fireEvent.keyDown(combobox, { key: "Enter" });
		expect(onChange).toHaveBeenCalledWith("1:high");
		expect(combobox.value).toBe("Shop - High");
	});

	it("says when nothing matches the typed text", () => {
		const { combobox } = setup();
		fireEvent.change(combobox, { target: { value: "zzz" } });
		expect(screen.getByRole("status").textContent).toBe(messages.picker.nothingMatches("zzz"));
	});

	it("puts the choice back when the focus leaves without a pick", () => {
		const { combobox, onChange } = setup("1:normal");
		fireEvent.change(combobox, { target: { value: "gar" } });
		fireEvent.blur(combobox);
		expect(combobox.value).toBe("Shop - Normal");
		expect(onChange).not.toHaveBeenCalled();
	});

	it("cannot be opened while disabled", () => {
		render(<SearchSelect label="Assign" options={OPTIONS} value="" onChange={vi.fn()} disabled />);
		const combobox = screen.getByRole("combobox", { name: "Assign" }) as HTMLInputElement;
		expect(combobox.disabled).toBe(true);
	});
});

describe("SearchSelect, several choices", () => {
	it("offers the options not chosen yet, picks one and clears the text", () => {
		const onPick = vi.fn();
		render(
			<SearchSelect
				label="Status"
				placeholder="Any status"
				options={OPTIONS}
				excluded={["1:normal"]}
				allChosen="Every status is chosen"
				onPick={onPick}
			/>,
		);
		const combobox = screen.getByRole("combobox", { name: "Status" }) as HTMLInputElement;
		fireEvent.change(combobox, { target: { value: "normal" } });
		expect(options()).toEqual(["Garden - Normal"]);
		fireEvent.click(screen.getByRole("option", { name: "Garden - Normal" }));
		expect(onPick).toHaveBeenCalledWith("2:normal");
		expect(combobox.value).toBe("");
	});

	it("turns read-only once every option is chosen", () => {
		render(
			<SearchSelect
				label="Status"
				options={OPTIONS}
				excluded={OPTIONS.map(({ value }) => value)}
				allChosen="Every status is chosen"
				onPick={vi.fn()}
			/>,
		);
		const combobox = screen.getByRole("combobox", { name: "Status" }) as HTMLInputElement;
		expect(combobox.readOnly).toBe(true);
		expect(combobox.placeholder).toBe("Every status is chosen");
	});
});
