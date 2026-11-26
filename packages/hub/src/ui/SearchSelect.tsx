import { type KeyboardEvent, type Ref, useId, useState } from "react";
import { optionsToPick, useActiveOptionInView } from "./listbox.js";
import { messages } from "./messages.js";
import type { SelectOption } from "./Select.js";

/** Several options, picked one at a time: each pick is reported and the field cleared for the next. */
interface PickSeveral {
	excluded: string[];
	onPick: (value: string) => void;
	/** The field's text once every option is chosen. */
	allChosen: string;
}

/** One option: the field shows it (its icon, then its label), or the placeholder when `value` is none of them. */
interface ChooseOne {
	value: string;
	onChange: (value: string) => void;
}

/**
 * A searchable list on the WAI-ARIA combobox pattern (an input with a listbox popup): typing filters by label, Down
 * and Up move through the options, Enter picks the active one, Escape closes the list, then drops the text. It picks
 * several options (`excluded` are not offered; after a pick the text is cleared, the focus stays; with every option
 * chosen the field turns read-only, not disabled: a disabled field would drop the focus to the page), or chooses one
 * (`value`): the field shows the choice, the list opens on it, and leaving the field without a pick puts it back.
 * `ref` is the field's, for callers that move the focus back to it.
 */
export function SearchSelect({
	label,
	hideLabel = false,
	options,
	placeholder,
	noMatch = messages.picker.nothingMatches,
	describedBy,
	disabled = false,
	className,
	ref,
	...mode
}: {
	label: string;
	hideLabel?: boolean;
	options: SelectOption[];
	placeholder?: string;
	/** The live hint when nothing matches the typed text. */
	noMatch?: (typed: string) => string;
	describedBy?: string;
	disabled?: boolean;
	className?: string;
	ref?: Ref<HTMLInputElement>;
} & (PickSeveral | ChooseOne)) {
	const id = useId();
	// Null while the field shows the choice (one option) or is empty (several).
	const [typed, setTyped] = useState<string | null>(null);
	const [expanded, setExpanded] = useState(false);
	const [active, setActive] = useState(0);
	const one = "onChange" in mode ? mode : null;
	const several = "onPick" in mode ? mode : null;
	const search = typed?.trim() ?? "";
	const offered = optionsToPick(options, several?.excluded ?? [], search);
	const shown = expanded && offered.length > 0;
	const current = shown ? offered[Math.min(active, offered.length - 1)] : undefined;
	const optionId = (index: number) => `${id}-option-${index}`;
	const currentIndex = current ? offered.indexOf(current) : -1;
	useActiveOptionInView(current ? optionId(currentIndex) : undefined);
	const chosen = one ? options.find((option) => option.value === one.value) : undefined;
	const showsChoice = chosen !== undefined && typed === null;
	const allChosen = several !== null && optionsToPick(options, several.excluded, "").length === 0;

	function open(index: number): void {
		setExpanded(true);
		setActive(index);
	}

	// Opens on the current choice when the field shows it.
	const startIndex = () =>
		showsChoice
			? Math.max(
					offered.findIndex((option) => option.value === one?.value),
					0,
				)
			: 0;

	function pick(value: string): void {
		if (one) {
			if (value !== one.value) one.onChange(value);
		} else several?.onPick(value);
		setTyped(null);
		setExpanded(false);
		setActive(0);
	}

	function onKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
		const last = offered.length - 1;
		const index = Math.min(active, last);
		if (event.key === "ArrowDown") {
			event.preventDefault();
			open(shown ? (index + 1) % offered.length : startIndex());
		} else if (event.key === "ArrowUp") {
			event.preventDefault();
			open(shown ? (index - 1 + offered.length) % offered.length : showsChoice ? startIndex() : last);
		} else if (event.key === "Enter" && current) {
			// Picks instead of sending the form the field sits in.
			event.preventDefault();
			pick(current.value);
		} else if (event.key === "Escape" && (expanded || typed !== null)) {
			// Kept from the dialog or popover around, which would close on the same key.
			event.preventDefault();
			if (expanded) setExpanded(false);
			else setTyped(null);
		}
	}

	return (
		<div className={className ? `picker ${className}` : "picker"}>
			<label htmlFor={`${id}-input`} className={hideLabel ? "sr" : undefined}>
				{label}
			</label>
			<div className={showsChoice && chosen.icon ? "picker-field has-dot" : "picker-field"}>
				{showsChoice ? chosen.icon : null}
				<input
					ref={ref}
					id={`${id}-input`}
					type="text"
					role="combobox"
					aria-expanded={shown}
					aria-controls={`${id}-list`}
					aria-autocomplete="list"
					aria-activedescendant={current ? optionId(currentIndex) : undefined}
					aria-describedby={describedBy ? `${id}-status ${describedBy}` : `${id}-status`}
					autoComplete="off"
					spellCheck={false}
					disabled={disabled}
					placeholder={allChosen ? several.allChosen : placeholder}
					readOnly={allChosen}
					value={typed ?? chosen?.label ?? ""}
					onChange={(event) => {
						setTyped(event.target.value);
						open(0);
					}}
					// Typing then replaces the choice shown rather than adding to it (on click too: the mouse would
					// drop a selection made on focus).
					onFocus={(event) => {
						if (showsChoice) event.currentTarget.select();
					}}
					onClick={(event) => {
						if (showsChoice) event.currentTarget.select();
						if (expanded) setExpanded(false);
						else open(startIndex());
					}}
					onBlur={() => {
						setExpanded(false);
						if (one) setTyped(null);
					}}
					onKeyDown={onKeyDown}
				/>
			</div>
			<div id={`${id}-list`} role="listbox" aria-label={label} className="listbox" hidden={!shown}>
				{shown
					? offered.map((option, index) => (
							// The input keeps the focus (aria-activedescendant): a press on an option must not move it.
							// biome-ignore lint/a11y/useKeyWithClickEvents: the keyboard picks from the input, per the combobox pattern.
							<div
								key={option.value}
								tabIndex={-1}
								id={optionId(index)}
								role="option"
								aria-selected={option === current}
								className={option === chosen ? "is-chosen" : undefined}
								onMouseDown={(event) => event.preventDefault()}
								onClick={() => pick(option.value)}
							>
								{option.icon}
								{option.label}
							</div>
						))
					: null}
			</div>
			<p id={`${id}-status`} className="hint" role="status">
				{expanded && offered.length === 0 && search ? noMatch(search) : ""}
			</p>
		</div>
	);
}
