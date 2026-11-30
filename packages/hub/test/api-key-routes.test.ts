import { describe, expect, it } from "vitest";
import { listAudit } from "../src/server/audit.js";
import { ADMIN, call, keyFor, MEMBER_PASSWORD, memberSignedIn, runJobs, signedIn, testApp } from "./helpers.js";

const json = async (response: Response) => ({ status: response.status, body: await response.json() });
const DAY = 86_400_000;
const inDays = (days: number) => new Date(Date.now() + days * DAY).toISOString();

async function hubWithAdmin(options: { email?: boolean } = {}) {
	const hub = testApp(options);
	const admin = await signedIn(hub.app);
	return { hub, admin };
}

const newKey = (overrides: object = {}) => ({
	name: "Exports",
	readOnly: true,
	expiresAt: inDays(90),
	password: ADMIN.password,
	...overrides,
});

describe("POST /api/v1/me/keys", () => {
	it("creates a key, answering its secret this once and the key as lists show it", async () => {
		const { hub, admin } = await hubWithAdmin();

		const created = await json(await call(hub.app, "POST", "/api/v1/me/keys", { session: admin, body: newKey() }));

		expect(created).toEqual({
			status: 201,
			body: {
				key: {
					id: expect.any(Number),
					name: "Exports",
					prefix: created.body.secret.slice(0, 11),
					readOnly: true,
					createdAt: expect.any(String),
					expiresAt: expect.any(String),
					lastUsedAt: null,
				},
				secret: expect.stringMatching(/^sk_/),
			},
		});
		const listed = await json(await call(hub.app, "GET", "/api/v1/me/keys", { session: admin }));
		expect(listed).toEqual({
			status: 200,
			body: { keys: [created.body.key], limits: { keysPerPerson: 10, maxLifetimeDays: 365 } },
		});
		expect(JSON.stringify(listed.body)).not.toContain(created.body.secret);
	});

	it("needs the password, a name of 1 to 60 characters, and an expiry within the longest lifetime", async () => {
		const { hub, admin } = await hubWithAdmin();
		const send = (body: object) => call(hub.app, "POST", "/api/v1/me/keys", { session: admin, body });

		expect((await json(await send(newKey({ password: "wrong password!" })))).body.code).toBe("hub_password_invalid");
		for (const wrong of [
			newKey({ name: " " }),
			newKey({ name: "x".repeat(61) }),
			newKey({ expiresAt: inDays(366) }),
			newKey({ expiresAt: null }),
			newKey({ expiresAt: new Date(Date.now() - 1000).toISOString() }),
		]) {
			expect(await json(await send(wrong))).toMatchObject({ status: 400, body: { code: "hub_invalid_request" } });
		}
		await call(hub.app, "PATCH", "/api/v1/settings/security", {
			session: admin,
			body: { apiKeyMaxLifetimeDays: null },
		});
		expect((await send(newKey({ expiresAt: null }))).status).toBe(201);
	});

	it("refuses a key past the keys per person, until one is revoked", async () => {
		const { hub, admin } = await hubWithAdmin();
		await call(hub.app, "PATCH", "/api/v1/settings/security", { session: admin, body: { apiKeysPerPerson: 1 } });
		const first = await json(await call(hub.app, "POST", "/api/v1/me/keys", { session: admin, body: newKey() }));

		expect(await json(await call(hub.app, "POST", "/api/v1/me/keys", { session: admin, body: newKey() }))).toEqual({
			status: 409,
			body: { code: "hub_key_limit", message: expect.any(String) },
		});
		await call(hub.app, "DELETE", `/api/v1/me/keys/${first.body.key.id}`, { session: admin });
		expect((await call(hub.app, "POST", "/api/v1/me/keys", { session: admin, body: newKey() })).status).toBe(201);
	});

	it("e-mails the owner, in their language, and audits the creation without the secret", async () => {
		const { hub, admin } = await hubWithAdmin({ email: true });
		await call(hub.app, "PATCH", "/api/v1/me", { session: admin, body: { language: "fr" } });

		const created = await json(await call(hub.app, "POST", "/api/v1/me/keys", { session: admin, body: newKey() }));
		await runJobs(hub);

		const email = hub.mailer.sent.at(-1);
		expect(email?.to).toBe(ADMIN.email);
		expect(email?.subject).toBe("[FixThisPlz] Une nouvelle clé d’API a été créée");
		expect(email?.text).toContain("Exports");
		expect(email?.text).toContain(created.body.key.prefix);
		expect(email?.text).not.toContain(created.body.secret);
		const [entry] = listAudit(hub.db, { group: "api_keys" }).entries;
		expect(entry).toMatchObject({
			action: "api_key.created",
			actor: { name: ADMIN.name },
			data: { name: "Exports", readOnly: true, expiresAt: expect.any(String) },
		});
		expect(JSON.stringify(entry)).not.toContain(created.body.secret);
	});
});

describe("DELETE /api/v1/me/keys/{id}", () => {
	it("revokes one's own key, audited, and answers 404 for another person's", async () => {
		const { hub, admin } = await hubWithAdmin();
		const member = await memberSignedIn(hub, null);
		const created = await json(await call(hub.app, "POST", "/api/v1/me/keys", { session: admin, body: newKey() }));
		const path = `/api/v1/me/keys/${created.body.key.id}`;

		expect((await json(await call(hub.app, "DELETE", path, { session: member }))).status).toBe(404);
		expect((await call(hub.app, "DELETE", path, { session: admin })).status).toBe(204);
		expect((await call(hub.app, "DELETE", path, { session: admin })).status).toBe(404);
		expect(listAudit(hub.db, { group: "api_keys" }).entries[0]).toMatchObject({
			action: "api_key.revoked",
			data: { name: "Exports", by: "owner" },
		});
	});
});

describe("GET, DELETE /api/v1/api-keys", () => {
	it("lists every key with its owner and revokes any of them, for admins only", async () => {
		const { hub, admin } = await hubWithAdmin();
		const member = await memberSignedIn(hub, null);
		await keyFor(hub.app, member, { password: MEMBER_PASSWORD, name: "Mia's" });
		await keyFor(hub.app, admin, { name: "Ada's" });

		const listed = await json(await call(hub.app, "GET", "/api/v1/api-keys", { session: admin }));

		expect(listed.status).toBe(200);
		expect(
			listed.body.keys.map((key: { name: string; owner: { name: string } }) => [key.name, key.owner.name]),
		).toEqual([
			["Mia's", "Mia Member"],
			["Ada's", ADMIN.name],
		]);
		expect((await json(await call(hub.app, "GET", "/api/v1/api-keys", { session: member }))).body.code).toBe(
			"hub_forbidden",
		);
		const miaKey = listed.body.keys[0].id;
		expect((await call(hub.app, "DELETE", `/api/v1/api-keys/${miaKey}`, { session: member })).status).toBe(403);
		expect((await call(hub.app, "DELETE", `/api/v1/api-keys/${miaKey}`, { session: admin })).status).toBe(204);
		expect((await call(hub.app, "DELETE", `/api/v1/api-keys/${miaKey}`, { session: admin })).status).toBe(404);
		expect(listAudit(hub.db, { group: "api_keys" }).entries[0]).toMatchObject({
			action: "api_key.revoked",
			actor: { name: ADMIN.name },
			data: { name: "Mia's", by: "admin" },
		});
	});

	it("loses the keys of a deleted person with them", async () => {
		const { hub, admin } = await hubWithAdmin();
		const member = await memberSignedIn(hub, null);
		const secret = await keyFor(hub.app, member, { password: MEMBER_PASSWORD });
		const [mia] = (await json(await call(hub.app, "GET", "/api/v1/api-keys", { session: admin }))).body.keys;

		await call(hub.app, "DELETE", `/api/v1/users/${mia.owner.id}`, { session: admin });

		expect((await json(await call(hub.app, "GET", "/api/v1/api-keys", { session: admin }))).body.keys).toEqual([]);
		expect((await call(hub.app, "GET", "/api/v1/me", { key: secret })).status).toBe(401);
	});
});
