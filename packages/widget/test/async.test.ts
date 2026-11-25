import assert from "node:assert/strict";
import { test, vi } from "vitest";
import { timeoutSignal, withTimeout } from "../src/lib/async.js";

test("withTimeout lets a fast promise through and rejects with the given error after the deadline", async () => {
	assert.equal(await withTimeout(Promise.resolve("fast"), 50, () => new Error("late")), "fast");
	await assert.rejects(
		withTimeout(new Promise(() => {}), 10, () => new Error("late")),
		/late/,
	);
});

test("timeoutSignal aborts with a TimeoutError after the delay, not before", () => {
	vi.useFakeTimers();
	try {
		const signal = timeoutSignal(100);
		vi.advanceTimersByTime(99);
		assert.equal(signal.aborted, false);
		vi.advanceTimersByTime(1);
		assert.equal(signal.aborted, true);
		assert.equal((signal.reason as DOMException).name, "TimeoutError");
	} finally {
		vi.useRealTimers();
	}
});
