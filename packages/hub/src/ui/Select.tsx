import { type KeyboardEvent, type ReactNode, useId, useRef, useState } from "react";
import { nextRowIndex } from "./inbox.js";
import { typeAheadIndex, useActiveOptionInView } from "./listbox.js";

export interface SelectOption {
	value: string;
	label: string;
	/** Drawn before the label (a colour dot), hidden from assistive technology. */
	icon?: ReactNode;
	/** The language of the label when it is not the page's (a language's own name), so it is read in that language. */
	lang?: string;
}

// Letters typed within this delay make one word for the type-ahead.
const TYPE_AHEAD_MS = 500;

/**
 * One choice among `options`, on the WAI-ARIA select-only combobox pattern: a button showing the chosen option, with
 * a listbox popup. The focus stays on the button (`aria-activedescendant`): Down, Up, Enter or Space open the list on
 * the chosen option; Down, Up, Home and End move; letters jump to the option they start; Enter, Space or a click pick;
 * Escape closes, kept from a dialog around it. An "any" choice is an option like the others, first, valued `""`.
 */
export function Select({
	label,
	hideLabel = false,
	value,
	options,
	onChange,
	disabled = false,
	className,
}: {
	label: string;
	hideLabel?: boolean;
	value: string;
	options: SelectOption[];
	onChange: (value: string) => void;
	disabled?: boolean;
	className?: string;
}) {
	const id = useId();
	const [active, setActive] = useState<number | null>(null);
	const typed = useRef({ text: "", at: 0 });
	const chosen = Math.max(
		options.findIndex((option) => option.value === value),
		0,
	);
	const selected = options[chosen];
	const optionId = (index: number) => `${id}-option-${index}`;
	useActiveOptionInView(active === null ? undefined : optionId(active));

	function pick(index: number): void {
		const option = options[index];
		if (option && option.value !== value) onChange(option.value);
		setActive(null);
	}

	function typeAhead(key: string, from: number): void {
		const now = Date.now();
		const text = now - typed.current.at < TYPE_AHEAD_MS ? typed.current.text + key : key;
		typed.current = { text, at: now };
		const found = typeAheadIndex(
			options.map((option) => option.label),
			text,
			from,
		);
		setActive(found ?? from);
	}

	function onKeyDown(event: KeyboardEvent<HTMLButtonElement>): void {
		const { key } = event;
		const typing = Date.now() - typed.current.at < TYPE_AHEAD_MS;
		if (key.length === 1 && key !== " " && !event.ctrlKey && !event.metaKey && !event.altKey) {
			typeAhead(key, active ?? chosen);
		} else if (key === " " && typing && active !== null) {
			typeAhead(key, active);
		} else if (active === null) {
			if (key === "Home" || key === "End") setActive(nextRowIndex(chosen, key, options.length));
			else if (["ArrowDown", "ArrowUp", "Enter", " "].includes(key)) setActive(chosen);
			else return;
		} else if (key === "Enter" || key === " ") {
			pick(active);
		} else if (key === "Escape") {
			setActive(null);
		} else {
			const next = nextRowIndex(active, key, options.length);
			if (next === null) return;
			setActive(next);
		}
		// Keeps the button from clicking, the page from scrolling and a dialog around from closing.
		event.preventDefault();
	}

	return (
		<div className={className ? `select ${className}` : "select"}>
			<label htmlFor={`${id}-button`} className={hideLabel ? "sr" : undefined}>
				{label}
			</label>
			<button
				id={`${id}-button`}
				type="button"
				role="combobox"
				className="select-button"
				aria-haspopup="listbox"
				aria-expanded={active !== null}
				aria-controls={`${id}-list`}
				aria-activedescendant={active === null ? undefined : optionId(active)}
				disabled={disabled}
				onClick={(event) => {
					// Safari does not focus a clicked button: without the focus, leaving would never close the list.
					event.currentTarget.focus();
					setActive(active === null ? chosen : null);
				}}
				onBlur={() => setActive(null)}
				onKeyDown={onKeyDown}
			>
				{selected?.icon}
				<span className="select-value" lang={selected?.lang}>
					{selected?.label}
				</span>
				<svg className="chevron" viewBox="0 0 12 12" aria-hidden="true">
					<path d="M2.5 4.5 6 8l3.5-3.5" />
				</svg>
			</button>
			{active === null ? null : (
				<div id={`${id}-list`} role="listbox" aria-label={label} className="listbox">
					{options.map((option, index) => (
						// The button keeps the focus (aria-activedescendant): a press on an option must not move it.
						// biome-ignore lint/a11y/useKeyWithClickEvents: the keyboard picks from the button, per the combobox pattern.
						<div
							key={option.value}
							tabIndex={-1}
							id={optionId(index)}
							role="option"
							lang={option.lang}
							aria-selected={index === active}
							className={index === chosen ? "is-chosen" : undefined}
							onMouseDown={(event) => event.preventDefault()}
							onClick={() => pick(index)}
						>
							{option.icon}
							{option.label}
						</div>
					))}
				</div>
			)}
		</div>
	);
}
