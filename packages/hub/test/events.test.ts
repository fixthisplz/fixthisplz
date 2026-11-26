import { describe, expect, it } from "vitest";
import { jobs } from "../src/server/db/schema/index.js";
import type { HubEvent } from "../src/server/notify/events.js";
import { createProject } from "../src/server/projects.js";
import { changeReport, changeReports, findReport, findReports } from "../src/server/reports.js";
import { signedIn, testApp } from "./helpers.js";
import { addReport } from "./report-fixtures.js";

async function eventsHub() {
	const hub = testApp();
	await signedIn(hub.app);
	const shop = createProject(hub.db, { name: "Shop", color: "orange" });
	const blog = createProject(hub.db, { name: "Blog", color: "green" });
	const events = () =>
		hub.db
			.select()
			.from(jobs)
			.all()
			.filter((job) => job.kind === "notify.fan_out")
			.map((job) => (job.payload as { event: HubEvent }).event);
	return { hub, shop, blog, events };
}

describe("events", () => {
	it("a new report's event holds its snapshot, without reporter data, and an event id", async () => {
		const { hub, shop, events } = await eventsHub();
		const id = await addReport(hub, shop.id, { reporterEmail: "reporter@example.org", description: "x".repeat(1500) });

		const [event] = events();
		expect(event).toMatchObject({
			id: expect.stringMatching(/^evt_[A-Za-z0-9_-]{22}$/),
			type: "report.created",
			actor: null,
			project: { id: shop.id, name: "Shop" },
			change: null,
			reports: [
				{
					id,
					number: 1,
					status: { key: "new", label: null, isDone: false, isResolved: false },
					priority: { key: "normal", label: null },
					assignee: null,
				},
			],
		});
		expect(event?.reports[0]?.description).toHaveLength(1000);
		expect(JSON.stringify(event)).not.toContain("reporter@example.org");
	});

	it("a bulk change gives one event per project, each report with its previous status, New → Seen left out", async () => {
		const { hub, shop, blog, events } = await eventsHub();
		const ids = [await addReport(hub, shop.id), await addReport(hub, shop.id), await addReport(hub, blog.id)];
		const [first] = ids;
		const before = findReport(hub.db, first ?? 0);
		if (!before) throw new Error("No report");
		changeReport(hub.db, before, null, { status: "confirmed" }, { notify: false });

		changeReports(hub.db, findReports(hub.db, ids), null, { status: "fixed" }, { notify: true });
		const fresh = await addReport(hub, shop.id);
		changeReports(hub.db, findReports(hub.db, [first ?? 0, fresh]), null, { status: "seen" }, { notify: true });

		const changes = events().filter((event) => event.type === "report.status_changed");
		expect(changes.map((event) => [event.project.name, event.reports.length])).toEqual([
			["Shop", 2],
			["Blog", 1],
			["Shop", 1],
		]);
		const [shopFixed] = changes;
		expect(shopFixed).toMatchObject({ change: { to: { key: "fixed", isDone: true, isResolved: true } } });
		expect(shopFixed?.reports.map((report) => "from" in report && report.from.key).sort()).toEqual([
			"confirmed",
			"new",
		]);
	});

	it("queues nothing for a refused change", async () => {
		const { hub, shop, events } = await eventsHub();
		const rows = findReports(hub.db, [await addReport(hub, shop.id)]);

		expect(changeReports(hub.db, rows, null, { status: "nope" }, { notify: true })).toEqual({ unknown: "status" });
		expect(events().map((event) => event.type)).toEqual(["report.created"]);
	});
});
