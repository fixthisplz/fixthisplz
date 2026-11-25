// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { DateRange } from "../../src/ui/DateRange.js";
import { messages } from "../../src/ui/messages.js";

// Transforming react-aria takes longer than findBy waits; lazy() still suspends on its first render.
beforeAll(() => import("../../src/ui/DateField.js"));
afterEach(cleanup);

const LABELS = { label: "Received", fromLabel: "Received from", toLabel: "Received until" };

describe("DateRange", () => {
	it("holds the place of both fields while they load, then shows them named by their own labels", async () => {
		const { container } = render(<DateRange {...LABELS} from="2026-11-03" to={null} onChange={() => {}} />);
		expect(container.querySelectorAll(".date-range .date-group")).toHaveLength(2);
		expect(screen.queryByRole("spinbutton")).toBeNull();
		expect(await screen.findByRole("group", { name: "Received from" })).not.toBeNull();
		expect(screen.getByRole("group", { name: "Received until" })).not.toBeNull();
		expect(container.querySelectorAll(".date-range .date-group")).toHaveLength(2);
	});

	it("shows one caption for the pair, hidden from screen readers since each field is named in full", async () => {
		const { container } = render(<DateRange {...LABELS} from={null} to={null} onChange={() => {}} />);
		await screen.findByRole("group", { name: "Received from" });
		const caption = container.querySelector(".date-range > .filter-label");
		expect(caption?.textContent).toBe("Received");
		expect(caption?.getAttribute("aria-hidden")).toBe("true");
	});

	it("gives the whole range when either day changes", async () => {
		const onChange = vi.fn();
		render(<DateRange {...LABELS} from="2026-11-03" to="2026-11-20" onChange={onChange} />);
		await screen.findByRole("group", { name: "Received from" });
		fireEvent.click(screen.getByRole("button", { name: messages.dateField.clear("Received until") }));
		expect(onChange).toHaveBeenLastCalledWith({ from: "2026-11-03", to: null });
		fireEvent.click(screen.getByRole("button", { name: messages.dateField.clear("Received from") }));
		expect(onChange).toHaveBeenLastCalledWith({ from: null, to: "2026-11-20" });
	});
});
