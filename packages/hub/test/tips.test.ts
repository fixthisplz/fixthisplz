import { describe, expect, it } from "vitest";
import { insertAccount } from "../src/server/auth/accounts.js";
import { dismissedTips, user } from "../src/server/db/schema/index.js";
import { dismissTip, readTips } from "../src/server/tips.js";
import { call, memberSignedIn, signedIn, testApp, testDatabase } from "./helpers.js";

const json = async (response: Response) => ({ status: response.status, body: await response.json() });

async function hubWithPeople() {
	const hub = testApp();
	const admin = await signedIn(hub.app);
	const member = await memberSignedIn(hub, null);
	return { hub, admin, member };
}

describe("/api/v1/me/tips", () => {
	it("shows every tip until one is hidden, for that person only, and shows them again", async () => {
		const { hub, admin, member } = await hubWithPeople();

		const first = await json(await call(hub.app, "GET", "/api/v1/me/tips", { session: admin }));
		const hidden = await call(hub.app, "POST", "/api/v1/me/tips/triage-first/dismiss", { session: admin });
		await call(hub.app, "POST", "/api/v1/me/tips/triage-first/dismiss", { session: admin });
		const after = await json(await call(hub.app, "GET", "/api/v1/me/tips", { session: admin }));
		const theirs = await json(await call(hub.app, "GET", "/api/v1/me/tips", { session: member }));
		const shown = await call(hub.app, "DELETE", "/api/v1/me/tips", { session: admin });
		const again = await json(await call(hub.app, "GET", "/api/v1/me/tips", { session: admin }));

		expect(first).toEqual({ status: 200, body: { enabled: true, dismissed: [] } });
		expect(hidden.status).toBe(204);
		expect(after.body).toEqual({ enabled: true, dismissed: ["triage-first"] });
		expect(theirs.body).toEqual({ enabled: true, dismissed: [] });
		expect(shown.status).toBe(204);
		expect(again.body.dismissed).toEqual([]);
	});

	it("refuses an unknown tip", async () => {
		const { hub, admin } = await hubWithPeople();

		const answer = await json(await call(hub.app, "POST", "/api/v1/me/tips/be-nice/dismiss", { session: admin }));

		expect(answer.body.code).toBe("hub_invalid_request");
	});

	it("is off for everyone when the hub hides the tips, and for one person who turned them off", async () => {
		const { hub, admin, member } = await hubWithPeople();
		const enabled = async (session: typeof admin) =>
			[
				(await json(await call(hub.app, "GET", "/api/v1/me/tips", { session }))).body.enabled,
				(await json(await call(hub.app, "GET", "/api/v1/me", { session }))).body.tips.enabled,
			] as const;

		await call(hub.app, "PATCH", "/api/v1/me/preferences", { session: member, body: { showTips: false } });
		expect([await enabled(admin), await enabled(member)]).toEqual([
			[true, true],
			[false, false],
		]);
		await call(hub.app, "PATCH", "/api/v1/settings/general", { session: admin, body: { tipsEnabled: false } });
		expect(await enabled(admin)).toEqual([false, false]);
	});
});

describe("dismissed tips", () => {
	it("go with the person", () => {
		const { db } = testDatabase();
		const ada = insertAccount(db, { name: "Ada", email: "ada@example.com", role: "admin", passwordHash: "x" });
		dismissTip(db, ada, "retention");
		expect(readTips(db, ada).dismissed).toEqual(["retention"]);

		db.delete(user).run();

		expect(db.select().from(dismissedTips).all()).toEqual([]);
	});
});
