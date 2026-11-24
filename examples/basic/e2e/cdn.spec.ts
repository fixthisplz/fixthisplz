import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { validateContext } from "../endpoint.js";
import { reportButton, reportDialog } from "./widget.js";

// The CDN build (packages/widget/dist/cdn) on a page with no bundler: one <script type="module">, the chunks and the
// bundled dependencies loaded from the same folder. Served here by routes, as a CDN would.
const cdn = fileURLToPath(new URL("../../../packages/widget/dist/cdn/", import.meta.url));

const page = `<!doctype html>
<html lang="fr">
	<head><meta charset="utf-8" /><title>CDN</title></head>
	<body>
		<p id="target">Un texte avec une faute.</p>
		<script type="module">
			import { FixThisPlz } from "/cdn/index.js";
			FixThisPlz.init({
				onSubmit: (submission) => {
					window.received = submission;
					return { number: "#7" };
				},
				dialog: { captureMethod: "dom" },
			});
		</script>
	</body>
</html>`;

test("the CDN build works from a <script type=module>, in French, page reconstruction included", async ({
	page: tab,
}) => {
	await tab.route("**/cdn/*", (route) =>
		route.fulfill({ path: cdn + basename(new URL(route.request().url()).pathname) }),
	);
	await tab.route("**/cdn-page", (route) => route.fulfill({ contentType: "text/html", body: page }));
	await tab.goto("/cdn-page");

	await expect(reportButton(tab)).toHaveAttribute("aria-label", "Signaler un bug");
	await reportButton(tab).click();
	await tab.locator("#target").click();
	const dialog = reportDialog(tab);
	await dialog.getByLabel("Description").fill("Il y a une faute.");
	await dialog.getByLabel("Joindre une capture d’écran").check();
	await expect(dialog.locator(".fixthisplz-shot-image")).toBeVisible({ timeout: 20_000 });
	await dialog.getByRole("button", { name: "Valider" }).click();
	await expect(dialog.getByText("Signalement #7 envoyé.")).toBeVisible();

	const submission = await tab.evaluate(() => {
		const { context, screenshot } = (window as unknown as { received: { context: unknown; screenshot: Blob } })
			.received;
		return { context, isBlob: screenshot instanceof Blob, type: screenshot.type };
	});
	expect(validateContext(submission.context), JSON.stringify(validateContext.errors)).toBe(true);
	expect(submission).toMatchObject({ isBlob: true, type: "image/jpeg" });
});
