import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import { user } from "../src/server/db/schema/index.js";
import { call, memberSignedIn, signedIn, testApp } from "./helpers.js";

// Runs once the request's session is resolved and before its handler: another request deleting the user lands here.
const between = vi.hoisted(() => ({ run: undefined as (() => void) | undefined }));

vi.mock("../src/server/auth/auth.js", async (importOriginal) => {
	const real = await importOriginal<typeof import("../src/server/auth/auth.js")>();
	return {
		...real,
		createAuth: (...args: Parameters<typeof real.createAuth>) => {
			const auth = real.createAuth(...args);
			const getSession = auth.api.getSession;
			auth.api.getSession = (async (input: Parameters<typeof getSession>[0]) => {
				const resolved = await getSession(input);
				between.run?.();
				return resolved;
			}) as typeof getSession;
			return auth;
		},
	};
});

describe("a user deleted while their request is in flight", () => {
	it.each([
		["GET", "/api/v1/projects"],
		["GET", "/api/v1/users"],
		["GET", "/api/v1/invitations"],
	])("answers %s %s as signed out, without an error in the log", async (method, path) => {
		const hub = testApp();
		await signedIn(hub.app);
		const member = await memberSignedIn(hub, null);
		between.run = () => {
			between.run = undefined;
			hub.db.delete(user).where(eq(user.email, "mia@example.com")).run();
		};

		const response = await call(hub.app, method, path, { session: member });

		expect(response.status).toBe(401);
		expect(await response.json()).toMatchObject({ code: "hub_unauthenticated" });
		expect(hub.logs.filter((entry) => entry.level === "error")).toEqual([]);
	});
});
