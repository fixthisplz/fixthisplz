import { expect, type Page, test } from "@playwright/test";
import { messages } from "../src/ui/messages.js";
import { ADMIN, ADMIN_STATE, HUB_URL } from "./hub.js";
import { type HubSeed, readSeed, SITE, sendReport, startOf } from "./pages.js";

// Targets of at least 24 px (WCAG 2.5.8) are axe's `target-size` rule, checked on every page by a11y.spec.ts.
let seed: HubSeed;

test.beforeAll(() => {
	seed = readSeed();
});

test.use({ baseURL: HUB_URL, storageState: ADMIN_STATE });

/** What has the focus: its tag, its accessible name or text, and whether it sits in an open dialog. */
const focused = (page: Page) =>
	page.evaluate(() => {
		const element = document.activeElement as HTMLElement | null;
		return {
			tag: element?.tagName.toLowerCase() ?? "",
			name: element?.getAttribute("aria-label") ?? element?.textContent?.trim() ?? "",
			id: element?.id ?? "",
			inDialog: Boolean(element?.closest("dialog[open]")),
		};
	});

test("the skip link comes first and moves the focus to the main region", async ({ page }) => {
	await page.goto("/inbox");
	await expect(page.locator("h1").first()).toBeVisible();
	await page.keyboard.press("Tab");
	const skip = page.getByRole("link", { name: messages.skipToContent });
	await expect(skip).toBeFocused();
	await expect(skip).toBeVisible();
	await page.keyboard.press("Enter");
	await expect(page.locator("main#main")).toBeFocused();
});

test("a dialog keeps the focus inside, closes on Escape and gives the focus back", async ({ page }) => {
	await page.goto("/projects");
	const opener = page.getByRole("button", { name: messages.projects.create, exact: true });
	await opener.focus();
	await page.keyboard.press("Enter");
	const dialog = page.getByRole("dialog");
	await expect(dialog).toBeVisible();
	for (let step = 0; step < 12; step++) {
		await page.keyboard.press("Tab");
		const at = await focused(page);
		// Past the dialog's last control the browser may give the focus to its own chrome (the address bar), never the page.
		expect(at.tag === "body" || at.inDialog, JSON.stringify(at)).toBe(true);
	}
	await page.keyboard.press("Escape");
	await expect(dialog).toBeHidden();
	await expect(opener).toBeFocused();
});

test("the bell, a row's menu and a searchable select work from the keyboard", async ({ page }) => {
	await page.goto("/inbox");
	const bell = page.getByRole("button", { name: new RegExp(`^${messages.bell.title}`) }).first();
	await bell.focus();
	await page.keyboard.press("Enter");
	await expect(page.getByRole("heading", { name: messages.bell.title, level: 2 })).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(page.getByRole("heading", { name: messages.bell.title, level: 2 })).toBeHidden();
	await expect(bell).toBeFocused();

	await page.goto("/reports");
	const menu = page.getByRole("button", { name: startOf(messages.reports.menu.open) }).first();
	await menu.focus();
	await page.keyboard.press("Enter");
	const group = page.getByRole("group", { name: startOf(messages.reports.menu.label) });
	await expect(group).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(group).toBeHidden();
	await expect(menu).toBeFocused();

	await page.goto(`/reports/${seed.reportId}`);
	const assignee = page
		.getByRole("complementary", { name: messages.report.properties })
		.getByRole("combobox", { name: messages.report.assignee });
	await assignee.focus();
	await page.keyboard.type(ADMIN.name.slice(0, 3));
	await page.keyboard.press("ArrowDown");
	await page.keyboard.press("Enter");
	await expect(assignee).toHaveValue(ADMIN.name);
	await expect(assignee).toBeFocused();
});

test("a card picked up on the board by keyboard says where it is, and Escape puts it back", async ({ page }) => {
	await page.goto(`/board?project=${seed.projectId}`);
	const card = page.locator(".ticket[data-report]").first();
	await card.focus();
	const number = Number((await card.locator(".num").textContent())?.slice(1));
	const said = page.locator('.sr[aria-live="assertive"]');
	await page.keyboard.press("Space");
	await expect(said).toContainText(`#${number}`);
	await page.keyboard.press("ArrowRight");
	await expect(said).toHaveText(/\S/);
	await page.keyboard.press("Escape");
	await expect(said).toContainText(`#${number}`);
	await expect(card).toBeFocused();
});

test("on a phone, the focus is never hidden under the sticky list head", async ({ page }) => {
	// A project of its own with enough reports for the list to scroll under its head.
	const me = (await (await page.request.get("/api/v1/me")).json()) as { csrfToken: string };
	const headers = { Origin: HUB_URL, "X-CSRF-Token": me.csrfToken };
	const project = (await (
		await page.request.post("/api/v1/projects", { headers, data: { name: `Long list ${Date.now()}` } })
	).json()) as { id: number; key: { publicKey: string } };
	await page.request.post(`/api/v1/projects/${project.id}/origins`, { headers, data: { origin: SITE } });
	for (let index = 1; index <= 6; index++)
		await sendReport(page.request, project.key.publicKey, { description: `Report ${index} of a long list.` });

	await page.setViewportSize({ width: 390, height: 420 });
	await page.goto(`/reports?project=${project.id}`);
	await expect(page.locator(".row-item")).toHaveCount(6);
	// Down to the end of the list and back up, as the page scrolls under the sticky head.
	const hidden: string[] = [];
	let scrolled = 0;
	for (const key of [...Array(45).fill("Tab"), ...Array(45).fill("Shift+Tab")]) {
		await page.keyboard.press(key);
		const covered = await page.evaluate(() => {
			const element = document.activeElement as HTMLElement | null;
			if (!element || element === document.body) return null;
			const box = element.getBoundingClientRect();
			for (const sticky of document.querySelectorAll<HTMLElement>("*")) {
				if (getComputedStyle(sticky).position !== "sticky" || sticky.contains(element)) continue;
				const head = sticky.getBoundingClientRect();
				// Stuck at the top, and the focused control starts under its bottom edge.
				if (Math.abs(head.top) < 1 && box.top < head.bottom && box.bottom > head.top)
					return `${element.tagName.toLowerCase()} "${element.textContent?.trim().slice(0, 40)}"`;
			}
			return null;
		});
		if (covered) hidden.push(covered);
		scrolled = Math.max(scrolled, await page.evaluate(() => window.scrollY));
	}
	// The check means something only if the page did scroll under the head.
	expect(scrolled).toBeGreaterThan(0);
	expect(hidden).toEqual([]);
});
