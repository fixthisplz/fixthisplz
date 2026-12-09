import { describe, expect, it } from "vitest";
import { type AuditAction, type AuditEntry, auditActions, auditGroupOf } from "../../src/shared/audit.js";
import { auditApiQuery, auditEntryText, auditSearch, auditWho, parseAuditFilters } from "../../src/ui/audit.js";

const entry = (
	action: AuditAction,
	data: Record<string, unknown> = {},
	more: Partial<AuditEntry> = {},
): AuditEntry => ({
	id: 1,
	at: "2026-11-26T10:00:00.000Z",
	actor: { id: "u1", name: "Ada" },
	action,
	group: auditGroupOf(action),
	project: null,
	target: null,
	data,
	...more,
});

describe("auditEntryText", () => {
	it("says what every action did, in a few words", () => {
		for (const action of auditActions) {
			const { what } = auditEntryText(entry(action));
			expect(what, action).toMatch(/^[A-Z]/);
		}
	});

	it("gives the counts of the privacy actions, never an address", () => {
		const detail = (action: AuditAction, data: Record<string, unknown>) => auditEntryText(entry(action, data)).detail;
		expect(detail("privacy.searched", { reports: 2, mentioned: 1 })).toBe("2 found, 1 mentioning the address");
		expect(detail("privacy.exported", { count: 3, reportIds: [1, 2, 3], includeNotes: true })).toBe(
			"3 reports, with team notes",
		);
		expect(detail("privacy.erased", { mode: "anonymise", count: 2, reportIds: [1, 2] })).toBe("2 reports anonymised");
		expect(
			detail("retention.ran", {
				doneReports: 1,
				screenshots: 0,
				reporterEmails: 4,
				closedInvitations: 0,
				auditEntries: 0,
				expiredSessions: 2,
				strayFiles: 0,
			}),
		).toBe("1 done report, 4 reporter e-mails, 2 expired sessions");
		expect(detail("retention.ran", { doneReports: 0 })).toBe("nothing removed");
	});

	it("names the widget settings a change touched", () => {
		const detail = (data: Record<string, unknown>) =>
			auditEntryText(entry("project.widget_display_changed", data)).detail;
		expect(detail({ fields: ["mode", "accentColor"] })).toBe("Button display, Accent colour");
		expect(detail({ fields: [] })).toBeNull();
	});

	it("names the API key, read-only or not and by whom it was revoked, and the key a change was made with", () => {
		const detail = (action: AuditAction, data: Record<string, unknown>) => auditEntryText(entry(action, data)).detail;
		expect(detail("api_key.created", { name: "CI", readOnly: true, expiresAt: null })).toBe("CI, read-only");
		expect(detail("api_key.created", { name: "CI", readOnly: false, expiresAt: null })).toBe("CI");
		expect(detail("api_key.revoked", { name: "CI", by: "admin" })).toBe("CI, by an admin");
		expect(detail("api_key.revoked", { name: "CI", by: "owner" })).toBe("CI");
		expect(
			detail("project.origin_added", { origin: "https://a.example", via: { key: "CI", prefix: "sk_abcd1234" } }),
		).toBe("https://a.example · with the API key “CI” (sk_abcd1234…)");
		expect(detail("project.created", { via: { key: "CI", prefix: "sk_abcd1234" } })).toBe(
			"with the API key “CI” (sk_abcd1234…)",
		);
	});

	it("names the backup, and why one failed", () => {
		const detail = (action: AuditAction, data: Record<string, unknown>) => auditEntryText(entry(action, data)).detail;
		const name = "fixthisplz-2026-11-26.db";
		expect(detail("backup.created", { name, kind: "daily", sizeBytes: 352256 })).toBe(`${name}, 344 kB`);
		expect(detail("backup.failed", { name, kind: "daily", reason: "Not enough disk space" })).toBe(
			`${name}: Not enough disk space`,
		);
		expect(detail("backup.downloaded", { name })).toBe(name);
		expect(detail("backup.deleted", { name })).toBe(name);
	});

	it("gives the details of a change", () => {
		expect(auditEntryText(entry("user.role_changed", { name: "Mia", from: "member", to: "admin" }))).toEqual({
			what: "Changed a role",
			detail: "Mia: Member → Admin",
		});
		expect(
			auditEntryText(
				entry("settings.changed", {
					section: "privacy",
					changes: { auditKeptDays: { from: 365, to: null }, reporterEmailsKeptDays: { from: 90, to: 30 } },
				}),
			).detail,
		).toBe("Privacy: Audit entries kept 365 days → forever, Reporter e-mails of done reports kept 90 days → 30 days");
		expect(auditEntryText(entry("report.deleted", { count: 3, numbers: ["#1", "#2", "#3"] })).detail).toBe(
			"3 reports: #1, #2, #3",
		);
		expect(auditEntryText(entry("report.deleted", { number: 12 })).detail).toBe("#12");
		expect(
			auditEntryText(entry("webhook.changed", { urlHint: "hooks.slack.com/…/a1b2", fields: ["events"] })).detail,
		).toBe("hooks.slack.com/…/a1b2");
		expect(auditEntryText(entry("invitation.created", { role: "member", access: { scope: "all" } })).detail).toBe(
			"Member · all projects",
		);
		expect(auditEntryText(entry("invitation.created", { role: "admin", access: null })).detail).toBe("Admin");
		const sealed = { reporterEmails: 2, webhooks: 1, mailServer: 1, jobs: 0, screenshots: 3 };
		expect(auditEntryText(entry("secret.rotated", sealed)).detail).toBe(
			"2 reporter e-mails, 1 webhook, the mail server's password, 3 screenshots",
		);
		expect(auditEntryText(entry("secret.forgotten", { ...sealed, reporterEmails: 1, mailServer: 0 })).detail).toBe(
			"1 reporter e-mail, 1 webhook, 3 screenshots",
		);
		expect(auditEntryText(entry("sign_in")).detail).toBeNull();
	});

	it("counts one report or project in the singular", () => {
		const detail = (action: AuditAction, data: Record<string, unknown>) => auditEntryText(entry(action, data)).detail;
		expect(detail("report.deleted", { count: 1, numbers: ["#3"] })).toBe("1 report: #3");
		expect(detail("reports.exported_csv", { count: 1 })).toBe("1 report");
		expect(detail("privacy.exported", { count: 1, includeNotes: false })).toBe("1 report");
		expect(detail("privacy.erased", { mode: "anonymise", count: 1 })).toBe("1 report anonymised");
		expect(detail("invitation.created", { role: "member", access: { scope: "projects", projects: [4] } })).toBe(
			"Member · 1 project",
		);
	});

	it("shows a changed setting as the form does: on or off, its unit, and what keeping them all means", () => {
		const changed = (section: string, changes: Record<string, { from: unknown; to: unknown }>) =>
			auditEntryText(entry("settings.changed", { section, changes })).detail;
		expect(changed("backups", { enabled: { from: true, to: false } })).toBe("Backups: Daily backup on → off");
		expect(changed("backups", { dailyKept: { from: 7, to: null } })).toBe("Backups: Daily backups kept 7 → all");
		expect(changed("backups", { lowDiskWarningMb: { from: 1024, to: 2048 } })).toBe(
			"Backups: Low disk space warning below 1024 MB → 2048 MB",
		);
		expect(changed("privacy", { screenshotsKeptDays: { from: 30, to: null } })).toBe(
			"Privacy: Screenshots of done reports kept 30 days → as long as the report",
		);
		expect(
			changed("delivery", { maintenanceHourUtc: { from: 3, to: 5 }, deliveriesKept: { from: 50, to: null } }),
		).toBe("Delivery: Maintenance hour 3 h UTC → 5 h UTC, Deliveries kept per webhook 50 → all");
	});
});

describe("auditWho", () => {
	it("names the person, a former member, or the hub itself", () => {
		expect(auditWho(entry("sign_in"))).toBe("Ada");
		expect(auditWho(entry("sign_in", {}, { actor: { id: null, name: "Mia" } }))).toBe("Mia (former member)");
		expect(auditWho(entry("retention.ran", {}, { actor: null }))).toBe("System");
	});
});

describe("the audit's filters", () => {
	it("reads the address, leaving out what it cannot use", () => {
		expect(parseAuditFilters(new URLSearchParams("group=team&actor=system&project=3&from=2026-11-01&to=nope"))).toEqual(
			{
				group: "team",
				actor: "system",
				project: 3,
				from: "2026-11-01",
				to: null,
			},
		);
		expect(parseAuditFilters(new URLSearchParams("group=nope&project=-1"))).toEqual({
			group: null,
			actor: null,
			project: null,
			from: null,
			to: null,
		});
	});

	it("writes the address, and the API's query with the days as local midnights, the last day included", () => {
		const filters = { group: "team" as const, actor: "u1", project: 3, from: "2026-11-01", to: "2026-11-02" };
		expect(auditSearch(filters)).toBe("?group=team&actor=u1&project=3&from=2026-11-01&to=2026-11-02");
		expect(auditSearch({ group: null, actor: null, project: null, from: null, to: null })).toBe("");
		const query = auditApiQuery(filters);
		expect(query.get("actorId")).toBe("u1");
		expect(query.get("projectId")).toBe("3");
		expect(query.get("from")).toBe(new Date(2026, 10, 1).toISOString());
		expect(query.get("to")).toBe(new Date(2026, 10, 3).toISOString());
	});
});
