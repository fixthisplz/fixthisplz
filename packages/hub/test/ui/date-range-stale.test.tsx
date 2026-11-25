// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { DateRange } from "../../src/ui/DateRange.js";
import { messages } from "../../src/ui/messages.js";

// The hub was upgraded while this tab stayed open: the fields' chunk is gone.
vi.mock("../../src/ui/DateField.js", () => {
	throw new Error("Failed to fetch dynamically imported module");
});
afterEach(cleanup);

it("offers to reload the page instead of breaking the screen when the fields cannot load", async () => {
	const reload = vi.fn();
	vi.stubGlobal("location", { ...window.location, reload });
	render(
		<DateRange
			label="Received"
			fromLabel="Received from"
			toLabel="Received until"
			from={null}
			to={null}
			onChange={() => {}}
		/>,
	);

	fireEvent.click(await screen.findByRole("button", { name: messages.dateRange.stale }));

	expect(reload).toHaveBeenCalledOnce();
	vi.unstubAllGlobals();
});
