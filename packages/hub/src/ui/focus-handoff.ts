import { type RefObject, useLayoutEffect, useRef } from "react";

/**
 * Hands the focus on when `item` leaves the page holding it (itself or a control inside it, such as its ⋮ menu), so
 * that it does not fall to the page: to what `next(item)` gives, if anything. A layout cleanup runs while the item is
 * still on the page, so it can tell it had the focus.
 */
export function useFocusHandoff<T extends HTMLElement>(
	item: RefObject<T | null>,
	next: (item: T) => HTMLElement | null | undefined,
): void {
	const handoff = useRef(next);
	useLayoutEffect(() => {
		handoff.current = next;
	});
	useLayoutEffect(() => {
		const element = item.current;
		return () => {
			if (element?.contains(document.activeElement)) handoff.current(element)?.focus();
		};
	}, [item]);
}
