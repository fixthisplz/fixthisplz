import { createHash, randomBytes } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingHttpHeaders, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { hashPassword } from "better-auth/crypto";
import { afterEach, expect } from "vitest";
import { replaceMemberAccess } from "../src/server/access.js";
import { createApp } from "../src/server/app.js";
import { insertAccount } from "../src/server/auth/accounts.js";
import type { Fetch } from "../src/server/auth/breached-passwords.js";
import { type Config, loadConfig } from "../src/server/config.js";
import { type HubDatabase, openDatabase } from "../src/server/db/database.js";
import { createLater } from "../src/server/http/later.js";
import { jobHandlers } from "../src/server/jobs/handlers.js";
import { createWorker, type Worker } from "../src/server/jobs/worker.js";
import type { LogEntry } from "../src/server/log.js";
import {
	createMailers,
	type MailError,
	type OutgoingEmail,
	type TransportOptions,
} from "../src/server/notify/mailer.js";
import type { Resolve } from "../src/server/notify/webhook-url.js";
import type { MemberAccess } from "../src/shared/access.js";
import { totpCode } from "./totp.js";

export { totpCode };

/** The committed Drizzle Kit migrations, as `main.ts` finds them. */
export const migrationsFolder = fileURLToPath(new URL("../migrations", import.meta.url));

/**
 * A copy of the committed migrations as an older hub shipped them: the journal up to the migration `tag` included,
 * to build a database of that version and test the upgrade.
 */
export function migrationsUpTo(tag: string): string {
	const folder = join(tempDataDir(), "migrations");
	cpSync(migrationsFolder, folder, { recursive: true });
	const journalFile = join(folder, "meta", "_journal.json");
	const journal = JSON.parse(readFileSync(journalFile, "utf8")) as { entries: { tag: string }[] };
	const last = journal.entries.findIndex((entry) => entry.tag === tag);
	if (last === -1) throw new Error(`No migration ${tag}`);
	writeFileSync(journalFile, JSON.stringify({ ...journal, entries: journal.entries.slice(0, last + 1) }));
	return folder;
}

const cleanups: (() => void)[] = [];
afterEach(() => {
	for (const cleanup of cleanups.splice(0)) cleanup();
});

/** A new, empty data folder, removed after the test. */
export function tempDataDir(): string {
	const dataDir = mkdtempSync(join(tmpdir(), "fixthisplz-hub-"));
	cleanups.push(() => rmSync(dataDir, { recursive: true, force: true }));
	return dataDir;
}

/** A migrated database in a temporary data folder (or in `dataDir`, opened again), closed and removed after the test. */
export function testDatabase(dataDir = tempDataDir()): { db: HubDatabase; dataDir: string } {
	const db = openDatabase(dataDir, migrationsFolder);
	cleanups.unshift(() => db.$client.open && db.$client.close());
	return { db, dataDir };
}

/** The public URL every test hub runs at; browser writes must come from this origin. */
export const HUB_URL = "https://bugs.example.com";

/** The setup code `testApp()` gives its hub. */
export const SETUP_CODE = "test-setup-code";

/** The first admin `signedIn()` creates. */
export const ADMIN = { name: "Ada Admin", email: "ada@example.com", password: "correct horse battery" };

/**
 * A clock the test moves by hand, starting at `start`: by default ten minutes ahead of the real time, so the jobs
 * queued with the real time during the test (`enqueue()`) are due on it, even on a loaded machine where signing in
 * (scrypt) takes seconds.
 */
export function testClock(start = Date.now() + 600_000) {
	let current = start;
	return {
		now: () => new Date(current),
		advance: (ms: number) => {
			current += ms;
		},
	};
}

export type TestClock = ReturnType<typeof testClock>;

/**
 * Moves the clock by `advanceMs`, then runs the queue until nothing is due: what the worker would have done by then.
 * Tests never `start()` a worker.
 */
export async function runJobs(
	{ worker, clock }: { worker: Worker; clock: TestClock },
	{ advanceMs = 0 }: { advanceMs?: number } = {},
): Promise<void> {
	clock.advance(advanceMs);
	while ((await worker.runDue()) > 0) {}
}

/** The `SMTP_URL` of a test hub with e-mail: never connected to, the hub sends through `memoryMailer()`. */
export const TEST_SMTP_URL = "smtp://hub-user:smtp-password@mail.example.com:587";

/**
 * A mailer that keeps what it is given in `sent`, without a network; each error pushed on `failures` is thrown by one
 * send, in order.
 */
export function memoryMailer() {
	const sent: OutgoingEmail[] = [];
	const failures: MailError[] = [];
	return {
		sent,
		failures,
		async send(email: OutgoingEmail) {
			const failure = failures.shift();
			if (failure) throw failure;
			sent.push(email);
		},
	};
}

/** What `testApp()` calls outside services with unless given another: it never reaches the network. */
const noNetwork: Fetch = async () => {
	throw new TypeError("fetch failed: tests never reach the network");
};

/** One request a `rangeService()` got. */
export interface RangeRequest {
	url: string;
	headers: Headers;
}

/**
 * A fake of the breached-password range API (`GET …/range/<prefix>`), without a network: it answers the suffixes of
 * the `breached` passwords sharing the prefix asked (seen 7 times), among padding lines of count 0, as the real API
 * does with `Add-Padding`. `requests` lists what it got; `answer` replaces the whole answer (a failure, a timeout).
 */
export function rangeService(...breached: string[]) {
	const sha1 = (password: string) => createHash("sha1").update(password).digest("hex").toUpperCase();
	const service: { requests: RangeRequest[]; answer: Fetch | undefined; fetch: Fetch } = {
		requests: [],
		answer: undefined,
		fetch: async (url, init) => {
			service.requests.push({ url, headers: new Headers(init.headers) });
			if (service.answer) return service.answer(url, init);
			const prefix = url.slice(-5);
			const found = breached.map(sha1).filter((hash) => hash.startsWith(prefix));
			const padding = ["0018A45C4D1DEF81644B54AB7F969B88D65:0", "00D4F6E8FA6EECAD2A3AA415EEC418D38EC:0"];
			const lines = [...padding, ...found.map((hash) => `${hash.slice(5)}:7`)];
			return new Response(lines.join("\r\n"), { status: 200 });
		},
	};
	return service;
}

/** The public address `testApp()` resolves every host name to, so no test reaches the network's DNS. */
export const PUBLIC_ADDRESS = "93.184.215.14";

/** A resolver answering these addresses for every host. */
export const resolvesTo =
	(...addresses: string[]): Resolve =>
	async () =>
		addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));

/** One request a `webhookReceiver()` got. */
export interface ReceivedWebhook {
	headers: IncomingHttpHeaders;
	body: string;
}

/**
 * A local webhook receiver on 127.0.0.1 (a hub needs `FIXTHISPLZ_ALLOW_LOCAL_WEBHOOKS` to post to it), closed after
 * the test: `received` lists what it got; `answer` (204 by default) answers each request, and can be replaced.
 */
export async function webhookReceiver() {
	const receiver = {
		url: "",
		received: [] as ReceivedWebhook[],
		answer: (_request: IncomingMessage, response: ServerResponse) => {
			response.writeHead(204).end();
		},
	};
	const server = createServer((request, response) => {
		let body = "";
		request.on("data", (chunk) => {
			body += chunk;
		});
		request.on("end", () => {
			receiver.received.push({ headers: request.headers, body });
			receiver.answer(request, response);
		});
	});
	cleanups.push(() => {
		server.closeAllConnections();
		server.close();
	});
	await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
	receiver.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`;
	return receiver;
}

/**
 * A hub on a temporary database, with its configuration, every line it logged, and its queue's worker on a clock of
 * its own (`testClock()`; `runJobs()` runs the jobs its routes queue); `uiFolder` serves a dashboard
 * build, `widgetFolder` a widget CDN build, `env` adds environment variables (`FIXTHISPLZ_TRUST_PROXY`…). With `email`, e-mails are on (`TEST_SMTP_URL`);
 * without, they are off until a mail server is saved in Settings → E-mail. Either way they go to `mailer`
 * (`memoryMailer()`), and `mailerBuilds` lists each mailer the hub built (its transport options and sender).
 * Host names resolve with `resolve`, every one to `PUBLIC_ADDRESS` by default; outside services are called with
 * `fetchOutside` (a `rangeService()`'s `fetch`), which by default fails as if offline. `dataDir` opens a test hub's data
 * folder again, as a restart does (give its secret in `env`); `lifecycle.stopping` set marks the hub as stopping.
 */
export function testApp({
	uiFolder,
	widgetFolder,
	env = {},
	email = false,
	resolve = resolvesTo(PUBLIC_ADDRESS),
	fetchOutside = noNetwork,
	dataDir: existing,
}: {
	uiFolder?: string;
	widgetFolder?: string;
	env?: Record<string, string>;
	email?: boolean;
	resolve?: Resolve;
	fetchOutside?: Fetch;
	dataDir?: string;
} = {}) {
	const { db, dataDir } = testDatabase(existing);
	const config: Config = loadConfig({
		FIXTHISPLZ_SECRET: randomBytes(32).toString("base64"),
		FIXTHISPLZ_URL: HUB_URL,
		FIXTHISPLZ_DATA_DIR: dataDir,
		...(email && { SMTP_URL: TEST_SMTP_URL }),
		...env,
	});
	const logs: LogEntry[] = [];
	const log = (entry: LogEntry) => logs.push(entry);
	const mailer = memoryMailer();
	const mailerBuilds: { options: TransportOptions; from: string }[] = [];
	const mailers = createMailers({
		db,
		config,
		log,
		build: (options, from) => {
			mailerBuilds.push({ options, from });
			return { send: mailer.send, close: () => {} };
		},
	});
	const clock = testClock();
	const handlers = jobHandlers({ db, config, mailers, resolve, log });
	const worker = createWorker({
		db,
		handlers,
		log,
		now: clock.now,
		random: () => 0.5,
	});
	const later = createLater(log);
	const lifecycle = { stopping: false };
	const app = createApp({
		db,
		migrationsFolder,
		config,
		log,
		setupCode: SETUP_CODE,
		uiFolder,
		widgetFolder,
		mailers,
		queue: worker,
		handlers,
		resolve,
		fetchOutside,
		later,
		lifecycle,
	});
	return { app, db, config, logs, worker, clock, mailer, mailerBuilds, handlers, later, lifecycle };
}

type TestApp = ReturnType<typeof testApp>["app"];

/** Options of `call()`: a JSON body, the session to send, and where the request comes from. */
export interface CallOptions {
	body?: unknown;
	session?: TestSession;
	/** The `Origin` header; the hub's own origin by default, `null` to leave it out. */
	origin?: string | null;
	/** Overrides the session's CSRF token; `null` leaves the header out. */
	csrfToken?: string | null;
	/** The client's socket address, as `@hono/node-server` reports it. */
	address?: string;
	headers?: Record<string, string>;
	/** A personal API key, sent as `Authorization: Bearer <key>` (`keyFor()`). */
	key?: string;
}

/** A signed-in browser: its cookie and the CSRF token the hub gave it. */
export interface TestSession {
	cookie: string;
	csrfToken: string;
}

/** Sends a request to the hub as the dashboard does: JSON, from the hub's origin, with the session's cookie and CSRF token. */
export async function call(app: TestApp, method: string, path: string, options: CallOptions = {}): Promise<Response> {
	const headers = new Headers(options.headers);
	const origin = options.origin === undefined ? HUB_URL : options.origin;
	if (origin !== null) headers.set("origin", origin);
	if (options.body !== undefined) headers.set("content-type", "application/json");
	if (options.session) headers.set("cookie", options.session.cookie);
	if (options.key) headers.set("authorization", `Bearer ${options.key}`);
	const csrfToken = options.csrfToken === undefined ? options.session?.csrfToken : options.csrfToken;
	if (csrfToken && method !== "GET") headers.set("x-csrf-token", csrfToken);
	const body = options.body === undefined ? undefined : JSON.stringify(options.body);
	const env = { incoming: { socket: { remoteAddress: options.address ?? "203.0.113.1" } } };
	return app.request(`${HUB_URL}${path}`, { method, headers, body }, env);
}

/** The `Cookie` header a browser would send back after this response. */
export function cookieOf(response: Response): string {
	return response.headers
		.getSetCookie()
		.map((cookie) => cookie.split(";")[0])
		.join("; ");
}

/** Reads the session a successful setup, sign-in or password change answered with. */
export async function sessionOf(response: Response): Promise<TestSession> {
	expect(response.ok).toBe(true);
	const body = (await response.json()) as { csrfToken: string };
	return { cookie: cookieOf(response), csrfToken: body.csrfToken };
}

/** Creates the first admin (`ADMIN`) through the setup and returns their session. */
export async function signedIn(app: TestApp): Promise<TestSession> {
	return sessionOf(await call(app, "POST", "/api/v1/setup", { body: { code: SETUP_CODE, ...ADMIN } }));
}

/** Signs `ADMIN` in once more, as from another browser. */
export async function signInAgain(app: TestApp): Promise<TestSession> {
	return sessionOf(
		await call(app, "POST", "/api/v1/sign-in", { body: { email: ADMIN.email, password: ADMIN.password } }),
	);
}

/** The password of every member `memberSignedIn()` creates. */
export const MEMBER_PASSWORD = "member horse battery";

/**
 * Creates a member with this access (none: no `member_access` row) and a password account, signs them in, and returns
 * their session; `email` tells several members apart.
 */
export async function memberSignedIn(
	{ app, db }: { app: TestApp; db: HubDatabase },
	access: MemberAccess | null,
	email = "mia@example.com",
): Promise<TestSession> {
	const passwordHash = await hashPassword(MEMBER_PASSWORD);
	const userId = insertAccount(db, { name: "Mia Member", email, role: "member", passwordHash });
	if (access) replaceMemberAccess(db, userId, access);
	return sessionOf(await call(app, "POST", "/api/v1/sign-in", { body: { email, password: MEMBER_PASSWORD } }));
}

/**
 * Creates a personal API key through `POST /me/keys` for the person of `session` (whose password is `password`:
 * `ADMIN`'s by default), read-only or not, expiring in 90 days unless `expiresAt` says otherwise; returns its secret.
 */
export async function keyFor(
	app: TestApp,
	session: TestSession,
	{
		password = ADMIN.password,
		readOnly = false,
		expiresAt = new Date(Date.now() + 90 * 86_400_000).toISOString(),
		name = "Script",
	}: { password?: string; readOnly?: boolean; expiresAt?: string | null; name?: string } = {},
): Promise<string> {
	const response = await call(app, "POST", "/api/v1/me/keys", {
		session,
		body: { name, readOnly, expiresAt, password },
	});
	expect(response.status).toBe(201);
	return ((await response.json()) as { secret: string }).secret;
}

/**
 * Turns two-factor on for the person of `session` (whose password is `password`, `ADMIN`'s by default) through the
 * profile's routes: answers the secret to type codes from, the recovery codes, and the new session of this browser.
 */
export async function turnOnTwoFactor(app: TestApp, session: TestSession, password = ADMIN.password) {
	const setup = await call(app, "POST", "/api/v1/me/two-factor/setup", { session, body: { password } });
	expect(setup.status).toBe(200);
	const { secret } = (await setup.json()) as { secret: string };
	const confirm = await call(app, "POST", "/api/v1/me/two-factor/confirm", {
		session,
		body: { code: totpCode(secret) },
	});
	expect(confirm.status).toBe(200);
	const body = (await confirm.json()) as { me: { csrfToken: string }; recoveryCodes: string[] };
	const cookie = cookieOf(confirm);
	return { secret, recoveryCodes: body.recoveryCodes, session: { cookie, csrfToken: body.me.csrfToken } };
}
