import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { messages } from "../../src/ui/messages.js";
import { ReportScreenshot } from "../../src/ui/ReportScreenshot.js";

const text = messages.report;

describe("ReportScreenshot", () => {
	const html = renderToStaticMarkup(
		<ReportScreenshot reportId={7} number={3} capture={{ method: "tab", masked: false }} />,
	);
	const buttons = [...html.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map((match) => match[1] ?? "");

	it("makes the screenshot itself a button named for opening it full size", () => {
		const image = buttons.find((content) => content.includes("<img"));
		expect(image).toContain(`alt="${text.screenshot}"`);
		expect(image).toContain(`<span class="sr">${text.enlarge}</span>`);
	});

	it("offers a visible Open full size button with a decorative icon, the capture method staying text", () => {
		const open = buttons.find((content) => !content.includes("<img"));
		expect(open).toContain("<svg");
		expect(open).toContain('aria-hidden="true"');
		expect(open).toContain(text.enlarge);
		expect(html).toContain(`<span>${text.capture.tab}</span>`);
	});
});
