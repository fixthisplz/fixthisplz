// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Status } from "../../src/shared/reports.js";
import { StatusTrack } from "../../src/ui/StatusTrack.js";

afterEach(cleanup);

const status = (key: string, position: number, isDone = false): Status => ({
	projectId: 1,
	key,
	label: key,
	color: "purple",
	position,
	isDone,
	isLocked: false,
	isResolved: false,
});
const STATUSES = [status("new", 0), status("seen", 1), status("confirmed", 2), status("fixed", 3, true)];

function Controlled({ busy = false, onChange }: { busy?: boolean; onChange: (status: string) => void }) {
	const [current, setCurrent] = useState("seen");
	return (
		<StatusTrack
			statuses={STATUSES}
			current={current}
			busy={busy}
			onChange={(next) => {
				setCurrent(next);
				onChange(next);
			}}
		/>
	);
}

describe("StatusTrack", () => {
	it("keeps the focus on the step chosen, which becomes the report's own", () => {
		const onChange = vi.fn();
		render(<Controlled onChange={onChange} />);
		const confirmed = screen.getByRole("button", { name: "confirmed" });
		confirmed.focus();
		fireEvent.click(confirmed);
		expect(onChange).toHaveBeenCalledWith("confirmed");
		expect(document.activeElement).toBe(confirmed);
		expect(confirmed.getAttribute("aria-current")).toBe("step");
		expect(confirmed.getAttribute("aria-disabled")).toBe("true");
		fireEvent.click(confirmed);
		expect(onChange).toHaveBeenCalledTimes(1);
	});

	it("keeps its steps focusable while a change saves, and ignores them", () => {
		const onChange = vi.fn();
		render(<Controlled busy onChange={onChange} />);
		const fixed = screen.getByRole("button", { name: "fixed" });
		expect(fixed.hasAttribute("disabled")).toBe(false);
		expect(fixed.getAttribute("aria-disabled")).toBe("true");
		fireEvent.click(fixed);
		expect(onChange).not.toHaveBeenCalled();
	});

	it("shows the steps as text without onChange", () => {
		render(<StatusTrack statuses={STATUSES} current="seen" busy={false} />);
		expect(screen.queryAllByRole("button")).toEqual([]);
		expect(screen.getByText("seen").getAttribute("aria-current")).toBe("step");
	});
});
