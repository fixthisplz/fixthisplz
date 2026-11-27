import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { limits } from "@fixthisplz/schema";
import { asc, eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { reportActivity, reports } from "../src/server/db/schema/index.js";
import { addOrigin, createProject, replacePublicKey, updateProject } from "../src/server/projects.js";
import { reporterEmailCrypto } from "../src/server/reporter-email.js";
import { screenshotSealer } from "../src/server/screenshots.js";
import { signedIn, testApp } from "./helpers.js";
import { CONTEXT, jpeg } from "./report-fixtures.js";

type Hub = ReturnType<typeof testApp>;

const SITE = "https://shop.example.com";
const DESCRIPTION = "The pay button does nothing.";
const EMAIL = "Claire.Dupont@example.fr";

afterEach(() => {
	vi.useRealTimers();
});

/** A hub with one project allowing `SITE`. */
function hubWithProject(env: Record<string, string> = {}) {
	const hub = testApp({ env });
	const project = createProject(hub.db, { name: "Shop", color: "purple" });
	addOrigin(hub.db, project.id, SITE);
	return { hub, project, key: project.publicKey };
}

interface SubmitOptions {
	fields?: Record<string, string | Blob | undefined>;
	origin?: string | null;
	address?: string;
	headers?: Record<string, string>;
	/** Replaces the multipart body. */
	body?: BodyInit;
	method?: string;
}

/** Sends a report as the widget does: multipart fields from `SITE`, no cookie. */
async function submit(hub: Hub, key: string, options: SubmitOptions = {}): Promise<Response> {
	const headers = new Headers(options.headers);
	const origin = options.origin === undefined ? SITE : options.origin;
	if (origin !== null) headers.set("origin", origin);
	let body = options.body;
	if (body === undefined && options.method === undefined) {
		const form = new FormData();
		const fields = { description: DESCRIPTION, context: JSON.stringify(CONTEXT), website: "", ...options.fields };
		for (const [name, value] of Object.entries(fields)) {
			if (value === undefined) continue;
			if (typeof value === "string") form.append(name, value);
			else form.append(name, value, "capture.jpg");
		}
		body = form;
	}
	const init: RequestInit & { duplex?: "half" } = { method: options.method ?? "POST", headers, body };
	if (body instanceof ReadableStream) init.duplex = "half";
	const env = { incoming: { socket: { remoteAddress: options.address ?? "198.51.100.7" } } };
	return hub.app.request(`https://bugs.example.com/api/v1/projects/${key}/reports`, init, env);
}

const json = async (response: Response) => ({ status: response.status, body: await response.json() });
const screenshotFiles = (hub: Hub) => {
	const folder = join(hub.config.dataDir, "screenshots");
	return existsSync(folder) ? readdirSync(folder) : [];
};
const allReports = (hub: Hub) => hub.db.select().from(reports).orderBy(asc(reports.id)).all();

describe("POST /api/v1/projects/{publicKey}/reports", () => {
	it("stores the report as new, with the default priority, and answers its id and number", async () => {
		const { hub, project, key } = hubWithProject();

		const response = await submit(hub, key);

		const { status, body } = await json(response);
		expect(status).toBe(201);
		expect(body).toEqual({ id: expect.any(Number), number: "#1" });
		expect(allReports(hub)).toEqual([
			expect.objectContaining({
				id: body.id,
				projectId: project.id,
				number: 1,
				description: DESCRIPTION,
				pageUrl: CONTEXT.url,
				context: CONTEXT,
				hasScreenshot: false,
				reporterEmailEnc: null,
				reporterEmailHash: null,
				status: "new",
				priority: "normal",
				assigneeId: null,
				seenAt: null,
			}),
		]);
		expect(hub.db.select().from(reportActivity).all()).toEqual([
			expect.objectContaining({ reportId: body.id, userId: null, kind: "created" }),
		]);
	});

	it("answers the allowed origin with CORS headers, without credentials", async () => {
		const { hub, key } = hubWithProject();

		const response = await submit(hub, key);

		expect(response.headers.get("access-control-allow-origin")).toBe(SITE);
		expect(response.headers.get("vary")).toContain("Origin");
		expect(response.headers.get("access-control-allow-credentials")).toBeNull();
	});

	it("numbers reports per project", async () => {
		const { hub, key } = hubWithProject();
		const other = createProject(hub.db, { name: "Blog", color: "green" });
		addOrigin(hub.db, other.id, SITE);

		const numbers = [];
		for (const target of [key, key, other.publicKey, key]) {
			numbers.push((await (await submit(hub, target)).json()).number);
		}

		expect(numbers).toEqual(["#1", "#2", "#1", "#3"]);
	});

	it("gives simultaneous submissions distinct numbers", async () => {
		const { hub, key } = hubWithProject();

		const answers = await Promise.all(
			Array.from({ length: 10 }, (_, index) => submit(hub, key, { address: `198.51.100.${index}` })),
		);

		const numbers = await Promise.all(answers.map(async (answer) => (await answer.json()).number));
		expect(answers.map((answer) => answer.status)).toEqual(Array(10).fill(201));
		expect(numbers.toSorted((a, b) => Number(a.slice(1)) - Number(b.slice(1)))).toEqual(
			Array.from({ length: 10 }, (_, index) => `#${index + 1}`),
		);
	});

	it("stores the reporter's e-mail only encrypted, with its keyed hash", async () => {
		const { hub, key } = hubWithProject();

		await submit(hub, key, { fields: { reporter_email: ` ${EMAIL} ` } });

		const [row] = allReports(hub);
		const crypto = reporterEmailCrypto(hub.config);
		expect(row?.reporterEmailEnc).not.toContain("Claire");
		expect(crypto.decrypt(row?.reporterEmailEnc ?? "")).toBe(EMAIL);
		expect(row?.reporterEmailHash).toBe(crypto.hash(EMAIL));
	});

	it("stores the screenshot sealed as screenshots/<id>.sealed, never in clear, and leaves no temporary file", async () => {
		const { hub, key } = hubWithProject();
		const bytes = jpeg(1280, 720);

		const { body } = await json(await submit(hub, key, { fields: { screenshot: new Blob([bytes]) } }));

		expect(allReports(hub)[0]?.hasScreenshot).toBe(true);
		expect(screenshotFiles(hub)).toEqual([`${body.id}.sealed`]);
		const stored = readFileSync(join(hub.config.dataDir, "screenshots", `${body.id}.sealed`));
		expect(stored.subarray(0, 4).toString("latin1")).toBe("FTP1");
		expect(stored.includes(Buffer.from(bytes).subarray(0, 64))).toBe(false);
		expect(new Uint8Array(screenshotSealer(hub.config).openBytes(stored))).toEqual(bytes);
	});

	it("answers a filled honeypot with the fake success and stores nothing", async () => {
		const { hub, key } = hubWithProject();

		const response = await submit(hub, key, {
			fields: { website: "https://spam.example", screenshot: new Blob([jpeg(10, 10)]) },
		});

		expect(await json(response)).toEqual({ status: 201, body: { id: 0, number: "" } });
		expect(allReports(hub)).toEqual([]);
		expect(screenshotFiles(hub)).toEqual([]);
	});

	it("does not read the session cookie, nor apply the dashboard's write guard", async () => {
		const { hub, key } = hubWithProject();
		const admin = await signedIn(hub.app);

		const response = await submit(hub, key, { headers: { cookie: admin.cookie } });

		expect(response.status).toBe(201);
		expect(response.headers.get("set-cookie")).toBeNull();
	});

	describe("masking on reception", () => {
		const handCrafted = {
			...CONTEXT,
			url: "https://shop.example.com/cart?token=abc&mode=hub&ticket=42",
			console: [{ level: "error" as const, message: "No account for claire@example.fr", at: "2026-11-25T10:00:00Z" }],
			network: [
				{
					method: "GET",
					url: "https://api.example.com/me?api_key=s3cr3t&page=2",
					status: 500,
					at: "2026-11-25T10:00:00Z",
				},
			],
		};
		const storedContext = async (hub: Hub, key: string) => {
			expect((await submit(hub, key, { fields: { context: JSON.stringify(handCrafted) } })).status).toBe(201);
			return allReports(hub)[0];
		};

		it("masks again with the project's setting what the request did not mask", async () => {
			const { hub, key } = hubWithProject();

			const stored = await storedContext(hub, key);

			expect(stored?.pageUrl).toBe("https://shop.example.com/cart?token=…&mode=hub&ticket=42");
			expect(stored?.context.url).toBe(stored?.pageUrl);
			expect(stored?.context.console[0]?.message).toBe("No account for [email]");
			expect(stored?.context.network[0]?.url).toBe("https://api.example.com/me?api_key=…&page=2");
		});

		it("masks the project's own words", async () => {
			const { hub, project, key } = hubWithProject();
			updateProject(hub.db, project.id, { masking: { enabled: true, keys: ["ticket"] } });

			expect((await storedContext(hub, key))?.pageUrl).toBe(
				"https://shop.example.com/cart?token=abc&mode=hub&ticket=…",
			);
		});

		it("stores the context as sent when masking is off", async () => {
			const { hub, project, key } = hubWithProject();
			updateProject(hub.db, project.id, { masking: { enabled: false, keys: ["token"] } });

			const stored = await storedContext(hub, key);

			expect(stored?.pageUrl).toBe(handCrafted.url);
			expect(stored?.context).toEqual(handCrafted);
		});
	});

	describe("public key", () => {
		it.each([
			["an unknown key", "pk_unknown"],
			["a key of another shape", "..%2F..%2Fsetup"],
		])("refuses %s with 404 fixthisplz_disabled", async (_case, key) => {
			const { hub } = hubWithProject();

			const response = await submit(hub, key);

			expect(await json(response)).toEqual({
				status: 404,
				body: { code: "fixthisplz_disabled", message: "Reporting is switched off for this site." },
			});
			expect(response.headers.get("access-control-allow-origin")).toBeNull();
		});

		it("refuses an archived project's key, with CORS for its own sites so the widget can say why", async () => {
			const { hub, project, key } = hubWithProject();
			updateProject(hub.db, project.id, { archived: true });

			const response = await submit(hub, key);
			const elsewhere = await submit(hub, key, { origin: "https://evil.example.net" });

			expect(await json(response)).toMatchObject({ status: 404, body: { code: "fixthisplz_disabled" } });
			expect(response.headers.get("access-control-allow-origin")).toBe(SITE);
			expect(response.headers.get("access-control-allow-credentials")).toBeNull();
			expect(response.headers.get("vary")).toContain("Origin");
			expect(elsewhere.status).toBe(404);
			expect(elsewhere.headers.get("access-control-allow-origin")).toBeNull();
		});

		it("refuses a replaced key past its grace, with CORS for the project's sites", async () => {
			vi.useFakeTimers({ toFake: ["Date"] });
			const { hub, project, key } = hubWithProject();
			replacePublicKey(hub.db, project.id, { grace: true });
			vi.setSystemTime(Date.now() + 24 * 60 * 60 * 1000 + 1);

			const response = await submit(hub, key);

			expect(response.status).toBe(404);
			expect(response.headers.get("access-control-allow-origin")).toBe(SITE);
		});

		it("accepts the replaced key during its grace, and refuses it once stopped", async () => {
			const { hub, project, key } = hubWithProject();
			const replaced = replacePublicKey(hub.db, project.id, { grace: true });

			expect((await submit(hub, key)).status).toBe(201);
			expect((await submit(hub, replaced.publicKey)).status).toBe(201);

			replacePublicKey(hub.db, project.id, { grace: false });
			expect((await submit(hub, key)).status).toBe(404);
		});
	});

	describe("Origin", () => {
		it.each([
			["without an Origin", null],
			["from another site", "https://evil.example.net"],
			["from an opaque origin", "null"],
			["from the hub itself", "https://bugs.example.com"],
		])("refuses a report %s with 403 fixthisplz_not_allowed and no CORS header", async (_case, origin) => {
			const { hub, key } = hubWithProject();

			const response = await submit(hub, key, { origin });

			expect(await json(response)).toEqual({
				status: 403,
				body: { code: "fixthisplz_not_allowed", message: "This site may not send reports to this hub." },
			});
			expect(response.headers.get("access-control-allow-origin")).toBeNull();
			expect(allReports(hub)).toEqual([]);
		});

		it("compares origins normalised", async () => {
			const { hub, key } = hubWithProject();

			expect((await submit(hub, key, { origin: "https://SHOP.example.com:443" })).status).toBe(201);
		});
	});

	describe("size", () => {
		const MAX = 6 * 1024 * 1024;
		const stream = (bytes: number) =>
			new ReadableStream<Uint8Array>({
				start(controller) {
					for (let sent = 0; sent < bytes; sent += 1024 * 1024) {
						controller.enqueue(new Uint8Array(Math.min(1024 * 1024, bytes - sent)));
					}
					controller.close();
				},
			});
		const tooLarge = {
			status: 413,
			body: { code: "fixthisplz_too_large", message: "The report is too large to be sent." },
		};

		it("refuses a request announcing more than 6 MiB before reading it", async () => {
			const { hub, key } = hubWithProject();
			let pulled = false;
			const body = new ReadableStream<Uint8Array>(
				{
					pull() {
						pulled = true;
					},
				},
				{ highWaterMark: 0 },
			);

			const response = await submit(hub, key, {
				body,
				headers: { "content-type": "multipart/form-data; boundary=x", "content-length": String(MAX + 1) },
			});

			expect(await json(response)).toEqual(tooLarge);
			expect(pulled).toBe(false);
		});

		it("refuses a body over 6 MiB without a Content-Length, counting what it reads", async () => {
			const { hub, key } = hubWithProject();

			const response = await submit(hub, key, {
				body: stream(MAX + 1),
				headers: { "content-type": "multipart/form-data; boundary=x" },
			});

			expect(await json(response)).toEqual(tooLarge);
		});

		it("refuses a body over 6 MiB whose Content-Length says less", async () => {
			const { hub, key } = hubWithProject();

			const response = await submit(hub, key, {
				body: stream(MAX + 1),
				headers: { "content-type": "multipart/form-data; boundary=x", "content-length": "100" },
			});

			expect(await json(response)).toEqual(tooLarge);
		});

		it("refuses a screenshot over 5 MiB with 413 fixthisplz_too_large", async () => {
			const { hub, key } = hubWithProject();
			const screenshot = new Blob([jpeg(10, 10), new Uint8Array(limits.screenshotBytes)]);

			const response = await submit(hub, key, { fields: { screenshot } });

			expect(await json(response)).toEqual({
				status: 413,
				body: { code: "fixthisplz_too_large", message: "The screenshot is too large (5 MB maximum)." },
			});
			expect(response.headers.get("access-control-allow-origin")).toBe(SITE);
		});
	});

	describe("fields", () => {
		it.each([
			[
				"no description",
				{ description: undefined },
				"fixthisplz_invalid",
				"The description is required (5,000 characters maximum).",
			],
			[
				"an invalid e-mail",
				{ reporter_email: "nope" },
				"fixthisplz_invalid",
				"The contact e-mail address is not valid.",
			],
			[
				"an invalid context",
				{ context: "{}" },
				"fixthisplz_invalid_context",
				"The report context is missing or malformed.",
			],
			[
				"a screenshot that is not a JPEG",
				{ screenshot: new Blob(["GIF89a"]) },
				"fixthisplz_bad_type",
				"The screenshot must be a JPEG image.",
			],
		])("refuses %s with a 422 the reporter can read", async (_case, fields, code, message) => {
			const { hub, key } = hubWithProject();

			const response = await submit(hub, key, { fields });

			expect(await json(response)).toEqual({ status: 422, body: { code, message } });
			expect(response.headers.get("access-control-allow-origin")).toBe(SITE);
			expect(allReports(hub)).toEqual([]);
		});

		it("answers the 422 in French when the browser prefers it", async () => {
			const { hub, key } = hubWithProject();

			const response = await submit(hub, key, {
				fields: { reporter_email: "nope" },
				headers: { "accept-language": "fr-FR,fr;q=0.9,en;q=0.8" },
			});

			expect(await response.json()).toEqual({
				code: "fixthisplz_invalid",
				message: "L’adresse e-mail de contact n’est pas valide.",
			});
		});

		it.each([
			["a JSON body", JSON.stringify({ description: DESCRIPTION }), "application/json"],
			["a URL-encoded body", "description=Broken", "application/x-www-form-urlencoded"],
			["a broken multipart body", "--x\r\nnot a part", "multipart/form-data; boundary=x"],
		])("refuses %s with 422 fixthisplz_invalid", async (_case, body, type) => {
			const { hub, key } = hubWithProject();

			const response = await submit(hub, key, { body, headers: { "content-type": type } });

			expect(await json(response)).toEqual({
				status: 422,
				body: { code: "fixthisplz_invalid", message: "The report could not be read. Reload the page and try again." },
			});
		});
	});

	describe("rate limits", () => {
		const rateLimited = {
			status: 429,
			body: { code: "fixthisplz_rate_limited", message: "Too many reports. Please try again later." },
		};

		it("allows 10 reports a minute per client address, refused ones included", async () => {
			vi.useFakeTimers({ toFake: ["Date"] });
			const { hub, key } = hubWithProject();

			for (let index = 0; index < 9; index += 1) await submit(hub, key);
			expect((await submit(hub, key, { fields: { description: " " } })).status).toBe(422);
			const refused = await submit(hub, key);
			const elsewhere = await submit(hub, key, { address: "198.51.100.8" });
			vi.setSystemTime(Date.now() + 60_000);
			const later = await submit(hub, key);

			expect(await json(refused)).toEqual(rateLimited);
			expect(refused.headers.get("access-control-allow-origin")).toBe(SITE);
			expect(elsewhere.status).toBe(201);
			expect(later.status).toBe(201);
		});

		it("ignores X-Forwarded-For unless FIXTHISPLZ_TRUST_PROXY is set", async () => {
			const { hub, key } = hubWithProject();

			for (let index = 0; index < 10; index += 1) {
				await submit(hub, key, { headers: { "x-forwarded-for": `203.0.113.${index}` } });
			}

			expect((await submit(hub, key, { headers: { "x-forwarded-for": "203.0.113.99" } })).status).toBe(429);
		});

		it("behind a proxy, counts per last X-Forwarded-For entry", async () => {
			const { hub, key } = hubWithProject({ FIXTHISPLZ_TRUST_PROXY: "true" });
			const from = (client: string) => ({ headers: { "x-forwarded-for": `10.0.0.1, ${client}` } });

			for (let index = 0; index < 10; index += 1) await submit(hub, key, from("203.0.113.1"));

			expect((await submit(hub, key, from("203.0.113.1"))).status).toBe(429);
			expect((await submit(hub, key, from("203.0.113.2"))).status).toBe(201);
		});

		it("counts the addresses of one IPv6 /64 as one client", async () => {
			const { hub, key } = hubWithProject();

			for (let index = 0; index < 10; index += 1) await submit(hub, key, { address: `2001:db8:1:2::${index + 1}` });

			expect((await submit(hub, key, { address: "2001:db8:1:2:ffff::99" })).status).toBe(429);
			expect((await submit(hub, key, { address: "2001:db8:1:3::1" })).status).toBe(201);
		});

		it("stores 100 reports an hour per project, then refuses until the hour has passed", async () => {
			vi.useFakeTimers({ toFake: ["Date"] });
			const { hub, key } = hubWithProject();
			const other = createProject(hub.db, { name: "Blog", color: "green" });
			addOrigin(hub.db, other.id, SITE);
			const from = (index: number) => ({ address: `10.0.${Math.floor(index / 250)}.${index % 250}` });

			for (let index = 0; index < 100; index += 1) await submit(hub, key, from(index));
			const refused = await submit(hub, key, from(100));
			const otherProject = await submit(hub, other.publicKey, from(101));
			vi.setSystemTime(Date.now() + 3_600_000);
			const later = await submit(hub, key, from(102));

			expect(await json(refused)).toEqual(rateLimited);
			expect(otherProject.status).toBe(201);
			expect(later.status).toBe(201);
			expect(allReports(hub)).toHaveLength(102);
		});

		it("does not count refused or dropped reports against the project", async () => {
			const { hub, key } = hubWithProject();

			for (let index = 0; index < 100; index += 1) {
				await submit(hub, key, {
					address: `10.1.0.${index}`,
					fields: { website: index % 2 ? "spam" : "", description: index % 2 ? DESCRIPTION : " " },
				});
			}

			expect((await submit(hub, key, { address: "10.2.0.1" })).status).toBe(201);
		});
	});

	describe("storage failures", () => {
		const screenshot = () => new Blob([jpeg(10, 10)]);

		it.each([
			["the report", "reports"],
			["its activity", "report_activity"],
		])(
			"answers 500 fixthisplz_save_failed when %s cannot be inserted, leaving no row and no file",
			async (_case, table) => {
				const { hub, key } = hubWithProject();
				hub.db.$client.exec(
					`CREATE TRIGGER refuse BEFORE INSERT ON ${table} BEGIN SELECT RAISE(ABORT, 'refused'); END`,
				);

				const response = await submit(hub, key, { fields: { screenshot: screenshot(), reporter_email: EMAIL } });

				expect(await json(response)).toEqual({
					status: 500,
					body: { code: "fixthisplz_save_failed", message: "The report could not be saved." },
				});
				expect(allReports(hub)).toEqual([]);
				expect(screenshotFiles(hub)).toEqual([]);
				const logged = JSON.stringify(hub.logs);
				expect(logged).toContain("report not stored");
				expect(logged).not.toContain(DESCRIPTION);
				expect(logged).not.toContain("Claire");
			},
		);

		it("answers 500 fixthisplz_store_failed when the screenshot cannot be written, storing nothing", async () => {
			const { hub, key } = hubWithProject();
			writeFileSync(join(hub.config.dataDir, "screenshots"), "not a folder");

			const response = await submit(hub, key, { fields: { screenshot: screenshot() } });

			expect(await json(response)).toEqual({
				status: 500,
				body: { code: "fixthisplz_store_failed", message: "The screenshot could not be stored." },
			});
			expect(allReports(hub)).toEqual([]);
		});

		it("answers anything unexpected with fixthisplz_save_failed, never a hub_* code", async () => {
			const { hub, key } = hubWithProject();
			hub.db.$client.close();

			const response = await submit(hub, key);

			expect(await json(response)).toEqual({
				status: 500,
				body: { code: "fixthisplz_save_failed", message: "The report could not be saved." },
			});
			expect(JSON.stringify(hub.logs)).toContain("report not stored");
		});

		it("removes the report again when the screenshot cannot take its name", async () => {
			const { hub, key } = hubWithProject();
			mkdirSync(join(hub.config.dataDir, "screenshots", "1.sealed"), { recursive: true });

			const response = await submit(hub, key, { fields: { screenshot: screenshot() } });

			expect(response.status).toBe(500);
			expect((await response.json()).code).toBe("fixthisplz_store_failed");
			expect(allReports(hub)).toEqual([]);
			expect(hub.db.select().from(reportActivity).where(eq(reportActivity.reportId, 1)).all()).toEqual([]);
			expect(screenshotFiles(hub)).toEqual(["1.sealed"]);
		});
	});
});

describe("OPTIONS /api/v1/projects/{publicKey}/reports", () => {
	it("allows a POST from an allowed origin, without credentials", async () => {
		const { hub, key } = hubWithProject();

		const response = await submit(hub, key, {
			method: "OPTIONS",
			headers: { "access-control-request-method": "POST" },
		});

		expect(response.status).toBe(204);
		expect(response.headers.get("access-control-allow-origin")).toBe(SITE);
		expect(response.headers.get("access-control-allow-methods")).toBe("POST");
		expect(response.headers.get("access-control-max-age")).toBe("600");
		expect(response.headers.get("access-control-allow-credentials")).toBeNull();
		expect(response.headers.get("vary")).toContain("Origin");
	});

	it.each([
		["another origin", "pk", "https://evil.example.net", 403],
		["an unknown key", "pk_unknown", SITE, 404],
	])("allows nothing for %s", async (_case, which, origin, status) => {
		const { hub, key } = hubWithProject();

		const response = await submit(hub, which === "pk" ? key : which, { method: "OPTIONS", origin });

		expect(response.status).toBe(status);
		expect(response.headers.get("access-control-allow-origin")).toBeNull();
	});
});

describe("the OpenAPI document", () => {
	it("describes the public endpoint's POST and OPTIONS", async () => {
		const { hub } = hubWithProject();

		const document = await (await hub.app.request("https://bugs.example.com/api/v1/openapi.json")).json();

		const path = document.paths["/api/v1/projects/{publicKey}/reports"];
		expect(Object.keys(path).sort()).toEqual(["options", "post"]);
		expect(Object.keys(path.post.requestBody.content)).toEqual(["multipart/form-data"]);
		expect(Object.keys(path.post.responses).sort()).toEqual(["201", "403", "404", "413", "422", "429", "500"]);
	});
});
