import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { fr } from "../src/ui/messages.fr.js";
import { type HubSeed, openPage, PAGE_NAMES, readSeed } from "./pages.js";

/** Spec §9: WCAG 2.2 AA. */
const TAGS = ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"];

/**
 * Rules axe may not judge on a page, each with why. Keep it short: a real problem is fixed, not listed here.
 */
const EXCEPTIONS: { page: RegExp; rule: string }[] = [];

/**
 * Every page at 1280 px in both themes, then on a phone and at 320 px (reflow, WCAG 1.4.10) in the light one; in
 * French at 1280 and 320 px too, its texts and placeholders being other sizes.
 */
const VIEWS = [
	{ width: 1280, colorScheme: "light", language: "en" },
	{ width: 1280, colorScheme: "dark", language: "en" },
	{ width: 390, colorScheme: "light", language: "en" },
	{ width: 320, colorScheme: "light", language: "en" },
	{ width: 1280, colorScheme: "light", language: "fr" },
	{ width: 320, colorScheme: "light", language: "fr" },
] as const;

// One test per page, in parallel; they only read what the setup project seeded.
test.describe.configure({ mode: "parallel" });

let seed: HubSeed;

test.beforeAll(() => {
	seed = readSeed();
});

for (const name of PAGE_NAMES) {
	for (const { width, colorScheme, language } of VIEWS) {
		test(`${name} in ${language} at ${width} px in the ${colorScheme} theme has no axe violation`, async ({
			browser,
		}) => {
			// The API reference is one long page: axe needs about 25 s for it alone, more beside the other tests.
			test.slow(name.startsWith("API reference"));
			const french = language === "fr" ? { text: fr, locale: "fr-FR" } : {};
			const { context, page } = await openPage(browser, seed, name, { width, colorScheme, ...french });
			try {
				const skipped = EXCEPTIONS.filter((exception) => exception.page.test(name)).map(({ rule }) => rule);
				const { violations } = await new AxeBuilder({ page }).withTags(TAGS).disableRules(skipped).analyze();
				expect(
					violations.map(({ id, help, nodes }) => ({ id, help, targets: nodes.map(({ target }) => target.join(" ")) })),
				).toEqual([]);
			} finally {
				await context.close();
			}
		});
	}
}
