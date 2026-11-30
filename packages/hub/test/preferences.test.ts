import { describe, expect, it } from "vitest";
import { insertAccount } from "../src/server/auth/accounts.js";
import { userPreferences } from "../src/server/db/schema/index.js";
import { changePreferences, readPreferences } from "../src/server/preferences.js";
import { DEFAULT_PREFERENCES } from "../src/shared/account.js";
import { testDatabase } from "./helpers.js";

function withPeople() {
	const { db } = testDatabase();
	const person = (email: string) => insertAccount(db, { name: email, email, role: "member", passwordHash: "unused" });
	return { db, ada: person("ada@example.com"), bob: person("bob@example.com") };
}

describe("readPreferences()", () => {
	it("answers the defaults, the columns' own (tips shown), for someone who never changed anything", () => {
		const { db, ada } = withPeople();

		expect(readPreferences(db, ada)).toEqual(DEFAULT_PREFERENCES);
		db.insert(userPreferences).values({ userId: ada }).run();
		expect(readPreferences(db, ada)).toEqual(DEFAULT_PREFERENCES);
	});
});

describe("changePreferences()", () => {
	it("stores a change in one row per person and answers every option", () => {
		const { db, ada } = withPeople();

		expect(changePreferences(db, ada, { closeReportOnClickOutside: true })).toEqual({
			closeReportOnClickOutside: true,
			showTips: true,
		});
		expect(changePreferences(db, ada, { closeReportOnClickOutside: false, showTips: false })).toEqual({
			closeReportOnClickOutside: false,
			showTips: false,
		});
		expect(db.select().from(userPreferences).all()).toEqual([
			{ userId: ada, closeReportOnClickOutside: false, language: null, showTips: false },
		]);
	});

	it("leaves the other people's options alone", () => {
		const { db, ada, bob } = withPeople();
		changePreferences(db, bob, { closeReportOnClickOutside: true });

		changePreferences(db, ada, { closeReportOnClickOutside: false });

		expect(readPreferences(db, bob)).toEqual({ closeReportOnClickOutside: true, showTips: true });
	});
});
