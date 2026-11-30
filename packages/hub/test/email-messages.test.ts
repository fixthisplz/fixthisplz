import { describe, expect, it } from "vitest";
import { emailMessages } from "../src/server/notify/email-messages.js";
import { expectFrenchTranslation } from "./translations.js";

describe("emailMessages", () => {
	it("has every text in French, with French typography", () => {
		// "2 minutes" is French too.
		expectFrenchTranslation(emailMessages("en"), emailMessages("fr"), [".duration"]);
	});

	it("counts in each language", () => {
		expect(emailMessages("en").duration(1)).toBe("1 minute");
		expect(emailMessages("en").duration(120)).toBe("2 hours");
		expect(emailMessages("fr").duration(60)).toBe("1 heure");
		expect(emailMessages("fr").assigned.body("Ada", 2, "Shop")).toBe("Ada vous a attribué 2 signalements de Shop.");
	});
});
