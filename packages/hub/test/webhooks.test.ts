import { createHmac } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { webhookDeliveries, webhooks } from "../src/server/db/schema/index.js";
import { createProject } from "../src/server/projects.js";
import { changeDeliverySettings } from "../src/server/settings.js";
import type { AccessLevel, Rights } from "../src/shared/access.js";
import { call, memberSignedIn, resolvesTo, signedIn, type TestSession, testApp, webhookReceiver } from "./helpers.js";

const SLACK = "https://hooks.slack.com/services/T0/B1/xyza1b2";
const NEW = { url: SLACK, format: "slack", events: ["report.created"] };

const rights = (notifications: AccessLevel): Rights => ({ reports: "read", settings: "none", notifications });

/** A hub with the admin, the projects Shop and Other, and a member with `level` on Shop's notifications. */
async function webhookHub(options: Parameters<typeof testApp>[0] = {}) {
	const hub = testApp(options);
	const admin = await signedIn(hub.app);
	const shop = createProject(hub.db, { name: "Shop", color: "orange" });
	const other = createProject(hub.db, { name: "Other", color: "green" });
	const base = `/api/v1/projects/${shop.id}/webhooks`;
	const member = (level: AccessLevel | "hidden", email: string) =>
		memberSignedIn(
			hub,
			level === "hidden"
				? { scope: "projects", projects: [{ projectId: other.id, rights: rights("write") }] }
				: { scope: "projects", projects: [{ projectId: shop.id, rights: rights(level) }] },
			email,
		);
	const create = async (session: TestSession, body: unknown = NEW, path = base) => {
		const response = await call(hub.app, "POST", path, { session, body });
		return { response, body: (await response.json()) as { webhook: { id: number; url: string }; secret: string } };
	};
	return { hub, admin, shop, other, base, member, create };
}

describe("webhook routes", () => {
	it("creates a webhook, showing its secret once and its URL only in the detail", async () => {
		const { hub, admin, base, create } = await webhookHub();

		const { response, body } = await create(admin, { ...NEW, url: `${SLACK}#fragment` });

		expect(response.status).toBe(201);
		expect(body.secret).toMatch(/^[0-9a-f]{64}$/);
		expect(body.webhook).toMatchObject({
			urlHint: "hooks.slack.com/…/a1b2",
			url: SLACK,
			format: "slack",
			events: ["report.created"],
			enabled: true,
			lastDelivery: null,
		});
		const list = await call(hub.app, "GET", base, { session: admin });
		const listed = JSON.stringify(await list.json());
		expect(listed).toContain("hooks.slack.com/…/a1b2");
		expect(listed).not.toContain("xyza1b2");
		expect(listed).not.toContain(body.secret);
		const detail = await call(hub.app, "GET", `${base}/${body.webhook.id}`, { session: admin });
		expect(await detail.json()).toMatchObject({ url: SLACK });
		expect(JSON.stringify(hub.db.select().from(webhooks).all())).not.toContain("xyza1b2");
	});

	it("answers 404 without any right on the project, 403 for a reader's writes, and the URL only to writers", async () => {
		const { hub, admin, base, member, create } = await webhookHub({ env: { FIXTHISPLZ_ALLOW_LOCAL_WEBHOOKS: "true" } });
		const receiver = await webhookReceiver();
		const { body } = await create(admin, { ...NEW, url: receiver.url });
		const wid = body.webhook.id;
		const hidden = await member("hidden", "hidden@example.com");
		const none = await member("none", "none@example.com");
		const reader = await member("read", "reader@example.com");
		const writer = await member("write", "writer@example.com");
		const routes: [string, string, unknown?][] = [
			["GET", base],
			["POST", base, NEW],
			["GET", `${base}/${wid}`],
			["PATCH", `${base}/${wid}`, { enabled: false }],
			["POST", `${base}/${wid}/test`],
			["GET", `${base}/${wid}/secret`],
			["POST", `${base}/${wid}/secret`],
			["GET", `${base}/${wid}/deliveries`],
			["DELETE", `${base}/${wid}`],
		];
		const reads = new Set([`GET ${base}`, `GET ${base}/${wid}`, `GET ${base}/${wid}/deliveries`]);

		for (const [method, path, payload] of routes) {
			const send = (session: TestSession) => call(hub.app, method, path, { session, body: payload });
			expect((await send(hidden)).status, `${method} ${path}`).toBe(404);
			const forReader = (await send(reader)).status;
			expect(forReader, `${method} ${path}`).toBe(reads.has(`${method} ${path}`) ? 200 : 403);
			expect((await send(none)).status, `${method} ${path}`).toBe(403);
		}
		const readerDetail = await call(hub.app, "GET", `${base}/${wid}`, { session: reader });
		expect(await readerDetail.json()).toMatchObject({ url: null });
		const writerDetail = await call(hub.app, "GET", `${base}/${wid}`, { session: writer });
		expect(await writerDetail.json()).toMatchObject({ url: receiver.url });
		expect((await call(hub.app, "POST", `${base}/${wid}/test`, { session: writer })).status).toBe(200);
		expect((await call(hub.app, "DELETE", `${base}/${wid}`, { session: writer })).status).toBe(204);
		expect((await call(hub.app, "GET", `${base}/${wid}`, { session: writer })).status).toBe(404);
	});

	it("refuses every webhook route, reads included, to a member who cannot read the project's reports", async () => {
		const { hub, admin, shop, base, create } = await webhookHub();
		const { body } = await create(admin);
		const wid = body.webhook.id;
		const blind = await memberSignedIn(
			hub,
			{
				scope: "projects",
				projects: [{ projectId: shop.id, rights: { reports: "none", settings: "read", notifications: "write" } }],
			},
			"blind@example.com",
		);
		const routes: [string, string, unknown?][] = [
			["GET", base],
			["POST", base, { ...NEW, url: "https://hooks.slack.com/services/T0/B1/other99" }],
			["GET", `${base}/${wid}`],
			["PATCH", `${base}/${wid}`, { enabled: false }],
			["POST", `${base}/${wid}/test`],
			["GET", `${base}/${wid}/secret`],
			["POST", `${base}/${wid}/secret`],
			["GET", `${base}/${wid}/deliveries`],
			["POST", `${base}/${wid}/deliveries/1/redeliver`],
			["DELETE", `${base}/${wid}`],
		];

		for (const [method, path, payload] of routes) {
			const response = await call(hub.app, method, path, { session: blind, body: payload });
			expect(response.status, `${method} ${path}`).toBe(403);
			expect(JSON.stringify(await response.json()), `${method} ${path}`).not.toContain("xyza1b2");
		}
		expect(hub.db.select().from(webhooks).all()).toHaveLength(1);
		const detail = await call(hub.app, "GET", `${base}/${wid}`, { session: admin });
		expect(await detail.json()).toMatchObject({ url: SLACK, enabled: true });
	});

	it("answers 404 for another project's webhook", async () => {
		const { hub, admin, other, base, create } = await webhookHub();
		const { body } = await create(admin, NEW, `/api/v1/projects/${other.id}/webhooks`);

		for (const [method, path] of [
			["GET", `${base}/${body.webhook.id}`],
			["PATCH", `${base}/${body.webhook.id}`],
			["DELETE", `${base}/${body.webhook.id}`],
			["GET", `${base}/${body.webhook.id}/secret`],
		] as const) {
			const response = await call(hub.app, method, path, {
				session: admin,
				body: method === "PATCH" ? { enabled: false } : undefined,
			});
			expect(response.status, `${method} ${path}`).toBe(404);
		}
	});

	it("refuses a URL that is not https, private or unresolvable, naming the reason", async () => {
		const privateHub = await webhookHub({ resolve: resolvesTo("93.184.215.14", "192.168.1.20") });
		const deadHub = await webhookHub({
			resolve: async () => {
				throw new Error("ENOTFOUND");
			},
		});

		const plain = await privateHub.create(privateHub.admin, { ...NEW, url: "http://hooks.example.com/x" });
		const privateAnswer = await privateHub.create(privateHub.admin);
		const dead = await deadHub.create(deadHub.admin);

		for (const [{ response, body }, word] of [
			[plain, "https"],
			[privateAnswer, "private"],
			[dead, "resolve"],
		] as const) {
			expect(response.status).toBe(400);
			expect(body).toMatchObject({ code: "hub_webhook_url_invalid" });
			expect((body as unknown as { message: string }).message).toContain(word);
		}
		const existing = await webhookHub();
		const { body } = await existing.create(existing.admin);
		const patched = await call(existing.hub.app, "PATCH", `${existing.base}/${body.webhook.id}`, {
			session: existing.admin,
			body: { url: "https://127.0.0.1/x" },
		});
		expect(patched.status).toBe(400);
		expect(await patched.json()).toMatchObject({ code: "hub_webhook_url_invalid" });
	});

	it("refuses an invalid body: no event, an unknown format or field, an empty change", async () => {
		const { hub, admin, base, create } = await webhookHub();
		const { body } = await create(admin);

		for (const payload of [
			{ ...NEW, events: [] },
			{ ...NEW, events: ["report.created", "report.created"] },
			{ ...NEW, format: "irc" },
			{ ...NEW, secret: "mine" },
			{ ...NEW, url: `https://x.example/${"a".repeat(2048)}` },
		]) {
			expect((await create(admin, payload)).response.status).toBe(400);
		}
		const empty = await call(hub.app, "PATCH", `${base}/${body.webhook.id}`, { session: admin, body: {} });
		expect(empty.status).toBe(400);
	});

	it("keeps to the hub's limit of webhooks per project, and keeps existing ones when it is lowered", async () => {
		const { hub, admin, base, create } = await webhookHub();
		changeDeliverySettings(hub.db, { maxWebhooksPerProject: 2 });
		await create(admin);
		await create(admin);

		const third = await create(admin);
		changeDeliverySettings(hub.db, { maxWebhooksPerProject: 1 });
		const list = await call(hub.app, "GET", base, { session: admin });

		expect(third.response.status).toBe(409);
		expect(third.body).toMatchObject({ code: "hub_webhook_limit" });
		expect(((await list.json()) as { webhooks: unknown[] }).webhooks).toHaveLength(2);
	});

	it("changes a webhook", async () => {
		const { hub, admin, base, create } = await webhookHub();
		const { body } = await create(admin);

		const response = await call(hub.app, "PATCH", `${base}/${body.webhook.id}`, {
			session: admin,
			body: {
				url: "https://discord.com/api/webhooks/1/token",
				format: "discord",
				events: ["report.assigned"],
				enabled: false,
			},
		});

		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({
			url: "https://discord.com/api/webhooks/1/token",
			urlHint: "discord.com/…/oken",
			format: "discord",
			events: ["report.assigned"],
			enabled: false,
		});
	});

	it("shows a webhook whose URL the forget mode lost, and enables it again only with a new URL", async () => {
		const { hub, admin, base, create } = await webhookHub();
		const { body } = await create(admin);
		hub.db.update(webhooks).set({ urlEnc: "", enabled: false }).where(eq(webhooks.id, body.webhook.id)).run();
		const path = `${base}/${body.webhook.id}`;

		expect(await (await call(hub.app, "GET", base, { session: admin })).json()).toMatchObject({
			webhooks: [{ urlLost: true, enabled: false }],
		});
		expect(await (await call(hub.app, "GET", path, { session: admin })).json()).toMatchObject({
			url: null,
			urlLost: true,
		});
		const enabled = await call(hub.app, "PATCH", path, { session: admin, body: { enabled: true } });
		expect(enabled.status).toBe(400);
		expect((await enabled.json()).code).toBe("hub_invalid_request");
		expect(await (await call(hub.app, "POST", `${path}/test`, { session: admin })).json()).toEqual({
			ok: false,
			status: null,
			error: "URL lost: enter it again",
		});

		const fixed = await call(hub.app, "PATCH", path, { session: admin, body: { url: SLACK, enabled: true } });

		expect(await fixed.json()).toMatchObject({ url: SLACK, urlLost: false, enabled: true });
	});

	it("reveals and rotates the secret", async () => {
		const { hub, admin, base, create } = await webhookHub();
		const { body } = await create(admin);
		const path = `${base}/${body.webhook.id}/secret`;

		const revealed = await call(hub.app, "GET", path, { session: admin });
		const rotated = await call(hub.app, "POST", path, { session: admin });
		const { secret } = (await rotated.json()) as { secret: string };
		const again = await call(hub.app, "GET", path, { session: admin });

		expect(await revealed.json()).toEqual({ secret: body.secret });
		expect(secret).toMatch(/^[0-9a-f]{64}$/);
		expect(secret).not.toBe(body.secret);
		expect(await again.json()).toEqual({ secret });
	});

	it("refuses writes from another origin or without the CSRF token", async () => {
		const { hub, admin, base } = await webhookHub();

		const foreign = await call(hub.app, "POST", base, { session: admin, body: NEW, origin: "https://evil.example" });
		const noToken = await call(hub.app, "POST", base, { session: admin, body: NEW, csrfToken: null });

		expect(foreign.status).toBe(403);
		expect(noToken.status).toBe(403);
		expect(hub.db.select().from(webhooks).all()).toHaveLength(0);
	});

	it("deletes a project's webhooks and deliveries with it", async () => {
		const { hub, admin, shop, base, create } = await webhookHub({ env: { FIXTHISPLZ_ALLOW_LOCAL_WEBHOOKS: "true" } });
		const receiver = await webhookReceiver();
		const { body } = await create(admin, { ...NEW, url: receiver.url, format: "json" });
		await call(hub.app, "POST", `${base}/${body.webhook.id}/test`, { session: admin });

		const response = await call(hub.app, "DELETE", `/api/v1/projects/${shop.id}`, { session: admin });

		expect(response.status).toBe(204);
		expect(hub.db.select().from(webhooks).all()).toHaveLength(0);
		expect(hub.db.select().from(webhookDeliveries).all()).toHaveLength(0);
	});
});

describe("POST …/webhooks/{wid}/test", () => {
	it("posts a signed test event at once, answers what came back and logs it as a delivery", async () => {
		const { hub, admin, base, create } = await webhookHub({ env: { FIXTHISPLZ_ALLOW_LOCAL_WEBHOOKS: "true" } });
		const receiver = await webhookReceiver();
		const { body } = await create(admin, { ...NEW, url: receiver.url, format: "json" });

		const response = await call(hub.app, "POST", `${base}/${body.webhook.id}/test`, { session: admin });

		expect(await response.json()).toEqual({ ok: true, status: 204, error: null });
		const [received] = receiver.received;
		const sent = JSON.parse(received?.body ?? "{}");
		expect(sent).toMatchObject({ version: 1, event: "test", hub: { name: "FixThisPlz" }, project: { name: "Shop" } });
		expect(received?.headers).toMatchObject({
			"x-fixthisplz-event": "test",
			"x-fixthisplz-webhook-version": "1",
			"x-fixthisplz-signature": `sha256=${createHmac("sha256", body.secret)
				.update(received?.body ?? "")
				.digest("hex")}`,
		});
		const deliveries = await call(hub.app, "GET", `${base}/${body.webhook.id}/deliveries`, { session: admin });
		const [logged] = ((await deliveries.json()) as { deliveries: { id: number }[] }).deliveries;
		expect(logged).toMatchObject({
			event: "test",
			eventId: sent.id,
			state: "succeeded",
			attempts: 1,
			responseStatus: 204,
		});
		expect(received?.headers["x-fixthisplz-delivery"]).toBe(String(logged?.id));
	});

	it("answers a failure without the URL", async () => {
		const { hub, admin, base, create } = await webhookHub({ env: { FIXTHISPLZ_ALLOW_LOCAL_WEBHOOKS: "true" } });
		const receiver = await webhookReceiver();
		receiver.answer = (_request, response) => response.writeHead(410).end("gone");
		const { body } = await create(admin, { ...NEW, url: receiver.url });

		const response = await call(hub.app, "POST", `${base}/${body.webhook.id}/test`, { session: admin });

		expect(await response.json()).toEqual({ ok: false, status: 410, error: "HTTP 410" });
	});
});
