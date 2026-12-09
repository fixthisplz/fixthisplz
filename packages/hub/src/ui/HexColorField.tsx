import { HEX_COLOR_PATTERN } from "@fixthisplz/schema";
import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { messages } from "./messages.js";

const text = messages.hexColor;

/**
 * A free colour as `#rrggbb`: the browser's colour picker beside the code, typed. `onChange` gets a valid colour,
 * uppercased, once it is chosen: when the picker closes, or when the typed code is left or confirmed with Enter. A
 * code that does not match `HEX_COLOR_PATTERN` shows an error and changes nothing. The code input takes `id` and
 * `describedBy` (a `SettingRow`'s label and description); the picker is named after `label`.
 */
export function HexColorField({
	id,
	label,
	value,
	onChange,
	disabled = false,
	describedBy,
}: {
	id: string;
	label: string;
	value: string;
	onChange: (color: string) => void;
	disabled?: boolean;
	describedBy?: string;
}) {
	const errorId = useId();
	const picker = useRef<HTMLInputElement>(null);
	const [draft, setDraft] = useState<string | null>(null);
	const [invalid, setInvalid] = useState(false);
	const shown = draft ?? value;
	const valid = HEX_COLOR_PATTERN.test(shown);
	const pick = useRef(onChange);
	pick.current = onChange;

	// A new value from outside (saved, restored) replaces what was typed.
	const [seen, setSeen] = useState(value);
	if (seen !== value) {
		setSeen(value);
		setDraft(null);
		setInvalid(false);
	}

	// The picker's `change` comes once it closes; React's onChange follows every move (its `input` events).
	useEffect(() => {
		const input = picker.current;
		const chosen = () => {
			if (input) pick.current(input.value.toUpperCase());
		};
		input?.addEventListener("change", chosen);
		return () => input?.removeEventListener("change", chosen);
	}, []);

	function commit(): void {
		if (draft === null) return;
		const color = draft.trim();
		if (!HEX_COLOR_PATTERN.test(color)) {
			setInvalid(true);
			return;
		}
		setDraft(null);
		if (color.toUpperCase() !== value.toUpperCase()) onChange(color.toUpperCase());
	}

	function confirm(event: KeyboardEvent<HTMLInputElement>): void {
		if (event.key !== "Enter") return;
		event.preventDefault();
		commit();
	}

	return (
		<span className="hex-color">
			<input
				ref={picker}
				type="color"
				aria-label={text.pick(label)}
				value={(valid ? shown : value).toLowerCase()}
				disabled={disabled}
				onChange={(event) => {
					if (event.nativeEvent.type === "change") return;
					setDraft(event.target.value.toUpperCase());
					setInvalid(false);
				}}
			/>
			<input
				id={id}
				type="text"
				className="mono"
				value={shown}
				maxLength={7}
				autoComplete="off"
				spellCheck={false}
				disabled={disabled}
				aria-invalid={invalid}
				aria-describedby={[describedBy, invalid ? errorId : null].filter(Boolean).join(" ") || undefined}
				onChange={(event) => {
					setDraft(event.target.value);
					setInvalid(false);
				}}
				onBlur={commit}
				onKeyDown={confirm}
			/>
			<span role="alert" className="field-error">
				{invalid ? <span id={errorId}>{text.invalid}</span> : null}
			</span>
		</span>
	);
}
