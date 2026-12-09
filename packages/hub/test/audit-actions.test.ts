import { describe, expect, it } from "vitest";
import { listAudit } from "../src/server/audit.js";
import { session as sessions } from "../src/server/db/schema/index.js";
import { enqueue } from "../src/server/jobs/queue.js";
import type { AuditAction, AuditEntry } from "../src/shared/audit.js";
import {
	ADMIN,
	call,
	MEMBER_PASSWORD,
	memberSignedIn,
	runJobs,
	sessionOf,
	signedIn,
	signInAgain,
	type TestSession,
	testApp,
} from "./helpers.js";
import { addReport } from "./report-fixtures.js";

const SLACK = "https://hooks.slack.com/services/T0/B1/secretpath99";
const NEW_PASSWORD = "a brand new battery staple";
const INVITED = "nora-invited@example.com";
const SECRETS = [ADMIN.password, NEW_PASSWORD, MEMBER_PASSWORD, SLACK, "secretpath99", INVITED, "mia@example.com"];

const body = async <T>(response: Response) => {
	expect(response.status, await response.clone().text()).toBeLessThan(300);
	return (await response.json()) as T;
};

describe("the audit of every sensitive action", () => {
	// Signs in five times (scrypt): longer than the default timeout on a loaded machine.
	it("records each change once, by its author, without any password, token, URL, secret or e-mail", {
		timeout: 60_000,
	}, async () => {
		const hub = testApp();
		const { app, db } = hub;
		let admin = await signedIn(app);
		const member = await memberSignedIn(hub, null);
		db.$client.exec("DELETE FROM audit_log");
		const all = () => listAudit(db, {}).entries;
		// Runs the request, then expects exactly one new entry with this action, by this person.
		const expectOne = async (action: AuditAction, by: string | null, request: () => Promise<unknown>) => {
			const before = all().length;
			await request();
			const entries = all();
			expect(entries.length - before, action).toBe(1);
			const [entry] = entries;
			expect(entry?.action).toBe(action);
			expect(entry?.actor?.name ?? null).toBe(by);
			return entry as AuditEntry;
		};
		const as = (session: TestSession) => ({
			send: (method: string, path: string, payload?: unknown) => call(app, method, path, { session, body: payload }),
		});

		// Projects.
		const project = await expectOne("project.created", ADMIN.name, () =>
			as(admin).send("POST", "/api/v1/projects", { name: "Shop", color: "orange" }),
		);
		const id = Number(project.project?.id);
		const projectPath = `/api/v1/projects/${id}`;
		await expectOne("project.origin_added", ADMIN.name, () =>
			as(admin).send("POST", `${projectPath}/origins`, { origin: "https://shop.example" }),
		);
		await expectOne("project.origin_removed", ADMIN.name, () =>
			call(app, "DELETE", `${projectPath}/origins?origin=https://shop.example`, { session: admin }),
		);
		const key = await expectOne("project.key_replaced", ADMIN.name, () =>
			as(admin).send("POST", `${projectPath}/key`, { grace: false }),
		);
		expect(key.data).toEqual({ grace: false });
		await expectOne("project.archived", ADMIN.name, () => as(admin).send("PATCH", projectPath, { archived: true }));
		await expectOne("project.unarchived", ADMIN.name, () => as(admin).send("PATCH", projectPath, { archived: false }));
		const masking = await expectOne("project.masking_changed", ADMIN.name, () =>
			as(admin).send("PATCH", projectPath, { masking: { enabled: false, keys: ["token"] } }),
		);
		expect(masking.data.enabled).toEqual({ from: true, to: false });
		const display = await expectOne("project.widget_display_changed", ADMIN.name, () =>
			as(admin).send("PATCH", projectPath, {
				widgetDisplay: { display: { mode: "hidden" }, appearance: { accentColor: "#0a0a0a", radius: null } },
			}),
		);
		expect(display.data).toEqual({ fields: ["mode", "accentColor"] });
		const displayed = all().length;
		await as(admin).send("PATCH", projectPath, { widgetDisplay: { display: { mode: "hidden" } } });
		expect(all()).toHaveLength(displayed);
		const count = all().length;
		await as(admin).send("PATCH", projectPath, { name: "Shop again" });
		expect(all()).toHaveLength(count);

		// Webhooks.
		let created = { webhook: { id: 0 } };
		await expectOne("webhook.created", ADMIN.name, async () => {
			created = await body(
				await as(admin).send("POST", `${projectPath}/webhooks`, {
					url: SLACK,
					format: "slack",
					events: ["report.created"],
				}),
			);
		});
		const hookPath = `${projectPath}/webhooks/${created.webhook.id}`;
		const changed = await expectOne("webhook.changed", ADMIN.name, () =>
			as(admin).send("PATCH", hookPath, { enabled: false }),
		);
		expect(changed.data).toEqual({ urlHint: expect.any(String), fields: ["enabled"] });
		const json = await body<{ webhook: { id: number } }>(
			await as(admin).send("POST", `${projectPath}/webhooks`, {
				url: "https://example.org/hook",
				format: "json",
				events: ["report.created"],
			}),
		);
		await expectOne("webhook.secret_revealed", ADMIN.name, () =>
			as(admin).send("GET", `${projectPath}/webhooks/${json.webhook.id}/secret`),
		);
		await expectOne("webhook.secret_rotated", ADMIN.name, () =>
			as(admin).send("POST", `${projectPath}/webhooks/${json.webhook.id}/secret`),
		);
		await expectOne("webhook.deleted", ADMIN.name, () => call(app, "DELETE", hookPath, { session: admin }));

		// Team.
		const invited = await expectOne("invitation.created", ADMIN.name, () =>
			as(admin).send("POST", "/api/v1/invitations", { email: INVITED, role: "admin" }),
		);
		expect(invited.data).toEqual({ role: "admin", access: null });
		const invitationId = invited.target?.id;
		await expectOne("invitation.resent", ADMIN.name, () =>
			as(admin).send("POST", `/api/v1/invitations/${invitationId}/resend`),
		);
		await expectOne("invitation.cancelled", ADMIN.name, () =>
			call(app, "DELETE", `/api/v1/invitations/${invitationId}`, { session: admin }),
		);
		const again = await body<{ link: string }>(
			await as(admin).send("POST", "/api/v1/invitations", { email: INVITED, role: "admin" }),
		);
		await expectOne("invitation.accepted", "Nora", () =>
			call(app, "POST", `/api/v1/invitations/accept/${again.link.split("/").at(-1)}`, {
				body: { name: "Nora", password: NEW_PASSWORD },
			}),
		);
		const miaId = db.$client.prepare<[], { id: string }>("SELECT id FROM user WHERE name = 'Mia Member'").get()?.id;
		const role = await expectOne("user.role_changed", ADMIN.name, () =>
			as(admin).send("PATCH", `/api/v1/users/${miaId}`, { role: "admin" }),
		);
		expect(role.data).toEqual({ name: "Mia Member", from: "member", to: "admin" });
		const access = {
			scope: "projects",
			projects: [{ projectId: id, rights: { reports: "read", settings: "none", notifications: "none" } }],
		};
		const both = all().length;
		await as(admin).send("PATCH", `/api/v1/users/${miaId}`, { role: "member", access });
		expect(
			all()
				.slice(0, all().length - both)
				.map((entry) => entry.action),
		).toEqual(["user.access_changed", "user.role_changed"]);

		// Settings and jobs.
		db.transaction((tx) => enqueue(tx, { kind: "jobs.prune", payload: {} }));
		db.$client.exec("UPDATE jobs SET failed_at = 1, last_error = 'x' WHERE kind = 'jobs.prune'");
		const jobId = db.$client.prepare<[], { id: number }>("SELECT id FROM jobs WHERE kind = 'jobs.prune'").get()?.id;
		await expectOne("job.retried", ADMIN.name, () => as(admin).send("POST", `/api/v1/jobs/${jobId}/retry`));
		await expectOne("job.cancelled", ADMIN.name, () => as(admin).send("POST", `/api/v1/jobs/${jobId}/cancel`));
		await expectOne("settings.changed", ADMIN.name, () =>
			as(admin).send("PATCH", "/api/v1/settings/privacy", { reporterEmailsKeptDays: 30 }),
		);

		// Reports.
		const first = await addReport(hub, id);
		const second = await addReport(hub, id);
		const third = await addReport(hub, id);
		await expectOne("reports.exported_csv", ADMIN.name, () =>
			call(app, "GET", `/api/v1/reports.csv?project=${id}&q=mia%40example.com`, { session: admin }),
		);
		const one = await expectOne("report.deleted", ADMIN.name, () =>
			call(app, "DELETE", `/api/v1/reports/${first}`, { session: admin }),
		);
		expect(one).toMatchObject({ target: { kind: "report", id: String(first) }, data: { number: 1 } });
		const bulk = await expectOne("report.deleted", ADMIN.name, () =>
			as(admin).send("POST", "/api/v1/reports/bulk", { ids: [second, third], action: "delete" }),
		);
		expect(bulk).toMatchObject({ target: null, data: { count: 2, numbers: ["#2", "#3"] } });

		// Sign-in group.
		await expectOne("sign_in", ADMIN.name, async () => {
			admin = await signInAgain(app);
		});
		await expectOne("password_changed", ADMIN.name, async () => {
			admin = await sessionOf(
				await as(admin).send("POST", "/api/v1/me/password", {
					currentPassword: ADMIN.password,
					newPassword: NEW_PASSWORD,
				}),
			);
		});
		const before = new Set(
			db
				.select({ id: sessions.id })
				.from(sessions)
				.all()
				.map((row) => row.id),
		);
		await expectOne("sign_in", "Mia Member", () =>
			call(app, "POST", "/api/v1/sign-in", { body: { email: "mia@example.com", password: MEMBER_PASSWORD } }),
		);
		const newest = db
			.select({ id: sessions.id })
			.from(sessions)
			.all()
			.find((row) => !before.has(row.id));
		await expectOne("session_revoked", "Mia Member", () =>
			call(app, "DELETE", `/api/v1/me/sessions/${newest?.id}`, { session: member }),
		);

		// Deleting a person keeps their name.
		await expectOne("user.deleted", ADMIN.name, () =>
			call(app, "DELETE", `/api/v1/users/${miaId}`, { session: admin }),
		);
		expect(all()[0]?.data).toEqual({ name: "Mia Member" });

		await runJobs(hub);
		const written = JSON.stringify(all());
		for (const secret of SECRETS) expect(written, secret).not.toContain(secret);
	});
});
