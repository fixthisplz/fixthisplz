import { DrizzleQueryError } from "drizzle-orm/errors";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { answerThrown } from "../src/server/http/errors.js";
import type { LogEntry } from "../src/server/log.js";

function throwing(error: unknown) {
	const logs: LogEntry[] = [];
	const app = new Hono();
	app.get("/", () => {
		throw error;
	});
	app.onError(answerThrown((entry) => logs.push(entry)));
	return { app, logs };
}

describe("answerThrown", () => {
	it("logs a database error's own message, never the query's parameters Drizzle adds", async () => {
		const { app, logs } = throwing(
			new DrizzleQueryError("select * from session where token = ?", ["secret-token"], new Error("database is locked")),
		);

		const response = await app.request("/");

		expect(response.status).toBe(500);
		expect(logs).toHaveLength(1);
		expect(logs[0]?.error).toContain("database is locked");
		expect(JSON.stringify(logs)).not.toContain("secret-token");
	});
});
