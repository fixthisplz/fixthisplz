import { describe, expect, it } from "vitest";
import { hubErrors } from "../../src/shared/errors.js";
import { ApiError } from "../../src/ui/api.js";
import { fr } from "../../src/ui/messages.fr.js";
import { errorMessage, messages } from "../../src/ui/messages.js";
import { expectFrenchTranslation } from "../translations.js";

describe("errorMessage", () => {
	it.each([
		["hub_sign_in_failed", messages.errors.hub_sign_in_failed],
		["hub_sign_in_locked", messages.errors.hub_sign_in_locked],
		["hub_setup_code_invalid", messages.errors.hub_setup_code_invalid],
		["hub_password_invalid", messages.errors.hub_password_invalid],
		["hub_password_breached", messages.errors.hub_password_breached],
		["hub_csrf_invalid", messages.errors.hub_csrf_invalid],
		["hub_origin_refused", messages.errors.hub_origin_refused],
		["hub_unauthenticated", messages.errors.hub_unauthenticated],
		["hub_internal_error", messages.errors.hub_internal_error],
	])("gives the dashboard's text for %s", (code, text) => {
		expect(errorMessage(new ApiError(400, code, "server text"))).toBe(text);
	});

	it("tells a tab whose session changed in another tab to reload", () => {
		expect(errorMessage(new ApiError(403, "hub_csrf_invalid", "server text"))).toMatch(/another tab.*reload/i);
	});

	it("never shows the server's own text for a code it does not know", () => {
		expect(errorMessage(new ApiError(500, "hub_something_new", "stack trace"))).toBe(messages.errors.unexpected);
	});

	it("explains a network failure", () => {
		expect(errorMessage(new TypeError("Failed to fetch"))).toBe(messages.errors.unexpected);
	});
});

describe("the French dashboard", () => {
	it("has every text in French, with French typography", () => {
		// Texts whose French reads the same for the samples given: names, numbers, words French shares.
		expectFrenchTranslation(messages, fr, [
			".locale",
			".profile.notifications.choiceLabel",
			".reportList.scoped",
			".audit.retention.closedInvitations",
			".audit.sealed.webhooks",
			".webhooks.editTitle",
			// The CSS unit, and the widget's "bug" icon, a word French uses.
			".projects.pixels",
			".projects.icons.bug",
		]);
	});

	it("explains every error code the hub answers, in both languages", () => {
		for (const { code } of Object.values(hubErrors)) {
			expect(Object.keys(messages.errors), code).toContain(code);
		}
	});
});
