import { expect, test } from "@playwright/test";
import { fr } from "../src/ui/messages.fr.js";
import { messages } from "../src/ui/messages.js";
import { type HubSeed, openPage, PAGE_NAMES, readSeed, sidewaysOverflow, WIDTHS } from "./pages.js";

// Each page in each language, French texts being longer: the browser asks for it, the admin having chosen none.
const LANGUAGES = [
	{ language: "en", locale: "en-US", text: messages },
	{ language: "fr", locale: "fr-FR", text: fr },
] as const;

// One test per page, in parallel; they only read what the setup project seeded.
test.describe.configure({ mode: "parallel" });

let seed: HubSeed;

test.beforeAll(() => {
	seed = readSeed();
});

// One test per page and width, so a failure names both.
for (const { language, locale, text } of LANGUAGES) {
	for (const name of PAGE_NAMES) {
		for (const width of WIDTHS) {
			test(`${name} in ${language} at ${width} px fits its width`, async ({ browser }) => {
				const { context, page } = await openPage(browser, seed, name, { width, text, locale });
				try {
					await expect(page.locator("html")).toHaveAttribute("lang", language);
					expect(await sidewaysOverflow(page)).toEqual([]);
				} finally {
					await context.close();
				}
			});
		}
	}
}
