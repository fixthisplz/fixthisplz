import { describe, expect, it } from "vitest";
import { projectOrigins } from "../src/server/db/schema/index.js";
import { createProject } from "../src/server/projects.js";
import { type JsonSchema, sampleBody } from "../src/shared/api-snippets.js";
import { call, HUB_URL, keyFor, signedIn, testApp } from "./helpers.js";
import { addReport } from "./report-fixtures.js";

interface Operation {
	"x-session-only"?: boolean;
	requestBody?: { content: Record<string, { schema: JsonSchema }> };
}

// What the reference page shows, sent with a real key: the examples work as they are.
async function hubWithKey() {
	const hub = testApp({ env: { FIXTHISPLZ_ALLOW_LOCAL_WEBHOOKS: "true" } });
	const admin = await signedIn(hub.app);
	const key = await keyFor(hub.app, admin);
	const document = (await (await hub.app.request("/api/v1/openapi.json")).json()) as {
		paths: Record<string, Record<string, Operation>>;
		components: { schemas?: Record<string, JsonSchema> };
	};
	const sample = (method: string, path: string) => {
		const schema = document.paths[path]?.[method]?.requestBody?.content["application/json"]?.schema;
		return schema && sampleBody(schema, document.components.schemas);
	};
	return { hub, key, document, sample };
}

describe("the reference page's examples", () => {
	it("answer 2xx for every read without a path parameter a key may make", async () => {
		const { hub, key, document } = await hubWithKey();

		for (const [path, operations] of Object.entries(document.paths)) {
			const read = operations.get;
			if (!read || read["x-session-only"] || path.includes("{") || !path.startsWith("/api/v1/")) continue;
			const answer = await call(hub.app, "GET", path, { key, origin: null });
			expect(answer.status, `GET ${path}: ${await answer.clone().text()}`).toBeLessThan(300);
		}
	});

	it("send a report to the public endpoint with the multipart example, without a key", async () => {
		const { hub, document } = await hubWithKey();
		const project = createProject(hub.db, { name: "Shop", color: "orange" });
		hub.db.insert(projectOrigins).values({ projectId: project.id, origin: "https://www.example.com" }).run();
		const path = "/api/v1/projects/{publicKey}/reports";
		const example = document.paths[path]?.post?.requestBody?.content["multipart/form-data"]?.schema.example;
		const form = new FormData();
		for (const [name, value] of Object.entries(example as Record<string, string>)) form.append(name, value);

		const answer = await hub.app.request(
			`${HUB_URL}/api/v1/projects/${project.publicKey}/reports`,
			{ method: "POST", headers: { origin: "https://www.example.com" }, body: form },
			{ incoming: { socket: { remoteAddress: "198.51.100.7" } } },
		);

		expect(answer.status, await answer.clone().text()).toBe(201);
	});

	it("answer 2xx for writes sent with the sampled body", async () => {
		const { hub, key, sample } = await hubWithKey();
		const project = createProject(hub.db, { name: "Shop", color: "orange" });
		const reportId = await addReport(hub, project.id);
		const writes: [string, string, string][] = [
			["post", "/api/v1/projects", "/api/v1/projects"],
			["patch", "/api/v1/projects/{id}", `/api/v1/projects/${project.id}`],
			["post", "/api/v1/projects/{id}/origins", `/api/v1/projects/${project.id}/origins`],
			["patch", "/api/v1/reports/{id}", `/api/v1/reports/${reportId}`],
			["post", "/api/v1/reports/{id}/notes", `/api/v1/reports/${reportId}/notes`],
			["post", "/api/v1/projects/{id}/webhooks", `/api/v1/projects/${project.id}/webhooks`],
			["patch", "/api/v1/me", "/api/v1/me"],
			["patch", "/api/v1/me/preferences", "/api/v1/me/preferences"],
			["patch", "/api/v1/settings/general", "/api/v1/settings/general"],
			["patch", "/api/v1/settings/security", "/api/v1/settings/security"],
			["post", "/api/v1/invitations", "/api/v1/invitations"],
		];

		for (const [method, documented, path] of writes) {
			const body = sample(method, documented);
			const answer = await call(hub.app, method.toUpperCase(), path, { key, origin: null, body });
			expect(answer.status, `${method} ${documented} ${JSON.stringify(body)}: ${await answer.text()}`).toBeLessThan(
				300,
			);
		}
	});
});
