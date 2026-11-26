import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { loadActor, replaceMemberAccess } from "../src/server/access.js";
import { jobs, user } from "../src/server/db/schema/index.js";
import { replaceNotificationPrefs } from "../src/server/notification-prefs.js";
import { createProject } from "../src/server/projects.js";
import { changeDeliverySettings } from "../src/server/settings.js";
import type { Rights } from "../src/shared/access.js";
import { ADMIN, call, HUB_URL, memberSignedIn, runJobs, signedIn, type TestSession, testApp } from "./helpers.js";
import { addReport } from "./report-fixtures.js";

const NONE: Rights = { reports: "none", settings: "none", notifications: "none" };
const READ: Rights = { ...NONE, reports: "read" };
const WRITE: Rights = { ...NONE, reports: "write" };
const MINUTE = 60_000;

/** The e-mail choices given, every in-hub one on. */
const byEmail = (newReports: boolean, assigned: boolean, mentioned: boolean, statusChanged = false) => ({
	newReports: { hub: true, email: newReports },
	assigned: { hub: true, email: assigned },
	mentioned: { hub: true, email: mentioned },
	statusChanged: { hub: true, email: statusChanged },
});

/** A hub with e-mail, the admin Ada, the project Shop, and Rita (writes Shop's reports) and Rob (reads them). */
async function teamHub() {
	const hub = testApp({ email: true });
	const admin = await signedIn(hub.app);
	const shop = createProject(hub.db, { name: "Shop", color: "orange" });
	const other = createProject(hub.db, { name: "Other", color: "green" });
	const rita = await memberSignedIn(
		hub,
		{ scope: "projects", projects: [{ projectId: shop.id, rights: WRITE }] },
		"rita@example.com",
	);
	const rob = await memberSignedIn(
		hub,
		{ scope: "projects", projects: [{ projectId: shop.id, rights: READ }] },
		"rob@example.com",
	);
	const idOf = (email: string) => hub.db.select().from(user).where(eq(user.email, email)).get()?.id ?? "";
	const actor = (email: string) => {
		const found = loadActor(hub.db, idOf(email));
		if (!found) throw new Error("No such user");
		return found;
	};
	const sentTo = () => hub.mailer.sent.map((email) => email.to).sort();
	const send = () => runJobs(hub, { advanceMs: MINUTE });
	const fanOuts = () =>
		hub.db
			.select()
			.from(jobs)
			.all()
			.filter((job) => job.kind === "notify.fan_out");
	return { hub, admin, rita, rob, shop, other, idOf, actor, sentTo, send, fanOuts };
}

type Team = Awaited<ReturnType<typeof teamHub>>;

const patch = (team: Team, session: TestSession, id: number, body: unknown) =>
	call(team.hub.app, "PATCH", `/api/v1/reports/${id}`, { session, body });
const addNote = (team: Team, session: TestSession, id: number, body: string, mentions: string[]) =>
	call(team.hub.app, "POST", `/api/v1/reports/${id}/notes`, { session, body: { body, mentions } });

/** A report of Shop whose new-report e-mails are already out. */
async function sentReport(team: Team, options: Parameters<typeof addReport>[2] = {}) {
	const id = await addReport(team.hub, team.shop.id, options);
	await team.send();
	team.hub.mailer.sent.length = 0;
	return id;
}

describe("new report e-mails", () => {
	it("go to admins by default, to members who opted in, never to those who cannot read the reports", async () => {
		const team = await teamHub();
		const choices = byEmail(true, true, true);
		replaceNotificationPrefs(team.hub.db, team.actor("rob@example.com"), { choices, projects: [] });
		await memberSignedIn(
			team.hub,
			{ scope: "projects", projects: [{ projectId: team.other.id, rights: READ }] },
			"otto@example.com",
		);
		replaceNotificationPrefs(team.hub.db, team.actor("otto@example.com"), { choices, projects: [] });

		const id = await addReport(team.hub, team.shop.id);
		await team.send();

		expect(team.sentTo()).toEqual([ADMIN.email, "rob@example.com"]);
		const email = team.hub.mailer.sent[0];
		expect(email?.subject).toBe("[FixThisPlz] New report #1 · Shop");
		expect(email?.text).toContain(`${HUB_URL}/reports/${id}`);
	});

	it("follow a project's choice over the hub-wide one, both ways", async () => {
		const team = await teamHub();
		replaceNotificationPrefs(team.hub.db, team.actor(ADMIN.email), {
			choices: byEmail(true, true, true),
			projects: [{ projectId: team.shop.id, hub: null, email: false }],
		});
		replaceNotificationPrefs(team.hub.db, team.actor("rita@example.com"), {
			choices: byEmail(false, true, true),
			projects: [{ projectId: team.shop.id, hub: null, email: true }],
		});

		await addReport(team.hub, team.shop.id);
		await team.send();

		expect(team.sentTo()).toEqual(["rita@example.com"]);
	});

	it("name the reporter a visitor, never their e-mail, and cut the description at the e-mail excerpt", async () => {
		const team = await teamHub();
		changeDeliverySettings(team.hub.db, { emailExcerptLength: 10 });
		await addReport(team.hub, team.shop.id, { reporterEmail: "reporter@example.org", description: "0123456789abcdef" });
		await team.send();

		const [email] = team.hub.mailer.sent;
		expect(email?.text).toContain("A visitor reported");
		expect(email?.text).toContain("012345678…");
		expect(email?.text).not.toContain("0123456789a");
		expect(`${email?.text}${email?.html}`).not.toContain("reporter@example.org");

		changeDeliverySettings(team.hub.db, { emailExcerptLength: 0 });
		await addReport(team.hub, team.shop.id, { description: "0123456789abcdef" });
		await team.send();
		expect(team.hub.mailer.sent[1]?.text).not.toContain("012345");
	});

	it("are re-checked when sent: none for someone who lost the right meanwhile", async () => {
		const team = await teamHub();
		replaceNotificationPrefs(team.hub.db, team.actor("rob@example.com"), {
			choices: byEmail(true, true, true),
			projects: [],
		});
		await addReport(team.hub, team.shop.id);
		// One job at a time: the fan-out runs alone and queues the e-mails, then Rob loses the project before his leaves.
		changeDeliverySettings(team.hub.db, { concurrency: 1 });
		expect(await team.hub.worker.runDue()).toBe(1);
		replaceMemberAccess(team.hub.db, team.idOf("rob@example.com"), {
			scope: "projects",
			projects: [{ projectId: team.other.id, rights: READ }],
		});
		await team.send();
		expect(team.sentTo()).toEqual([ADMIN.email]);
	});
});

describe("assignment e-mails", () => {
	it("go to the new assignee, not to someone who assigns themselves", async () => {
		const team = await teamHub();
		const id = await sentReport(team);

		expect((await patch(team, team.rita, id, { assigneeId: team.idOf("rita@example.com") })).status).toBe(200);
		await team.send();
		expect(team.hub.mailer.sent).toEqual([]);

		await patch(team, team.rita, id, { assigneeId: team.idOf(ADMIN.email) });
		await team.send();
		expect(team.hub.mailer.sent).toMatchObject([
			{ to: ADMIN.email, subject: "[FixThisPlz] Mia Member assigned you report #1 · Shop" },
		]);
	});

	it("send one e-mail listing the reports of a bulk assignment", async () => {
		const team = await teamHub();
		const ids = [await sentReport(team), await sentReport(team), await sentReport(team)];

		const response = await call(team.hub.app, "POST", "/api/v1/reports/bulk", {
			session: team.admin,
			body: { ids, action: "assignee", value: team.idOf("rita@example.com") },
		});
		expect(response.status).toBe(204);
		await team.send();

		expect(team.hub.mailer.sent).toHaveLength(1);
		const [email] = team.hub.mailer.sent;
		expect(email?.subject).toBe(`[FixThisPlz] ${ADMIN.name} assigned you 3 reports · Shop`);
		for (const id of ids) expect(email?.text).toContain(`${HUB_URL}/reports/${id}`);
	});

	it("are skipped when the report is reassigned before the e-mail leaves", async () => {
		const team = await teamHub();
		const id = await sentReport(team);

		await patch(team, team.admin, id, { assigneeId: team.idOf("rita@example.com") });
		await patch(team, team.admin, id, { assigneeId: null });
		await team.send();

		expect(team.hub.mailer.sent).toEqual([]);
	});

	it("are off when the assignee turned them off", async () => {
		const team = await teamHub();
		const id = await sentReport(team);
		replaceNotificationPrefs(team.hub.db, team.actor("rita@example.com"), {
			choices: byEmail(false, false, true),
			projects: [],
		});

		await patch(team, team.admin, id, { assigneeId: team.idOf("rita@example.com") });
		await team.send();

		expect(team.hub.mailer.sent).toEqual([]);
	});
});

describe("mention e-mails", () => {
	it("go to the people a note mentions, not its author, and an edit only to those newly mentioned", async () => {
		const team = await teamHub();
		const id = await sentReport(team);
		const ada = team.idOf(ADMIN.email);
		const rita = team.idOf("rita@example.com");
		const rob = team.idOf("rob@example.com");

		const added = await addNote(team, team.rita, id, "@Ada look", [ada, rita]);
		expect(added.status).toBe(201);
		await team.send();
		expect(team.hub.mailer.sent).toMatchObject([
			{ to: ADMIN.email, subject: "[FixThisPlz] Mia Member mentioned you on report #1 · Shop" },
		]);
		expect(team.hub.mailer.sent[0]?.text).toContain("@Ada look");

		const note = (await added.json()) as { id: number };
		await call(team.hub.app, "PATCH", `/api/v1/reports/${id}/notes/${note.id}`, {
			session: team.rita,
			body: { body: "@Ada @Rob look", mentions: [ada, rob] },
		});
		await team.send();
		expect(team.sentTo()).toEqual([ADMIN.email, "rob@example.com"]);
	});

	it("are skipped for a deleted note, a person who lost access, or one who turned them off", async () => {
		const team = await teamHub();
		const id = await sentReport(team);
		const rob = team.idOf("rob@example.com");

		const deleted = (await (await addNote(team, team.rita, id, "@Rob", [rob])).json()) as { id: number };
		await call(team.hub.app, "DELETE", `/api/v1/reports/${id}/notes/${deleted.id}`, { session: team.rita });
		await team.send();

		await addNote(team, team.rita, id, "@Rob again", [rob]);
		replaceMemberAccess(team.hub.db, rob, {
			scope: "projects",
			projects: [{ projectId: team.other.id, rights: READ }],
		});
		await team.send();

		replaceMemberAccess(team.hub.db, rob, { scope: "projects", projects: [{ projectId: team.shop.id, rights: READ }] });
		replaceNotificationPrefs(team.hub.db, team.actor("rob@example.com"), {
			choices: byEmail(false, true, false),
			projects: [],
		});
		await addNote(team, team.rita, id, "@Rob once more", [rob]);
		await team.send();

		expect(team.hub.mailer.sent).toEqual([]);
	});
});

describe("status change e-mails", () => {
	it("are off by default: a status change queues its event, without any e-mail", async () => {
		const team = await teamHub();
		const id = await sentReport(team);
		await patch(team, team.admin, id, { assigneeId: team.idOf("rita@example.com") });
		await team.send();
		team.hub.mailer.sent.length = 0;

		await patch(team, team.admin, id, { status: "confirmed" });
		await team.send();

		expect(team.hub.mailer.sent).toEqual([]);
	});

	it("go to the assignee who turned them on, one per assignee listing a bulk change, not to who made it", async () => {
		const team = await teamHub();
		const ids = [await sentReport(team), await sentReport(team), await sentReport(team)];
		const rita = team.idOf("rita@example.com");
		for (const email of [ADMIN.email, "rita@example.com"]) {
			replaceNotificationPrefs(team.hub.db, team.actor(email), {
				choices: byEmail(false, false, false, true),
				projects: [],
			});
		}
		await patch(team, team.admin, ids[0] as number, { assigneeId: rita });
		await patch(team, team.admin, ids[1] as number, { assigneeId: rita });
		await patch(team, team.rita, ids[2] as number, { assigneeId: team.idOf(ADMIN.email) });
		await team.send();

		await call(team.hub.app, "POST", "/api/v1/reports/bulk", {
			session: team.admin,
			body: { ids, action: "status", value: "fixed" },
		});
		await team.send();

		expect(team.hub.mailer.sent).toHaveLength(1);
		const [email] = team.hub.mailer.sent;
		expect(email).toMatchObject({
			to: "rita@example.com",
			subject: `[FixThisPlz] ${ADMIN.name} moved 2 of your reports to Fixed · Shop`,
		});
		for (const id of ids.slice(0, 2)) expect(email?.text).toContain(`${HUB_URL}/reports/${id}`);

		await patch(team, team.admin, ids[0] as number, { status: "confirmed" });
		await team.send();
		expect(team.hub.mailer.sent[1]?.subject).toBe(`[FixThisPlz] ${ADMIN.name} moved report #1 to Confirmed · Shop`);
	});

	it("are skipped when the report is unassigned before the e-mail leaves", async () => {
		const team = await teamHub();
		const id = await sentReport(team);
		replaceNotificationPrefs(team.hub.db, team.actor("rita@example.com"), {
			choices: byEmail(false, false, false, true),
			projects: [],
		});
		await patch(team, team.admin, id, { assigneeId: team.idOf("rita@example.com") });
		await team.send();

		await patch(team, team.admin, id, { status: "confirmed" });
		await patch(team, team.admin, id, { assigneeId: null });
		await team.send();

		expect(team.hub.mailer.sent).toEqual([]);
	});
});

describe("what notifies nobody", () => {
	it("queues no event for new to seen, a deleted status, a rights-driven unassignment or a refused change", async () => {
		const team = await teamHub();
		const id = await sentReport(team);
		const before = team.fanOuts().length;

		await call(team.hub.app, "POST", `/api/v1/reports/${id}/seen`, { session: team.admin });
		const refused = await patch(team, team.admin, id, {
			status: "confirmed",
			assigneeId: team.idOf("rob@example.com"),
		});
		expect(refused.status).toBe(400);
		expect(team.fanOuts()).toHaveLength(before);
		await patch(team, team.admin, id, { status: "confirmed", assigneeId: team.idOf("rita@example.com") });
		const changed = team.fanOuts().length;
		await call(team.hub.app, "PATCH", `/api/v1/users/${team.idOf("rita@example.com")}`, {
			session: team.admin,
			body: { role: "member", access: { scope: "projects", projects: [{ projectId: team.shop.id, rights: READ }] } },
		});
		await call(team.hub.app, "DELETE", `/api/v1/projects/${team.shop.id}/statuses/confirmed`, {
			session: team.admin,
			body: { moveTo: "seen" },
		});

		expect(before).toBe(1);
		expect(changed).toBe(before + 2);
		expect(team.fanOuts()).toHaveLength(changed);
	});

	it("queues nothing without SMTP but the event", async () => {
		const hub = testApp();
		const shop = createProject(hub.db, { name: "Shop", color: "orange" });
		await signedIn(hub.app);
		await addReport(hub, shop.id);
		await runJobs(hub);

		expect(
			hub.db
				.select()
				.from(jobs)
				.all()
				.map((job) => job.kind),
		).toEqual(["notify.fan_out"]);
	});
});
