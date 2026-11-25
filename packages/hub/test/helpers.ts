import { randomBytes } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { hashPassword } from "better-auth/crypto";
import { afterEach, expect } from "vitest";
import { replaceMemberAccess } from "../src/server/access.js";
import { createApp } from "../src/server/app.js";
import { insertAccount } from "../src/server/auth/accounts.js";
import { type Config, loadConfig } from "../src/server/config.js";
import { type HubDatabase, openDatabase } from "../src/server/db/database.js";
import type { LogEntry } from "../src/server/log.js";
import type { MemberAccess } from "../src/shared/access.js";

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

/** A migrated database in a temporary data folder, closed and removed after the test. */
export function testDatabase(): { db: HubDatabase; dataDir: string } {
	const dataDir = tempDataDir();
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
 * A hub on a temporary database, with its configuration and every line it logged; `uiFolder` serves a dashboard build,
 * `env` adds environment variables (`FIXTHISPLZ_TRUST_PROXY`…).
 */
export function testApp({ uiFolder, env = {} }: { uiFolder?: string; env?: Record<string, string> } = {}) {
	const { db, dataDir } = testDatabase();
	const config: Config = loadConfig({
		FIXTHISPLZ_SECRET: randomBytes(32).toString("base64"),
		FIXTHISPLZ_URL: HUB_URL,
		FIXTHISPLZ_DATA_DIR: dataDir,
		...env,
	});
	const logs: LogEntry[] = [];
	const app = createApp({
		db,
		migrationsFolder,
		config,
		log: (entry) => logs.push(entry),
		setupCode: SETUP_CODE,
		uiFolder,
	});
	return { app, db, config, logs };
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
