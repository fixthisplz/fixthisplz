// @vitest-environment happy-dom
// The element picker (spec 6.7): mouse, touch and keyboard, and what the page never sees while it runs. The shadow
// DOM parts (own events by composed path, Tab order, page components) are in shadow.test.ts.
import assert from "node:assert/strict";
import { afterEach, test, vi } from "vitest";
import { translator } from "../src/lib/i18n.js";
import { cancelInspect, inspect } from "../src/lib/inspector.js";
import { catalogs } from "../src/lib/messages.js";

const t = translator(catalogs, "en", {});

afterEach(() => {
	cancelInspect();
	document.body.replaceChildren();
});

/** A page with a card holding a title and a field, and a picker over it. */
function page() {
	const title = document.createElement("h3");
	title.textContent = "Pro plan";
	const field = document.createElement("input");
	const card = document.createElement("section");
	card.append(title, field);
	const host = document.createElement("fixthisplz-widget");
	host.setAttribute("data-fixthisplz-ui", "");
	document.body.append(card, host);
	const ui = host.attachShadow({ mode: "open" });
	const pageClicks = vi.fn();
	document.body.addEventListener("click", pageClicks);
	const result = inspect({ t, ui });
	const [select, wholePage, cancel] = Array.from(ui.querySelectorAll("button"));
	const status = ui.querySelector('[role="status"]') as HTMLElement;
	return { title, field, card, ui, pageClicks, result, select, wholePage, cancel, status };
}

const pointer = (type: string, target: Element, pointerType = "mouse") =>
	target.dispatchEvent(new PointerEvent(type, { pointerType, bubbles: true, composed: true, cancelable: true }));
const click = (target: Element) =>
	target.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true, cancelable: true }));
const key = (target: Element, name: string) => {
	const event = new KeyboardEvent("keydown", { key: name, bubbles: true, composed: true, cancelable: true });
	target.dispatchEvent(event);
	return event;
};

test("a mouse click picks the element under it; the page's own click handler never runs", async () => {
	const { title, pageClicks, ui, result } = page();
	pointer("pointerdown", title);
	click(title);
	assert.equal(await result, title);
	assert.equal(pageClicks.mock.calls.length, 0);
	assert.equal(ui.getElementById("fixthisplz-inspector"), null, "the picker leaves nothing behind");
});

test("hovering highlights and announces; Select picks the highlighted element", async () => {
	const { title, select, status, result } = page();
	assert.equal(select?.disabled, true, "nothing to select yet");
	pointer("pointermove", title);
	assert.equal(select?.disabled, false);
	assert.match(status.textContent ?? "", /^Highlighted: heading – Pro plan\./);
	select?.click();
	assert.equal(await result, title);
});

test("touch: the first tap highlights, a second tap on the same element picks it", async () => {
	const { title, card, status, result } = page();
	pointer("pointerdown", card, "touch");
	click(card);
	pointer("pointerdown", title, "touch");
	click(title);
	assert.match(status.textContent ?? "", /^Highlighted: heading/, "the title is highlighted, not picked");
	pointer("pointerdown", title, "touch");
	click(title);
	assert.equal(await result, title);
});

test("keyboard: ArrowUp goes to the parent, ArrowDown back to the child, Enter picks", async () => {
	const { title, card, status, result } = page();
	pointer("pointermove", title);
	assert.match(status.textContent ?? "", /^Highlighted: heading – Pro plan\./);
	key(title, "ArrowUp");
	assert.match(status.textContent ?? "", /^Highlighted: section – Pro plan\./);
	key(card, "ArrowDown");
	assert.match(status.textContent ?? "", /^Highlighted: heading/);
	key(card, "ArrowUp");
	key(card, "Enter");
	assert.equal(await result, card);
});

test("typing never reaches a page field while picking; Escape cancels", async () => {
	const { field, result } = page();
	assert.equal(key(field, "a").defaultPrevented, true);
	assert.equal(key(field, "Backspace").defaultPrevented, true);
	assert.equal(key(field, "ArrowLeft").defaultPrevented, false, "scrolling keys still work");
	key(field, "Escape");
	assert.equal(await result, null);
});

test("Whole page resolves with 'page', Cancel with null; a second inspect() returns the running one", async () => {
	const first = page();
	assert.equal(inspect({ t, ui: first.ui }), first.result);
	first.wholePage?.click();
	assert.equal(await first.result, "page");
	document.body.replaceChildren();
	const second = page();
	second.cancel?.click();
	assert.equal(await second.result, null);
});
