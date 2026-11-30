import { describe, expect, it } from "vitest";
import {
	apiKeyCreatedEmail,
	assignedEmail,
	cutText,
	escapeHtml,
	invitationEmail,
	mentionedEmail,
	newReportEmail,
	passwordChangedEmail,
	passwordResetEmail,
	signInLinkEmail,
	testEmail,
	twoFactorDisabledEmail,
} from "../src/server/notify/email-templates.js";
import { HUB_URL } from "./helpers.js";

const hub = { name: "Acme <bugs>", url: HUB_URL, language: "en" } as const;
const project = { id: 3, name: "Shop & co" };
const report = { id: 41, number: 12, pageUrl: "https://shop.example/cart?x=<b>", excerpt: "<script>alert(1)</script>" };

describe("escapeHtml() and cutText()", () => {
	it("escapes the five HTML characters", () => {
		expect(escapeHtml(`<a href="x">'&'</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;");
	});

	it("cuts a text to its length with an ellipsis included, and gives nothing at 0", () => {
		expect(cutText("abcdef", 10)).toBe("abcdef");
		expect(cutText("abcdef", 6)).toBe("abcdef");
		expect(cutText("abcdef", 4)).toBe("abc…");
		expect(cutText("abcdef", 0)).toBe("");
	});
});

describe("account e-mails", () => {
	it("an invitation names the inviter, the role and the link, with the hub name in the subject", () => {
		const email = invitationEmail(hub, {
			inviter: "Ada <Admin>",
			role: "member",
			link: `${HUB_URL}/invitations/token`,
			expiresAt: new Date("2026-12-03T10:00:00Z"),
		});
		expect(email.subject).toBe("[Acme <bugs>] Ada <Admin> invited you to join the team");
		expect(email.text).toContain(`${HUB_URL}/invitations/token`);
		expect(email.text).toContain("as a member");
		expect(email.html).toContain(`href="${HUB_URL}/invitations/token"`);
		expect(email.html).toContain("Ada &lt;Admin&gt;");
		expect(email.html).not.toContain("<Admin>");
		expect(email.headers).toEqual({});
	});

	it("an invitation without an inviter still reads", () => {
		const email = invitationEmail(hub, { inviter: null, role: "admin", link: "x", expiresAt: new Date() });
		expect(email.subject).toBe("[Acme <bugs>] You are invited to join the team");
		expect(email.text).toContain("as an admin");
	});

	it("password changed and test e-mails have no opt-out", () => {
		for (const email of [passwordChangedEmail(hub, { name: "Ada" }), testEmail(hub)]) {
			expect(email.subject.startsWith("[Acme <bugs>] ")).toBe(true);
			expect(email.headers).toEqual({});
			expect(email.text).not.toContain("/profile/notifications");
			expect(email.html).toContain(`href="${HUB_URL}`);
		}
	});
});

describe("API key created", () => {
	it("names the key and its prefix, links to the profile's keys, in English and French, with no opt-out", () => {
		const key = { name: "Ada", keyName: "Nightly <export>", prefix: "sk_abcd1234" };

		const english = apiKeyCreatedEmail(hub, key);
		const french = apiKeyCreatedEmail({ ...hub, language: "fr" }, key);

		expect(english.subject).toBe("[Acme <bugs>] A new API key was created");
		expect(english.text).toContain("“Nightly <export>” (sk_abcd1234…)");
		expect(english.html).toContain("Nightly &lt;export&gt;");
		expect(english.html).toContain(`href="${HUB_URL}/profile/keys"`);
		expect(english.headers).toEqual({});
		expect(french.subject).toBe("[Acme <bugs>] Une nouvelle clé d’API a été créée");
		expect(french.text).toContain("«\u202fNightly <export>\u202f» (sk_abcd1234…)");
	});
});

describe("twoFactorDisabledEmail()", () => {
	it("says who turned two-factor off, in English and French, with no opt-out", () => {
		const self = twoFactorDisabledEmail(hub, { name: "Ada", by: "self" });
		const admin = twoFactorDisabledEmail(hub, { name: "Ada", by: "admin" });
		const system = twoFactorDisabledEmail({ ...hub, language: "fr" }, { name: "Ada", by: "system" });

		expect(self.subject).toBe("[Acme <bugs>] Two-factor was turned off on your account");
		expect(self.text).not.toMatch(/by an admin|when the hub started/);
		expect(admin.text).toContain("turned off on your account on Acme <bugs> by an admin");
		expect(admin.headers).toEqual({});
		expect(system.subject).toBe("[Acme <bugs>] La double authentification a été désactivée sur votre compte");
		expect(system.text).toContain("au démarrage du hub");
	});
});

describe("e-mailed links", () => {
	it("a password reset gives its link, how long it works, and what to do when one did not ask", () => {
		const email = passwordResetEmail(hub, { name: "Ada", link: `${HUB_URL}/reset-password/tok`, minutes: 30 });

		expect(email.subject).toBe("[Acme <bugs>] Reset your password");
		expect(email.text).toContain(`${HUB_URL}/reset-password/tok`);
		expect(email.text).toContain("for 30 minutes");
		// The lifetime set at use time applies, so the e-mail must not promise the one of when it was sent.
		expect(email.text).toContain("unless an admin changes the hub's link lifetime");
		expect(email.text).toContain("If you did not ask for it, ignore this e-mail");
		expect(email.html).toContain(`href="${HUB_URL}/reset-password/tok"`);
		expect(email.headers).toEqual({});
		expect(email.text).not.toContain("/profile/notifications");
	});

	it("a sign-in link reads its lifetime in hours when whole", () => {
		const email = signInLinkEmail(hub, { name: "Ada", link: `${HUB_URL}/sign-in/link/tok`, minutes: 120 });

		expect(email.subject).toBe("[Acme <bugs>] Your sign-in link");
		expect(email.text).toContain(`${HUB_URL}/sign-in/link/tok`);
		expect(email.text).toContain("for 2 hours");
		expect(email.text).toContain("unless an admin changes the hub's link lifetime");
		expect(signInLinkEmail(hub, { name: "Ada", link: "x", minutes: 60 }).text).toContain("for 1 hour unless");
		expect(email.headers).toEqual({});
	});
});

describe("team e-mails", () => {
	it("a new report links to it, names the reporter a visitor and escapes its excerpt", () => {
		const email = newReportEmail(hub, { project, report });
		expect(email.subject).toBe("[Acme <bugs>] New report #12 · Shop & co");
		expect(email.text).toContain("A visitor reported");
		expect(email.text).toContain(`${HUB_URL}/reports/41`);
		expect(email.text).toContain("<script>alert(1)</script>");
		expect(email.html).not.toContain("<script>");
		expect(email.html).toContain("&lt;script&gt;");
		expect(email.html).toContain(`href="${HUB_URL}/reports/41"`);
		// The reported page is shown as text, never as a link: only the hub's URL is linked.
		expect(email.html).not.toContain('href="https://shop.example');
		expect(email.html).toContain("https://shop.example/cart?x=&lt;b&gt;");
	});

	it("leaves the excerpt out when there is none", () => {
		const email = newReportEmail(hub, { project, report: { ...report, excerpt: "" } });
		expect(email.html).not.toContain("<blockquote");
	});

	it("an assignment lists one or several reports", () => {
		const one = assignedEmail(hub, { actor: "Ada", project, reports: [report] });
		expect(one.subject).toBe("[Acme <bugs>] Ada assigned you report #12 · Shop & co");
		const several = assignedEmail(hub, {
			actor: "Ada",
			project,
			reports: [report, { ...report, id: 42, number: 13 }],
		});
		expect(several.subject).toBe("[Acme <bugs>] Ada assigned you 2 reports · Shop & co");
		expect(several.text).toContain(`${HUB_URL}/reports/42`);
		expect(several.html).toContain(`href="${HUB_URL}/reports/41"`);
	});

	it("a mention names its author and quotes the note", () => {
		const email = mentionedEmail(hub, { actor: "Ada", project, report, note: "@Mia look <here>" });
		expect(email.subject).toBe("[Acme <bugs>] Ada mentioned you on report #12 · Shop & co");
		expect(email.text).toContain("@Mia look <here>");
		expect(email.html).toContain("@Mia look &lt;here&gt;");
	});

	it("carry List-Unsubscribe and a footer to Profile → Notifications", () => {
		const emails = [
			newReportEmail(hub, { project, report }),
			assignedEmail(hub, { actor: "Ada", project, reports: [report] }),
			mentionedEmail(hub, { actor: "Ada", project, report, note: "" }),
		];
		for (const email of emails) {
			expect(email.headers).toEqual({ "List-Unsubscribe": `<${HUB_URL}/profile/notifications>` });
			expect(email.text).toContain(`${HUB_URL}/profile/notifications`);
			expect(email.html).toContain(`href="${HUB_URL}/profile/notifications"`);
		}
	});
});
