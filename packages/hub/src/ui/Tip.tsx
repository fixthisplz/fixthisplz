import { useId, useRef } from "react";
import type { TipId } from "../shared/tips.js";
import { messages } from "./messages.js";
import { useDismissTip, useTips } from "./tip-queries.js";

const text = messages.tips;
// Where the focus can go once a tip is hidden: a heading, or a control (another tip's own button among them).
const NEXT = [
	"h1, h2, h3, a[href], summary, [tabindex]:not([tabindex='-1'])",
	"button:not([disabled]), input:not([disabled]):not([type='hidden']), select:not([disabled]), textarea:not([disabled])",
].join(", ");

// Focuses the first heading or control after the tip that takes the focus (one hidden at this width does not), else
// the main region.
function focusAfter(tip: HTMLElement): void {
	const following = [...document.querySelectorAll<HTMLElement>(NEXT)].filter(
		(element) => !tip.contains(element) && tip.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING,
	);
	const main = tip.closest<HTMLElement>("main");
	for (const element of main ? [...following, main] : following) {
		if (element.matches("h1, h2, h3, main") && !element.hasAttribute("tabindex"))
			element.setAttribute("tabindex", "-1");
		element.focus();
		if (document.activeElement === element) return;
	}
}

/**
 * A good-practice tip (spec §9), shown where it applies while tips are on and the person did not hide it: a note with
 * its title and text and *Hide this tip*, the focus then moving to the heading or control that follows the tip.
 */
export function Tip({ id }: { id: TipId }) {
	const tips = useTips();
	const dismiss = useDismissTip();
	const note = useRef<HTMLDivElement>(null);
	const titleId = useId();
	if (!tips.data?.enabled || tips.data.dismissed.includes(id)) return null;
	const { title, text: body } = text.items[id];

	function hide(): void {
		if (note.current) focusAfter(note.current);
		dismiss.mutate(id);
	}

	return (
		<div ref={note} className="tip" role="note" aria-labelledby={titleId}>
			<div className="tip-body">
				<p className="tip-line">
					<strong id={titleId}>{title}</strong>
				</p>
				<p className="tip-line">{body}</p>
			</div>
			<button type="button" className="btn tip-hide" aria-label={text.hideLabel(title)} onClick={hide}>
				{text.hide}
			</button>
		</div>
	);
}
