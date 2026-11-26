import { useEffect } from "react";

/**
 * Scrolls a popup list to its active option (`optionId`, none while closed) whenever it changes: the focus stays on
 * the field (`aria-activedescendant`), and browsers do not scroll an active descendant into view.
 */
export function useActiveOptionInView(optionId: string | undefined): void {
	useEffect(() => {
		if (optionId) document.getElementById(optionId)?.scrollIntoView({ block: "nearest" });
	}, [optionId]);
}

/** A text as the dashboard's lists compare it when searching: lowercase, without accents. */
export function searchable(text: string): string {
	return text
		.normalize("NFD")
		.replace(/\p{Diacritic}/gu, "")
		.toLowerCase();
}

/**
 * The option a list's type-ahead moves to (WAI-ARIA listbox): the first one from `from` whose label starts with the
 * typed text, the active one included, so typing on a word stays on its match. One letter typed again and again
 * cycles through the options starting with it, from the one after the active one. Null when none starts with it.
 */
export function typeAheadIndex(labels: string[], typed: string, from: number): number | null {
	const wanted = searchable(typed);
	const letter = wanted[0] ?? "";
	const cycling = [...wanted].every((character) => character === letter);
	const prefix = cycling ? letter : wanted;
	const start = cycling ? from + 1 : from;
	for (let step = 0; step < labels.length; step++) {
		const index = (start + step) % labels.length;
		if (searchable(labels[index] ?? "").startsWith(prefix)) return index;
	}
	return null;
}

/** The options a searchable list offers: those not in `excluded` whose label contains `typed` (case and accents ignored). */
export function optionsToPick<T extends { value: string; label: string }>(
	options: T[],
	excluded: string[],
	typed: string,
): T[] {
	const wanted = searchable(typed.trim());
	return options.filter((option) => !excluded.includes(option.value) && searchable(option.label).includes(wanted));
}
