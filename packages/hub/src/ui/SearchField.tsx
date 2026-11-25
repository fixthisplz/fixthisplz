import { useEffect, useEffectEvent, useState } from "react";
import { MAX_SEARCH_LENGTH } from "../shared/limits.js";

/** How long the typing must pause before a search runs. */
export const SEARCH_DELAY_MS = 300;

/**
 * A search box (a `<search>` landmark) whose text reaches `onChange` once the typing pauses for `SEARCH_DELAY_MS`, or at
 * once on Enter. It shows `value` again whenever that changes from outside (filters cleared, back in the history).
 * Spaces around the text alone never start a search.
 */
export function SearchField({
	label,
	placeholder,
	value,
	onChange,
}: {
	label: string;
	placeholder: string;
	value: string;
	onChange: (value: string) => void;
}) {
	const [typed, setTyped] = useState(value);
	const [shown, setShown] = useState(value);
	if (value !== shown) {
		setShown(value);
		setTyped(value);
	}
	const changed = typed.trim() !== value.trim();
	// Not a dependency: a parent rendering again (the list refreshing) must not restart the pause.
	const search = useEffectEvent((text: string) => onChange(text));

	useEffect(() => {
		if (!changed) return;
		const timer = setTimeout(() => search(typed), SEARCH_DELAY_MS);
		return () => clearTimeout(timer);
	}, [changed, typed]);

	return (
		<search>
			<form
				className="search"
				onSubmit={(event) => {
					event.preventDefault();
					if (changed) onChange(typed);
				}}
			>
				<svg
					width="15"
					height="15"
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					strokeWidth="2"
					aria-hidden="true"
				>
					<circle cx="11" cy="11" r="7" />
					<path d="m20 20-3.5-3.5" />
				</svg>
				<input
					type="search"
					className="search-input"
					aria-label={label}
					placeholder={placeholder}
					maxLength={MAX_SEARCH_LENGTH}
					value={typed}
					onChange={(event) => setTyped(event.currentTarget.value)}
				/>
			</form>
		</search>
	);
}
