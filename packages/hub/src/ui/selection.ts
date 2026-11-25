import type { Assignee } from "../shared/reports.js";

/**
 * The rows chosen after a click on `id`'s box, set to `checked`: that row alone, or with Shift every row from the one
 * clicked before (`anchor`) to it, when that one is still shown. `rowIds` are the rows in their order on screen.
 */
export function selectRows(
	selected: ReadonlySet<number>,
	rowIds: number[],
	id: number,
	checked: boolean,
	anchor: number | null,
): Set<number> {
	const from = anchor === null ? -1 : rowIds.indexOf(anchor);
	const to = rowIds.indexOf(id);
	const range = from === -1 ? [id] : rowIds.slice(Math.min(from, to), Math.max(from, to) + 1);
	const next = new Set(selected);
	for (const row of range) {
		if (checked) next.add(row);
		else next.delete(row);
	}
	return next;
}

/** Who can be assigned on every project of `lists` (one list per project), in the first list's order. */
export function assigneesInAll(lists: Assignee[][]): Assignee[] {
	const [first = [], ...others] = lists;
	return first.filter((person) => others.every((list) => list.some(({ id }) => id === person.id)));
}

/** Who can be assigned on any project of `lists`, each once, by name. */
export function assigneesInAny(lists: Assignee[][]): Assignee[] {
	const byId = new Map(lists.flat().map((person) => [person.id, person]));
	return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
}
