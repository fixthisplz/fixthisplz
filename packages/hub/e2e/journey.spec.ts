import { expect, test } from "@playwright/test";
import { startReport } from "../../../examples/basic/e2e/widget.js";
import { messages } from "../src/ui/messages.js";
import { ADMIN, EXAMPLE_URL, HUB_URL } from "./hub.js";
import { signatureOf, webhookReceiver } from "./receiver.js";

const REPORTER = "visitor@example.com";
// Texts of the default priorities and statuses (`messages` types them as any key's).
const HIGH = messages.priorities.high ?? "";
const IN_PROGRESS = messages.statuses.in_progress ?? "";

// Spec §13: from a new project to a report triaged and moved on the board, its webhook delivered and signed.
test("a report sent from a site with the widget reaches the inbox, is triaged and moved, and its webhook is delivered", async ({
	page,
	browserName,
}) => {
	test.setTimeout(120_000);
	const receiver = await webhookReceiver();
	try {
		// A project whose site is the example page, served on EXAMPLE_URL.
		const projectName = `Journey ${browserName} ${Date.now()}`;
		await page.goto("/projects");
		await page.getByRole("button", { name: messages.projects.create, exact: true }).click();
		await page.getByLabel(messages.fields.name).fill(projectName);
		await page.getByRole("button", { name: "Create the project" }).click();
		await expect(page).toHaveURL(/\/projects\/\d+/);
		const projectPath = new URL(page.url()).pathname.match(/^\/projects\/\d+/)?.[0] ?? "";
		const projectId = projectPath.split("/").at(-1);
		await page.goto(`${projectPath}/addresses`);
		await page.getByLabel("Address", { exact: true }).fill(EXAMPLE_URL);
		await page.getByRole("button", { name: "Add address" }).click();
		await expect(page.getByRole("list", { name: "Allowed addresses" })).toContainText(EXAMPLE_URL);
		await page.goto(`${projectPath}/widget`);
		const publicKey = (await page.locator(".key .mono").first().textContent())?.match(/pk_[\w-]+/)?.[0];
		expect(publicKey).toBeTruthy();

		// A signed generic JSON webhook for new reports; its secret is shown once.
		await page.goto(`${projectPath}/notifications`);
		await page.getByRole("button", { name: messages.webhooks.add }).click();
		const webhookDialog = page.getByRole("dialog");
		await webhookDialog.getByLabel("URL").fill(receiver.url);
		await webhookDialog.getByLabel("New reports").check();
		await webhookDialog.getByRole("button", { name: "Add the webhook" }).click();
		const secret = await webhookDialog.getByRole("textbox", { name: "Signing secret" }).inputValue();
		expect(secret).not.toBe("");
		await webhookDialog.getByRole("button", { name: "Close" }).click();

		// The visitor picks the broken button on the site and sends it with a screenshot and their e-mail.
		const description = `The Buy now button does nothing (${browserName}).`;
		const site = await page.context().newPage();
		const endpoint = `${HUB_URL}/api/v1/projects/${publicKey}/reports`;
		await site.goto(`${EXAMPLE_URL}/?mode=hub&capture=dom&endpoint=${encodeURIComponent(endpoint)}`);
		const widget = await startReport(site, site.locator("#buy"));
		await widget.getByLabel("Description").fill(description);
		await widget.getByLabel(/^Your e-mail/).fill(REPORTER);
		await widget.getByLabel("Attach a screenshot").check();
		await expect(widget.locator(".fixthisplz-shot-image")).toBeVisible({ timeout: 20_000 });
		await widget.getByRole("button", { name: "Submit" }).click();
		const sent = await widget.getByText(/^Report #\d+ sent\.$/).textContent();
		const number = Number(sent?.match(/\d+/)?.[0]);
		await site.close();

		// The inbox counts it as new; opening it marks it seen and shows the screenshot.
		await page.goto("/inbox");
		await expect(
			page.getByRole("link", { name: new RegExp(`^${messages.nav.inbox}`) }).locator(".count"),
		).toBeVisible();
		await page.getByRole("link", { name: new RegExp(description.replace(/[.()]/g, "\\$&")) }).click();
		const pane = page.getByRole("article", { name: messages.report.title(number) });
		await expect(pane.getByRole("button", { name: messages.statuses.seen })).toHaveAttribute("aria-current", "step");
		await expect(pane.getByRole("img", { name: messages.report.screenshot })).toBeVisible();
		await expect(pane.getByText(messages.report.from(REPORTER))).toBeVisible();

		// Triage: confirmed, high, assigned to oneself, a note.
		await pane.getByRole("button", { name: messages.statuses.confirmed }).click();
		await expect(pane.getByRole("button", { name: messages.statuses.confirmed })).toHaveAttribute(
			"aria-current",
			"step",
		);
		await pane.getByRole("combobox", { name: messages.report.priority }).click();
		await page.getByRole("option", { name: HIGH }).click();
		await expect(pane.getByRole("combobox", { name: messages.report.priority })).toContainText(HIGH);
		await pane.getByRole("combobox", { name: messages.report.assignee }).fill(ADMIN.name);
		await page.getByRole("option", { name: ADMIN.name }).click();
		await expect(pane.getByRole("combobox", { name: messages.report.assignee })).toHaveValue(ADMIN.name);
		await pane.getByLabel(messages.report.addNote, { exact: true }).fill("Reproduced: the click handler is missing.");
		await pane.getByRole("button", { name: messages.report.addNoteSubmit }).click();
		await expect(pane.getByText("Reproduced: the click handler is missing.")).toBeVisible();

		// On the board, by keyboard: Space picks the card up, Right moves it to In progress, Enter drops it.
		await page.goto(`/board?project=${projectId}`);
		const card = page.locator(`.ticket[data-report]`, { hasText: description });
		await card.focus();
		await page.keyboard.press("Space");
		await page.keyboard.press("ArrowRight");
		await page.keyboard.press("Enter");
		// The live region says where it went (its place in the column follows the column's name).
		await expect(page.locator('.sr[aria-live="assertive"]')).toContainText(
			messages.board.moved(number, IN_PROGRESS).replace(/\.$/, ""),
		);
		await page.reload();
		const inProgress = page.getByRole("region", { name: IN_PROGRESS, exact: true });
		await expect(inProgress.getByText(description)).toBeVisible();

		// The signed delivery reached the receiver, without the reporter's e-mail, and the log shows it delivered.
		await expect.poll(() => receiver.received.length, { timeout: 20_000 }).toBe(1);
		const [delivery] = receiver.received;
		expect(delivery?.headers["x-fixthisplz-event"]).toBe("report.created");
		expect(delivery?.headers["x-fixthisplz-webhook-version"]).toBe("1");
		expect(delivery?.headers["x-fixthisplz-signature"]).toBe(signatureOf(secret, delivery?.body ?? ""));
		const payload = JSON.parse(delivery?.body ?? "null");
		expect(payload).toMatchObject({
			event: "report.created",
			project: { name: projectName },
			report: { number, excerpt: description },
		});
		expect(payload.id).toMatch(/^evt_/);
		expect(Date.parse(payload.timestamp)).not.toBeNaN();
		expect(delivery?.body).not.toContain(REPORTER);

		await page.goto(`${projectPath}/notifications`);
		await page.getByRole("link", { name: /^Deliveries of / }).click();
		const row = page.getByRole("row", { name: /New reports/ });
		await expect(row).toContainText("Delivered", { timeout: 15_000 });
		await expect(row).toContainText("204");
	} finally {
		receiver.close();
	}
});
