import { createHmac } from "node:crypto";
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";

const SITE = "https://shop.example.com";

/** A context report.schema.json accepts, as the widget sends it. */
const context = {
	schema_version: 1,
	widget_version: "0.1.0",
	url: `${SITE}/cart`,
	title: "Cart",
	locale: "en-GB",
	timezone: "Europe/Paris",
	user_agent: "Mozilla/5.0",
	viewport: "1280x720",
	element: null,
	console: [],
	network: [],
};

/** A local receiver on 127.0.0.1: what it got, answered 204. */
async function webhookReceiver() {
	const received: { headers: IncomingHttpHeaders; body: string }[] = [];
	const server = createServer((request, response) => {
		let body = "";
		request.on("data", (chunk) => {
			body += chunk;
		});
		request.on("end", () => {
			received.push({ headers: request.headers, body });
			response.writeHead(204).end();
		});
	});
	await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
	const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`;
	const close = () => {
		server.closeAllConnections();
		server.close();
	};
	return { url, received, close };
}

test("a new report reaches the project's webhook on a local receiver, signed, and shows in its delivery log", async ({
	page,
	request,
	browserName,
}) => {
	const receiver = await webhookReceiver();
	try {
		// A project whose site may send reports.
		await page.goto("/projects");
		await page.getByRole("button", { name: "New project" }).click();
		await page.getByLabel("Name").fill(`Shop ${browserName}`);
		await page.getByRole("button", { name: "Create the project" }).click();
		await expect(page).toHaveURL(/\/projects\/\d+/);
		const projectPath = new URL(page.url()).pathname.match(/^\/projects\/\d+/)?.[0];
		await page.goto(`${projectPath}/addresses`);
		await page.getByLabel("Address", { exact: true }).fill(SITE);
		await page.getByRole("button", { name: "Add address" }).click();
		await expect(page.getByRole("list", { name: "Allowed addresses" })).toContainText(SITE);
		await page.goto(`${projectPath}/widget`);
		const publicKey = (await page.locator(".key .mono").first().textContent())?.match(/pk_[\w-]+/)?.[0];
		expect(publicKey).toBeTruthy();

		// A signed generic JSON webhook for new reports; its secret is shown once.
		await page.goto(`${projectPath}/notifications`);
		await page.getByRole("button", { name: "Add a webhook" }).click();
		const dialog = page.getByRole("dialog");
		await dialog.getByLabel("URL").fill(receiver.url);
		await dialog.getByLabel("New reports").check();
		await dialog.getByRole("button", { name: "Add the webhook" }).click();
		const secret = await dialog.getByRole("textbox", { name: "Signing secret" }).inputValue();
		expect(secret).not.toBe("");
		await dialog.getByRole("button", { name: "Close" }).click();

		// A report from the site, with the reporter's e-mail, which the webhook must never carry.
		const sent = await request.post(`/api/v1/projects/${publicKey}/reports`, {
			headers: { Origin: SITE },
			multipart: {
				description: "The Buy now button does nothing.",
				context: JSON.stringify(context),
				reporter_email: "visitor@example.com",
			},
		});
		expect(sent.status()).toBe(201);
		const { id } = (await sent.json()) as { id: number };

		await expect.poll(() => receiver.received.length, { timeout: 20_000 }).toBe(1);
		const [delivery] = receiver.received;
		expect(delivery?.headers["x-fixthisplz-event"]).toBe("report.created");
		expect(delivery?.headers["x-fixthisplz-webhook-version"]).toBe("1");
		const signature = `sha256=${createHmac("sha256", secret)
			.update(delivery?.body ?? "")
			.digest("hex")}`;
		expect(delivery?.headers["x-fixthisplz-signature"]).toBe(signature);
		const payload = JSON.parse(delivery?.body ?? "null");
		expect(payload).toMatchObject({
			event: "report.created",
			project: { name: `Shop ${browserName}` },
			report: { id, excerpt: "The Buy now button does nothing.", pageUrl: `${SITE}/cart` },
		});
		expect(payload.id).toMatch(/^evt_/);
		expect(Date.parse(payload.timestamp)).not.toBeNaN();
		expect(delivery?.body).not.toContain("visitor@example.com");

		// The delivery log shows it delivered, with the receiver's answer.
		await page.getByRole("link", { name: /^Deliveries of / }).click();
		const row = page.getByRole("row", { name: /New reports/ });
		await expect(row).toContainText("Delivered", { timeout: 15_000 });
		await expect(row).toContainText("204");
	} finally {
		receiver.close();
	}
});
