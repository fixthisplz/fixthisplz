/* Keeps keyboard focus inside the modal report dialog (spec 5, accessibility): Tab and Shift+Tab wrap around,
 * focus that escapes is brought back, Escape asks the dialog to close. Works inside the widget's shadow root, where
 * document.activeElement and the targets of document listeners are the host element (spec 6.2, known pitfalls). */

import { activeElementOf } from "./dom.js";

const FOCUSABLE =
	'a[href], button:not([disabled]), input:not([disabled]):not([tabindex="-1"]), textarea:not([disabled]), select:not([disabled]), summary, iframe, [tabindex]:not([tabindex="-1"])';
// Anti-bot challenges open their own popups (appended to body, iframes): focus must be allowed to go there.
const PROVIDER_FRAMES =
	'iframe[src*="recaptcha"], iframe[src*="hcaptcha.com"], iframe[src*="challenges.cloudflare.com"]';
const PROVIDER_DEPTH = 3;

/** True when node is an iframe, or sits within PROVIDER_DEPTH levels of an anti-bot provider frame. */
export function isProviderFocus(node: Element | null): boolean {
	if (node?.nodeType !== 1) {
		return false;
	}
	if (node.tagName === "IFRAME") {
		return true;
	}
	let n: Element | null = node;
	for (let i = 0; i < PROVIDER_DEPTH && n && n !== document.body; i += 1, n = n.parentElement) {
		if (n.querySelector(PROVIDER_FRAMES)) {
			return true;
		}
	}
	return false;
}

/** Focusable elements of panel that are rendered and not inside a [hidden] part. */
export function focusables(panel: ParentNode): HTMLElement[] {
	return Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
		(n) => n.getClientRects().length > 0 && !n.closest("[hidden]"),
	);
}

/** Where Tab must send focus to stay inside, or null when the browser's own move is fine. list is not empty. */
export function wrapTarget<T>(list: readonly T[], active: unknown, inside: boolean, backwards: boolean): T | null {
	const first = list[0] ?? null;
	const last = list[list.length - 1] ?? null;
	if (backwards && (active === first || !inside)) {
		return last;
	}
	if (!backwards && (active === last || !inside)) {
		return first;
	}
	return null;
}

export interface FocusTrapOptions {
	root: HTMLElement;
	panel: HTMLElement;
	isActive: () => boolean;
	onEscape: () => void;
}

/**
 * Starts the trap on root (the dialog root) around panel. isActive() says whether focus must be held right now.
 * @returns Stops it.
 */
export function trapFocus({ root, panel, isActive, onEscape }: FocusTrapOptions): () => void {
	function onKeydown(event: KeyboardEvent): void {
		if (event.key === "Escape") {
			event.preventDefault();
			event.stopPropagation();
			onEscape();
			return;
		}
		if (event.key !== "Tab") {
			return;
		}
		const list = focusables(panel);
		if (list.length === 0) {
			event.preventDefault();
			return;
		}
		const active = activeElementOf(panel);
		const target = wrapTarget(list, active, panel.contains(active), event.shiftKey);
		if (target) {
			event.preventDefault();
			target.focus();
		}
	}
	function onFocusIn(event: FocusEvent): void {
		// The element that got the focus, not the host it is retargeted to; focusin targets are elements.
		const target = (event.composedPath()[0] ?? null) as Element | null;
		if (isActive() && !root.contains(target) && !isProviderFocus(target)) {
			(focusables(panel)[0] || panel).focus();
		}
	}
	root.addEventListener("keydown", onKeydown);
	document.addEventListener("focusin", onFocusIn, true);
	return () => {
		root.removeEventListener("keydown", onKeydown);
		document.removeEventListener("focusin", onFocusIn, true);
	};
}
