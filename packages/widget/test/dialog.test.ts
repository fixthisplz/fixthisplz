// @vitest-environment happy-dom
// The report dialog (spec 6.7): validation, submit and error mapping, in a real DOM (a shadow root, a form).
import assert from "node:assert/strict";
import type { MaskingSettings } from "@fixthisplz/schema";
import { afterEach, beforeEach, test, vi } from "vitest";
import type { CaptchaOptions } from "../src/index.js";
import { openDialog } from "../src/lib/dialog.js";
import { translator } from "../src/lib/i18n.js";
import { catalogs } from "../src/lib/messages.js";
import { type FixThisPlzOptions, resolveOptions } from "../src/options.js";

const t = translator(catalogs, "en", {});
const en = catalogs.en;

/** Moves the page to url (happy-dom's own API: a page cannot change its origin). */
const setUrl = (url: string) => (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(url);

beforeEach(() => setUrl("https://site.test/shop?order=42"));

afterEach(() => {
	document.body.replaceChildren();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

/** Opens the dialog in a fresh shadow root with these options; returns its parts and what onClose saw. */
function dialog(
	options: Partial<FixThisPlzOptions> = {},
	element: Element | null = null,
	unsent: { description: string; email: string } | null = null,
	masking?: MaskingSettings,
) {
	const onSubmit = vi.fn(async () => ({ number: "#42" }));
	const host = document.createElement("fixthisplz-widget");
	document.body.append(host);
	const ui = host.attachShadow({ mode: "open" });
	const config = resolveOptions({ onSubmit, ...options } as FixThisPlzOptions, "https://site.test/");
	const onClose = vi.fn();
	const diagnostics = { console: [{ level: "error", message: "Boom", at: "2026-11-24T10:00:00.000Z" }], network: [] };
	const handle = openDialog({
		config,
		t,
		ui,
		diagnostics,
		masking: masking ?? config.masking,
		element,
		unsent,
		onClose,
	});
	const $ = <T extends Element | null>(selector: string) => ui.querySelector(selector) as T;
	const form = {
		description: $<HTMLTextAreaElement>(".fixthisplz-textarea"),
		email: $<HTMLInputElement | null>("input[type=email]"),
		honeypot: $<HTMLInputElement>('input[name="website"]'),
		submit: $<HTMLButtonElement>("button[type=submit]"),
		alert: $<HTMLElement>('[role="alert"]'),
		descriptionError: $<HTMLElement>('[id^="fixthisplz-description-error"]'),
		emailError: $<HTMLElement | null>('[id^="fixthisplz-email-error"]'),
		success: $<HTMLElement>(".fixthisplz-success-text"),
		errorDownloads: $<HTMLElement>(".fixthisplz-form .fixthisplz-downloads"),
	};
	const send = () => form.submit.click();
	return { ui, handle, onSubmit, onClose, form, send };
}

test("an empty description is refused next to the field, and nothing is sent", async () => {
	const { ui, onSubmit, form, send } = dialog();
	form.description.value = "   ";
	send();
	await Promise.resolve();
	assert.equal(form.descriptionError.hidden, false);
	assert.equal(form.descriptionError.textContent, en.descriptionError);
	assert.equal(form.description.getAttribute("aria-invalid"), "true");
	assert.equal(ui.activeElement, form.description);
	assert.equal(form.submit.disabled, false);
	assert.equal(onSubmit.mock.calls.length, 0);

	form.description.value = "Fixed";
	form.description.dispatchEvent(new Event("input"));
	assert.equal(form.descriptionError.hidden, true, "typing clears the error");
});

test("an invalid e-mail is refused; an empty one is fine and not sent", async () => {
	const { ui, onSubmit, form, send } = dialog({ dialog: { askEmail: true } });
	const email = form.email as HTMLInputElement;
	form.description.value = "The cart is empty";
	email.value = "not an address";
	send();
	await Promise.resolve();
	assert.equal(form.emailError?.textContent, en.emailError);
	assert.equal(ui.activeElement, email);
	assert.equal(onSubmit.mock.calls.length, 0);

	email.value = "";
	send();
	await vi.waitFor(() => assert.equal(onSubmit.mock.calls.length, 1));
	assert.equal("reporterEmail" in (onSubmit.mock.calls[0] as unknown as [object])[0], false);
});

test("submit hands the typed submission to onSubmit once, then shows the number", async () => {
	const element = document.createElement("button");
	element.textContent = "Pay";
	document.body.append(element);
	const { ui, onSubmit, form, send } = dialog({ dialog: { askEmail: true }, metadata: { app: "2.3.1" } }, element);
	form.description.value = "  Pay does nothing  ";
	(form.email as HTMLInputElement).value = "jane@example.test";
	send();
	send(); // a second click while the first is in flight never reaches onSubmit
	assert.equal(form.submit.disabled, true);
	await vi.waitFor(() => assert.equal(form.success.textContent, "Report #42 sent."));
	assert.equal(onSubmit.mock.calls.length, 1);
	const [submission] = onSubmit.mock.calls[0] as unknown as [Record<string, unknown>];
	assert.equal(submission.description, "  Pay does nothing  ");
	assert.equal(submission.reporterEmail, "jane@example.test");
	assert.equal(submission.screenshot, undefined, "no screenshot was taken");
	const context = submission.context as Record<string, unknown>;
	assert.equal(context.url, "https://site.test/shop?order=42", "an unlisted parameter stays readable");
	assert.deepEqual(context.metadata, { app: "2.3.1" });
	assert.equal((context.element as { tag: string }).tag, "button");
	assert.equal((context.console as unknown[]).length, 1);
	assert.equal(ui.activeElement, form.success);
});

test("a callback that throws shows the generic error with the downloads, and the form can be sent again", async () => {
	const { onSubmit, form, send } = dialog();
	onSubmit.mockRejectedValueOnce(new Error("offline"));
	form.description.value = "Broken";
	send();
	await vi.waitFor(() => assert.equal(form.alert.hidden, false));
	assert.equal(form.alert.textContent, en.errorGeneric);
	assert.equal(form.errorDownloads.hidden, false, "the report can still be downloaded");
	assert.equal(form.submit.disabled, false);
	assert.equal(form.submit.textContent, en.submit);
	assert.equal(form.description.value, "Broken", "the text is kept");

	send();
	await vi.waitFor(() => assert.equal(form.success.textContent, "Report #42 sent."));
	assert.equal(onSubmit.mock.calls.length, 2);
});

test("the preview and the submission use the masking setting the dialog was given", async () => {
	setUrl("https://site.test/shop?token=abc&order=42");
	const masked = dialog();
	assert.match(masked.ui.querySelector(".fixthisplz-context-json")?.textContent ?? "", /token=…&order=42/);
	document.body.replaceChildren();

	const { ui, onSubmit, form, send } = dialog({}, null, null, { enabled: false, keys: [] });
	assert.match(ui.querySelector(".fixthisplz-context-json")?.textContent ?? "", /token=abc&order=42/);
	form.description.value = "Broken";
	send();
	await vi.waitFor(() => assert.equal(onSubmit.mock.calls.length, 1));
	const [submission] = onSubmit.mock.calls[0] as unknown as [{ context: { url: string } }];
	assert.equal(submission.context.url, "https://site.test/shop?token=abc&order=42");
});

/** A fetch answering with status and body; records the requests. */
function respond(status: number, body: unknown) {
	const calls: RequestInit[] = [];
	vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
		calls.push(init);
		return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
	});
	return calls;
}

test("endpoint refusals are mapped to messages: a 422 shows the server's text, a 429 the translated one", async () => {
	respond(422, { code: "fixthisplz_invalid", message: "Say more, please." });
	const { form, send } = dialog({ onSubmit: undefined, endpoint: "/api/reports" });
	form.description.value = "Broken";
	send();
	await vi.waitFor(() => assert.equal(form.alert.textContent, "Say more, please."));
	assert.equal(form.errorDownloads.hidden, true, "a refusal the visitor can fix offers no downloads");

	respond(429, { code: "fixthisplz_rate_limited", message: "Slow down" });
	send();
	await vi.waitFor(() => assert.equal(form.alert.textContent, en.errorRateLimit));
	assert.equal(form.errorDownloads.hidden, false, "a refusal the form cannot fix offers the downloads");
});

test("editing the form after a refusal hides the refusal and its downloads", async () => {
	respond(500, { code: "fixthisplz_store_failed", message: "Disk" });
	const { form, send } = dialog({ onSubmit: undefined, endpoint: "/api/reports" });
	form.description.value = "Broken";
	send();
	await vi.waitFor(() => assert.equal(form.alert.hidden, false));
	assert.equal(form.errorDownloads.hidden, false);

	form.description.value = "Broken: the Buy now button does nothing.";
	form.description.dispatchEvent(new Event("input", { bubbles: true }));
	assert.equal(form.alert.hidden, true);
	assert.equal(form.errorDownloads.hidden, true);
});

test("a filled honeypot is posted to the endpoint, which answers a silent success", async () => {
	const calls = respond(201, { id: 0, number: "" });
	const { form, send } = dialog({ onSubmit: undefined, endpoint: "/api/reports" });
	form.description.value = "Buy cheap pills";
	form.honeypot.value = "https://spam.test";
	send();
	await vi.waitFor(() => assert.equal(form.success.textContent, en.sentTitle));
	assert.equal((calls[0] as RequestInit).body instanceof FormData, true);
	assert.equal(((calls[0] as RequestInit).body as FormData).get("website"), "https://spam.test");
});

test("a page whose address is not a web address cannot be reported", async () => {
	setUrl("about:blank");
	const { onSubmit, form, send } = dialog();
	form.description.value = "Broken";
	send();
	await vi.waitFor(() => assert.equal(form.alert.textContent, en.errorPageUrl));
	assert.equal(onSubmit.mock.calls.length, 0);
});

/** A fake turnstile whose token is `token`; installed as the provider global, its script "loads" at once. */
function turnstile(token: string) {
	const api = { render: vi.fn(() => "w1"), getResponse: vi.fn(() => token), reset: vi.fn(), remove: vi.fn() };
	vi.stubGlobal("turnstile", api);
	vi.spyOn(document.head, "appendChild").mockImplementation((node) => {
		queueMicrotask(() => (node as HTMLScriptElement).onload?.(new Event("load")));
		return node;
	});
	return api;
}

let captchaScripts = 0;
/** Turnstile with a new script URL each time: loads are cached per URL. */
function captcha(): CaptchaOptions {
	captchaScripts += 1;
	return { provider: "turnstile", siteKey: "key", scriptUrl: `https://captcha.test/${captchaScripts}.js` };
}

test("captcha: the token is sent; an unsolved challenge asks for it without resetting it", async () => {
	const api = turnstile("");
	const { onSubmit, form, send } = dialog({ captcha: captcha() });
	form.description.value = "Broken";
	send();
	await vi.waitFor(() => assert.equal(form.alert.textContent, en.errorCaptchaRequired));
	assert.equal(api.reset.mock.calls.length, 0);
	assert.equal(onSubmit.mock.calls.length, 0);

	api.getResponse.mockReturnValue("tok");
	send();
	await vi.waitFor(() => assert.equal(onSubmit.mock.calls.length, 1));
	assert.equal((onSubmit.mock.calls[0] as unknown as [{ captchaToken: string }])[0].captchaToken, "tok");
});

test("captcha: a refused report resets the single-use token; closing removes the widget", async () => {
	const api = turnstile("tok");
	const { handle, onSubmit, onClose, form, send } = dialog({ captcha: captcha() });
	onSubmit.mockRejectedValueOnce(new Error("refused"));
	form.description.value = "Broken";
	send();
	await vi.waitFor(() => assert.equal(form.alert.textContent, en.errorGeneric));
	assert.equal(api.reset.mock.calls.length, 1);
	handle.close();
	assert.equal(onClose.mock.calls.length, 1);
	await vi.waitFor(() => assert.equal(api.remove.mock.calls.length, 1));
});

test("captcha: a provider that cannot load says so on submit", async () => {
	vi.spyOn(document.head, "appendChild").mockImplementation((node) => {
		queueMicrotask(() => (node as HTMLScriptElement).onerror?.(new Event("error")));
		return node;
	});
	const { form, send } = dialog({ captcha: captcha() });
	form.description.value = "Broken";
	send();
	await vi.waitFor(() => assert.equal(form.alert.textContent, en.errorCaptchaUnavailable));
});

test("Escape and Cancel close the dialog and call onClose once", () => {
	const { ui, onClose } = dialog();
	const panel = ui.querySelector('[role="dialog"]') as HTMLElement;
	panel.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true }));
	assert.equal(ui.querySelector('[role="dialog"]'), null);
	assert.equal(onClose.mock.calls.length, 1);

	const second = dialog();
	(Array.from(second.ui.querySelectorAll("button")).find((b) => b.textContent === en.cancel) as HTMLElement).click();
	assert.equal(second.ui.querySelector('[role="dialog"]'), null);
	second.handle.close(); // already closed: nothing happens
	assert.equal(second.onClose.mock.calls.length, 1);
});

test("closing keeps the typed text for the next dialog; a sent report or an empty form keeps nothing", async () => {
	const first = dialog({ dialog: { askEmail: true } });
	first.form.description.value = "The menu overlaps the logo";
	(first.form.email as HTMLInputElement).value = "jane@example.com";
	first.handle.close();
	const kept = { description: "The menu overlaps the logo", email: "jane@example.com" };
	assert.deepEqual(first.onClose.mock.calls[0], [kept]);

	const second = dialog({ dialog: { askEmail: true } }, null, kept);
	assert.equal(second.form.description.value, kept.description);
	assert.equal((second.form.email as HTMLInputElement).value, kept.email);
	assert.equal(second.ui.activeElement, second.form.description);
	second.send();
	await vi.waitFor(() => assert.equal(second.form.success.textContent, "Report #42 sent."));
	second.handle.close();
	assert.deepEqual(second.onClose.mock.calls[0], [null], "sent: nothing to keep");

	const empty = dialog();
	empty.form.description.value = "  ";
	empty.handle.close();
	assert.deepEqual(empty.onClose.mock.calls[0], [null], "nothing typed");
});
