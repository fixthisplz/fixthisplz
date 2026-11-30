import { describe, expect, it } from "vitest";
import { type JsonSchema, sampleBody } from "../src/shared/api-snippets.js";
import { hubErrors } from "../src/shared/errors.js";
import { testApp } from "./helpers.js";

interface Operation {
	tags?: string[];
	summary?: string;
	description?: string;
	security?: Record<string, string[]>[];
	"x-session-only"?: boolean;
	requestBody?: { content: Record<string, { schema: JsonSchema }> };
	responses: Record<string, { description: string }>;
}

async function documentOf() {
	return (await (await testApp().app.request("/api/v1/openapi.json")).json()) as {
		paths: Record<string, Record<string, Operation>>;
		components: { schemas?: Record<string, JsonSchema>; securitySchemes: Record<string, unknown> };
	};
}

describe("the OpenAPI document", () => {
	it("declares the bearer key and the session as its security schemes", async () => {
		const { components } = await documentOf();

		expect(components.securitySchemes).toMatchObject({
			bearer: { type: "http", scheme: "bearer", bearerFormat: "sk_…" },
			session: { type: "apiKey", in: "cookie" },
		});
	});

	it("gives every operation a tag, a summary and its security: none, the session, or a key or the session", async () => {
		const { paths } = await documentOf();
		const either = [{ bearer: [] }, { session: [] }];

		for (const [path, operations] of Object.entries(paths)) {
			for (const [method, operation] of Object.entries(operations)) {
				const seen = `${method} ${path}`;
				expect(operation.tags?.length, seen).toBeGreaterThan(0);
				expect(operation.summary, seen).toBeTruthy();
				expect(operation.security, seen).toBeDefined();
				if (operation.security?.length && operation["x-session-only"]) {
					expect(operation.security, seen).toEqual([{ session: [] }]);
				}
				if (operation.security?.length && !operation["x-session-only"])
					expect(operation.security, seen).toEqual(either);
			}
		}
		expect(paths["/api/v1/sign-in"]?.post?.security).toEqual([]);
		expect(paths["/api/v1/projects/{publicKey}/reports"]?.post?.security).toEqual([]);
	});

	it("names only error codes the hub has", async () => {
		const { paths } = await documentOf();
		const known = new Set<string>(Object.values(hubErrors).map((error) => error.code));

		const named = JSON.stringify(paths).match(/hub_[a-z_]+/g) ?? [];

		expect(named.filter((code) => !known.has(code))).toEqual([]);
	});

	it("can sample every JSON body, from its example or its schema", async () => {
		const { paths, components } = await documentOf();

		for (const [path, operations] of Object.entries(paths)) {
			for (const [method, operation] of Object.entries(operations)) {
				const schema = operation.requestBody?.content["application/json"]?.schema;
				if (schema) expect(sampleBody(schema, components.schemas), `${method} ${path}`).not.toBeNull();
			}
		}
	});
});
