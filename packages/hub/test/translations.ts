import { expect } from "vitest";

/** Texts that are the same word in English and French: names, and words French borrows. */
const SAME_IN_FRENCH = new Set([
	"E-mail",
	"Webhook",
	"Webhooks",
	"Slack",
	"Discord",
	"Teams",
	"JSON",
	"CSV",
	"API",
	"FixThisPlz",
	"Description",
	"Page",
	"Note",
	"Notes",
	"Session",
	"Sessions",
	"Sections",
	"Public",
	"Type",
	"Admin",
	"admin",
	"Audit",
	"Widget",
	"Invitation",
	"Invitations",
	"Notifications",
	"Mentions",
	"Statut",
	"Total",
	"Date",
	"Format",
	"Ok",
	"OK",
	"Signature",
	"Port",
	"Code",
	"Message",
	"SMTP",
	"URL",
	"Contexte",
	"Navigation",
	"Actions",
	"Action",
	"Console",
	"Source",
	"Mention",
	"Dates",
	"—",
	"1-65535",
	"STARTTLS",
	"TLS",
	"Maintenance",
	"minutes",
	"s",
	"min",
	"h",
	"h UTC",
	"Orange",
	"order_id",
	"https://www.example.com",
	"Microsoft Teams",
	"Test",
]);

// The samples a text's function is called with: a number, else a string, else a list (for those that need them).
const SAMPLES = [2, "Ada", ["Ada", "Grace"]] as const;

function sample(text: (...args: unknown[]) => unknown, path: string): unknown {
	for (const value of SAMPLES) {
		try {
			return text(...Array.from({ length: text.length }, () => value));
		} catch {}
	}
	throw new Error(`${path}: the function throws with every sample`);
}

type Leaf = { path: string; english: unknown; french: unknown };

function leaves(english: unknown, french: unknown, path: string): Leaf[] {
	if (typeof english === "function" && typeof french === "function") {
		expect.soft(french.length, `${path}: arguments`).toBe(english.length);
		return [{ path, english: sample(english as () => unknown, path), french: sample(french as () => unknown, path) }];
	}
	if (english && typeof english === "object" && french && typeof french === "object") {
		expect.soft(Object.keys(french).sort(), `${path}: keys`).toEqual(Object.keys(english).sort());
		return Object.keys(english).flatMap((key) =>
			leaves((english as Record<string, unknown>)[key], (french as Record<string, unknown>)[key], `${path}.${key}`),
		);
	}
	return [{ path, english, french }];
}

/**
 * Checks a French object of texts against its English one: the same keys at every depth, functions taking as many
 * arguments, no empty text, no text left in English (outside `SAME_IN_FRENCH` and `alsoSame`), and French typography
 * (a narrow no-break space before `: ; ? !`, never an ASCII space; no straight quote or apostrophe).
 */
export function expectFrenchTranslation(english: object, french: object, alsoSame: string[] = []): void {
	for (const { path, english: en, french: fr } of leaves(english, french, "")) {
		if (typeof en !== "string") {
			expect.soft(typeof fr, path).toBe(typeof en);
			continue;
		}
		expect.soft(typeof fr, path).toBe("string");
		const text = fr as string;
		if (en === "") {
			expect.soft(text, path).toBe("");
			continue;
		}
		expect.soft(text.trim(), `${path}: empty`).not.toBe("");
		if (!SAME_IN_FRENCH.has(en) && !alsoSame.includes(path)) expect.soft(text, `${path}: still English`).not.toBe(en);
		expect.soft(text, `${path}: a space before : ; ? or ! must be narrow and no-break`).not.toMatch(/[  ][:;?!](\s|$)/);
		expect.soft(text, `${path}: straight quote`).not.toMatch(/["']/);
	}
}
