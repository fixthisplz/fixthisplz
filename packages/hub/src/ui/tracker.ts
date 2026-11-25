/**
 * The keys in their new order once `key` moves one place up (`-1`) or down (`1`), as a new array; null when it is
 * already at that end, or not in the list.
 */
export function movedKeys(keys: readonly string[], key: string, by: -1 | 1): string[] | null {
	const from = keys.indexOf(key);
	const to = from + by;
	if (from < 0 || to < 0 || to >= keys.length) return null;
	const moved = [...keys];
	[moved[from], moved[to]] = [keys[to] as string, key];
	return moved;
}
