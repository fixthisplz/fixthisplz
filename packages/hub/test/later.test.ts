import { describe, expect, it } from "vitest";
import { createLater } from "../src/server/http/later.js";
import type { LogEntry } from "../src/server/log.js";

describe("createLater", () => {
	it("runs a task only after the current work, and settles once every task ran", async () => {
		const later = createLater(() => {});
		const ran: string[] = [];

		later.run(async () => {
			ran.push("task");
		});
		ran.push("after run");
		await Promise.resolve();

		expect(ran).toEqual(["after run"]);
		await later.settled();
		expect(ran).toEqual(["after run", "task"]);
	});

	it("logs a task that throws, and settles all the same", async () => {
		const logs: LogEntry[] = [];
		const later = createLater((entry) => logs.push(entry));

		later.run(async () => {
			throw new Error("boom");
		});
		await later.settled();

		expect(logs).toMatchObject([{ level: "error", message: "deferred task failed", error: expect.any(String) }]);
	});
});
