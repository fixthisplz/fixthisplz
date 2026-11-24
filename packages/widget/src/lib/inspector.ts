/* Element picker (spec 5, step 2). Mouse, touch and keyboard; page handlers never see the picking events.
 * Resolves with the chosen Element, 'page' (whole page) or null (cancelled). Leaves nothing behind. Its bar and
 * highlight live in the widget's shadow root: its own events are recognised by their composed path. */

import type { Translate } from "./dom.js";
import { activeElementOf, fromOwnUi, make, UI_ATTR } from "./dom.js";
import { describeElement, summarizeElement } from "./element.js";

/** What the picker resolves with: an element, the whole page, or null when cancelled. */
export type InspectResult = Element | "page" | null;

export interface InspectOptions {
	t: Translate;
	/** The widget's shadow root, where the bar and the highlight go. */
	ui: ShadowRoot;
	sensitiveSelectors?: unknown;
}

/** disabled exists on form controls only. */
type Focusable = HTMLElement & { disabled?: boolean };

const FOCUSABLE = [
	"a[href]",
	"area[href]",
	"button",
	'input:not([type="hidden"])',
	"select",
	"textarea",
	"iframe",
	"summary",
	"audio[controls]",
	"video[controls]",
	"[tabindex]",
	'[contenteditable]:not([contenteditable="false"])',
].join(",");
// Every event that could make the page react while the visitor is pointing at it.
const BLOCKED = [
	"pointerdown",
	"pointerup",
	"mousedown",
	"mouseup",
	"click",
	"dblclick",
	"auxclick",
	"touchstart",
	"touchend",
	"focus",
	"focusin",
	"submit",
	// Typing, pasting, dropping or deleting into a page field that Tab focused.
	"beforeinput",
	"paste",
	"cut",
	"drop",
];
const EDIT_SHORTCUTS = new Set(["v", "x", "z", "y"]);

const TOUCH_GRACE_MS = 1000;
// Event targets are nodes; DOM typings only say EventTarget.
const asNode = (target: EventTarget | null): Node | null => target as Node | null;
/** The page element the event started on, inside the page's own open shadow roots too (event.target is their host). */
const pageTarget = (event: Event): Node | null => asNode(event.composedPath()[0] ?? event.target);
const isOwnUi = (node: Node | null): boolean =>
	Boolean(node && node.nodeType === 1 && (node as Element).closest(`[${UI_ATTR}]`));
const isPickable = (node: Node | null): node is Element =>
	Boolean(node && node.nodeType === 1 && node !== document.documentElement && !isOwnUi(node));

function pageFocusables(): Focusable[] {
	return Array.from(document.querySelectorAll<Focusable>(FOCUSABLE)).filter(
		(el) =>
			!isOwnUi(el) && !el.disabled && el.tabIndex >= 0 && el.getClientRects().length > 0 && !el.closest("[inert]"),
	);
}

let active: { promise: Promise<InspectResult>; focusBar: () => void; cancel: () => void } | null = null;

/** Brings focus back to the instruction bar of the active picker, if any. */
export function focusInspect(): void {
	active?.focusBar();
}

/** Cancels the active picker, if any: it resolves with null. */
export function cancelInspect(): void {
	active?.cancel();
}

type Listener = readonly [EventTarget, string, (event: never) => void, AddEventListenerOptions];

export function inspect({ t, ui, sensitiveSelectors = [] }: InspectOptions): Promise<InspectResult> {
	if (active) {
		active.focusBar();
		return active.promise;
	}

	let resolvePromise: (result: InspectResult) => void = () => {};
	const promise = new Promise<InspectResult>((resolve) => {
		resolvePromise = resolve;
	});

	let current: Element | null = null;
	let lastPointer = "mouse";
	let lastTouchAt = 0;
	let frame = 0;
	const history: Element[] = [];

	const box = make("div", { class: "fixthisplz-highlight", "aria-hidden": "true" });
	const status = make("p", {
		class: "fixthisplz-inspect-status",
		role: "status",
		"aria-live": "polite",
		text: t("inspectHint"),
	});
	const selectButton = make("button", {
		type: "button",
		class: "fixthisplz-btn fixthisplz-btn-primary",
		text: t("select"),
	});
	const pageButton = make("button", { type: "button", class: "fixthisplz-btn", text: t("wholePage") });
	const cancelButton = make("button", { type: "button", class: "fixthisplz-btn", text: t("cancel") });
	selectButton.disabled = true;
	const bar = make(
		"div",
		{ class: "fixthisplz-inspect-bar", role: "group", "aria-label": t("inspectHint"), tabindex: "-1" },
		[status, make("div", { class: "fixthisplz-inspect-actions" }, [selectButton, pageButton, cancelButton])],
	);
	const root = make("div", { id: "fixthisplz-inspector", class: "fixthisplz-ui", [UI_ATTR]: true }, [box, bar]);

	function place(): void {
		frame = 0;
		if (!current?.isConnected) {
			box.style.display = "none";
			return;
		}
		const r = current.getBoundingClientRect();
		Object.assign(box.style, {
			display: "block",
			top: `${r.top}px`,
			left: `${r.left}px`,
			width: `${r.width}px`,
			height: `${r.height}px`,
		});
	}
	const schedule = (): void => {
		if (!frame) {
			frame = requestAnimationFrame(place);
		}
	};

	function announce(el: Element): void {
		const what = summarizeElement(describeElement(el, { sensitiveSelectors }));
		const template = t("inspectHighlighted");
		status.textContent = template.includes("%s") ? template.replace("%s", what) : what;
	}

	function highlight(el: Node | null, { keepHistory = false } = {}): void {
		if (!isPickable(el) || el === current) {
			return;
		}
		if (!keepHistory) {
			history.length = 0;
		}
		current = el;
		selectButton.disabled = false;
		announce(el);
		schedule();
	}

	function finish(result: InspectResult): void {
		cleanup();
		resolvePromise(result);
	}

	function block(event: Event): void {
		if (fromOwnUi(event)) {
			return;
		}
		const target = pageTarget(event);
		event.stopImmediatePropagation();
		if (event.type === "touchstart" || event.type === "touchend") {
			lastTouchAt = Date.now(); // no preventDefault: scrolling and the compatibility click must still happen
			return;
		}
		event.preventDefault();
		if (event.type === "pointerdown") {
			lastPointer = (event as PointerEvent).pointerType || "mouse";
			if (lastPointer === "touch") {
				lastTouchAt = Date.now();
			}
		} else if (event.type === "focusin") {
			highlight(target);
		} else if (event.type === "click") {
			if (lastPointer === "touch" && target !== current) {
				highlight(target); // first tap highlights, second tap on the same element selects
				return;
			}
			if (isPickable(target)) {
				finish(target);
			}
		}
	}

	function onMove(event: PointerEvent): void {
		// Touch also fires emulated mouse moves just before its click: they must not count as a first tap.
		if (event.pointerType !== "mouse" && event.pointerType !== "pen") {
			return;
		}
		if (Date.now() - lastTouchAt < TOUCH_GRACE_MS || fromOwnUi(event)) {
			return;
		}
		highlight(pageTarget(event));
	}

	function moveFocus(backwards: boolean): void {
		const order: Focusable[] = [selectButton, pageButton, cancelButton, ...pageFocusables()].filter(
			(el) => !el.disabled,
		);
		// In the bar, document.activeElement is the host element. Any element may be searched for.
		const index = order.indexOf((activeElementOf(root) ?? document.activeElement) as Focusable);
		const next =
			index === -1 ? (backwards ? order.length - 1 : 0) : (index + (backwards ? -1 : 1) + order.length) % order.length;
		const target = order[next];
		if (target) {
			target.focus();
			if (!isOwnUi(target)) {
				highlight(target); // focusin is blocked for page elements, so follow focus here too
			}
		}
	}

	function onKey(event: KeyboardEvent): void {
		const target = asNode(event.target);
		const inUi = fromOwnUi(event);
		switch (event.key) {
			case "Escape":
				event.preventDefault();
				event.stopImmediatePropagation();
				finish(null);
				return;
			case "Tab":
				event.preventDefault();
				event.stopImmediatePropagation();
				moveFocus(event.shiftKey);
				return;
			case "ArrowUp":
				if (current && isPickable(current.parentElement)) {
					event.preventDefault();
					event.stopImmediatePropagation();
					const child = current;
					highlight(current.parentElement, { keepHistory: true });
					history.push(child);
				}
				return;
			case "ArrowDown":
				if (history.length > 0) {
					event.preventDefault();
					event.stopImmediatePropagation();
					highlight(history.pop() ?? null, { keepHistory: true });
				}
				return;
			case "Enter":
			case " ":
				if (event.key === " " && (target === document.body || target === document.documentElement)) {
					event.stopImmediatePropagation(); // nothing focused: Space still scrolls the page
					return;
				}
				if (!inUi) {
					event.preventDefault();
					event.stopImmediatePropagation();
					if (event.key === "Enter" && current) {
						finish(current);
					}
				}
				return;
			default:
				if (!inUi) {
					event.stopImmediatePropagation(); // page shortcuts stay quiet while picking
					const command = event.ctrlKey || event.metaKey;
					const printable = event.key.length === 1 && !command && !event.altKey;
					if (
						printable ||
						event.key === "Backspace" ||
						event.key === "Delete" ||
						(command && EDIT_SHORTCUTS.has(event.key.toLowerCase()))
					) {
						event.preventDefault(); // never edit a page field while picking; scrolling keys still work
					}
				}
		}
	}

	const listeners: Listener[] = [
		...BLOCKED.map((type): Listener => [document, type, block, { capture: true, passive: false }]),
		[document, "pointermove", onMove, { capture: true, passive: true }],
		[document, "keydown", onKey, { capture: true }],
		[window, "scroll", schedule, { capture: true, passive: true }],
		[window, "resize", schedule, { passive: true }],
	];

	function cleanup(): void {
		for (const [target, type, fn, opts] of listeners) {
			target.removeEventListener(type, fn as EventListener, opts);
		}
		if (frame) {
			cancelAnimationFrame(frame);
		}
		root.remove();
		active = null;
	}

	selectButton.addEventListener("click", () => current && finish(current));
	pageButton.addEventListener("click", () => finish("page"));
	cancelButton.addEventListener("click", () => finish(null));

	ui.appendChild(root);
	for (const [target, type, fn, opts] of listeners) {
		// Each listener is registered for the event type it is written for.
		target.addEventListener(type, fn as EventListener, opts);
	}
	bar.focus();

	active = { promise, focusBar: () => bar.focus(), cancel: () => finish(null) };
	return promise;
}
