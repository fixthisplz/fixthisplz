import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { postWebhook } from "../src/server/notify/webhook-send.js";
import { pinnedLookup } from "../src/server/notify/webhook-url.js";
import { webhookReceiver } from "./helpers.js";

/** A local receiver answering with `answer`. */
async function receiver(answer: (request: IncomingMessage, response: ServerResponse) => void) {
	const target = await webhookReceiver();
	target.answer = answer;
	return target;
}

const local = pinnedLookup(async () => [{ address: "127.0.0.1", family: 4 }], true);
const post = (url: string, timeoutMs = 2000) =>
	postWebhook({ url, body: '{"a":1}', headers: { "x-test": "yes" }, timeoutMs, lookup: local });

describe("postWebhook()", () => {
	it("posts the body with its headers and answers the status, time and the start of the answer", async () => {
		const target = await receiver((_request, response) => response.writeHead(204).end());

		const result = await post(target.url);

		expect(result).toMatchObject({ ok: true, status: 204, excerpt: "" });
		expect(result.ms).toBeGreaterThanOrEqual(0);
		expect(target.received[0]?.body).toBe('{"a":1}');
		expect(target.received[0]?.headers).toMatchObject({ "x-test": "yes", "content-length": "7" });
	});

	it("does not follow a redirect and retries it", async () => {
		const target = await receiver((_request, response) =>
			response.writeHead(302, { location: "http://127.0.0.1:1/" }).end(),
		);

		expect(await post(target.url)).toMatchObject({
			ok: false,
			status: 302,
			error: "HTTP 302 (redirects are not followed)",
			permanent: false,
		});
	});

	it.each([
		[400, true],
		[404, true],
		[408, false],
		[429, false],
		[500, false],
		[503, false],
	])("treats HTTP %i as permanent: %s", async (status, permanent) => {
		const target = await receiver((_request, response) => response.writeHead(status).end("nope"));

		expect(await post(target.url)).toMatchObject({
			ok: false,
			status,
			error: `HTTP ${status}`,
			permanent,
			excerpt: "nope",
		});
	});

	it("follows Retry-After on 429 and 503, in seconds or as a date", async () => {
		const seconds = await receiver((_request, response) => response.writeHead(429, { "retry-after": "120" }).end());
		const date = await receiver((_request, response) =>
			response.writeHead(503, { "retry-after": new Date(Date.now() + 600_000).toUTCString() }).end(),
		);
		const ignored = await receiver((_request, response) => response.writeHead(500, { "retry-after": "120" }).end());

		expect(await post(seconds.url)).toMatchObject({ retryAfterMs: 120_000 });
		const fromDate = await post(date.url);
		expect(fromDate.ok ? 0 : fromDate.retryAfterMs).toBeGreaterThan(590_000);
		expect(await post(ignored.url)).not.toHaveProperty("retryAfterMs");
	});

	it("gives up after the timeout", async () => {
		const target = await receiver(() => {});

		const started = Date.now();
		expect(await post(target.url, 200)).toMatchObject({ ok: false, error: "Timed out", permanent: false });
		expect(Date.now() - started).toBeLessThan(1500);
	});

	it("reads at most 4 KiB of the answer and keeps 500 characters of it", async () => {
		const target = await receiver((_request, response) => {
			response.writeHead(200, { "content-type": "text/plain" });
			response.write("z".repeat(64 * 1024));
		});

		const result = await post(target.url);

		expect(result).toMatchObject({ ok: true, status: 200, excerpt: "z".repeat(500) });
	});

	it("answers a refused connection without the URL", async () => {
		const closed = createServer();
		await new Promise<void>((done) => closed.listen(0, "127.0.0.1", done));
		const port = String((closed.address() as AddressInfo).port);
		await new Promise((done) => closed.close(done));

		const result = await post(`http://127.0.0.1:${port}/hook`);

		expect(result).toMatchObject({ ok: false, status: null, error: "Connection failed (ECONNREFUSED)" });
		expect(JSON.stringify(result)).not.toContain(port);
	});

	it("refuses for good a host that resolves to a private address when connecting", async () => {
		const lookup = pinnedLookup(async () => [{ address: "127.0.0.1", family: 4 }], false);

		const result = await postWebhook({
			url: "http://hooks.example.com/x",
			body: "{}",
			headers: {},
			timeoutMs: 1000,
			lookup,
		});

		expect(result).toMatchObject({ ok: false, error: "Address not public", permanent: true });
	});
});
