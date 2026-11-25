import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { serve } from "@hono/node-server";
import { afterEach, describe, expect, it } from "vitest";
import { addOrigin, createProject } from "../src/server/projects.js";
import { testApp } from "./helpers.js";
import { CONTEXT, jpeg } from "./report-fixtures.js";

const SITE = "https://shop.example.com";
const servers: ReturnType<typeof serve>[] = [];
afterEach(() => {
	for (const server of servers.splice(0)) server.close();
});

/** A hub listening on a free local port, as `main.ts` starts it, with one project allowing `SITE`. */
async function listeningHub() {
	const hub = testApp();
	const project = createProject(hub.db, { name: "Shop", color: "purple" });
	addOrigin(hub.db, project.id, SITE);
	const server = serve({ fetch: hub.app.fetch, port: 0, hostname: "127.0.0.1" });
	servers.push(server);
	await new Promise((resolve) => server.once("listening", resolve));
	const { port } = server.address() as AddressInfo;
	return { hub, url: `http://127.0.0.1:${port}/api/v1/projects/${project.publicKey}/reports` };
}

describe("the public endpoint over a real socket", () => {
	it("stores what the widget's fetch sends: multipart fields and a JPEG named capture.jpg", async () => {
		const { url } = await listeningHub();
		const body = new FormData();
		body.append("description", "The pay button does nothing.");
		body.append("context", JSON.stringify(CONTEXT));
		body.append("website", "");
		body.append("screenshot", new Blob([jpeg(1280, 720)], { type: "image/jpeg" }), "capture.jpg");

		const response = await fetch(url, { method: "POST", body, headers: { origin: SITE } });

		expect(response.status).toBe(201);
		expect(await response.json()).toEqual({ id: 1, number: "#1" });
		expect(response.headers.get("access-control-allow-origin")).toBe(SITE);
	});

	it("refuses a chunked body over 6 MiB, which has no Content-Length", async () => {
		const { url } = await listeningHub();

		const answer = await new Promise<{ status: number; body: string }>((resolve, reject) => {
			const outgoing = request(
				url,
				{ method: "POST", headers: { origin: SITE, "content-type": "multipart/form-data; boundary=x" } },
				(incoming) => {
					let body = "";
					incoming.on("data", (chunk) => {
						body += chunk;
					});
					incoming.on("end", () => resolve({ status: incoming.statusCode ?? 0, body }));
				},
			);
			// The hub may answer and close before the whole body is sent.
			outgoing.on("error", reject);
			for (let sent = 0; sent < 7; sent += 1) outgoing.write(Buffer.alloc(1024 * 1024));
			outgoing.end();
		});

		expect(answer.status).toBe(413);
		expect(JSON.parse(answer.body)).toMatchObject({ code: "fixthisplz_too_large" });
	});
});
