import { type KeyboardEvent, useId, useLayoutEffect, useRef, useState } from "react";
import { searchable, useActiveOptionInView } from "./listbox.js";
import { insertMention, type MentionPerson, type MentionQuery, mentionAt } from "./mentions.js";
import { messages } from "./messages.js";
import { useMentionable } from "./report-queries.js";

/**
 * A note's text field where typing `@` (at the start or after a space) opens a list of the people who read
 * `projectId`'s reports (`useMentionable()`), filtered by what follows it (case and accents ignored), on the WAI-ARIA
 * combobox pattern: Down and Up move, Enter or a click inserts `@Name `, Escape closes the list and is kept from the
 * pane around. Each pick is reported to `onMention`; `mentionsIn()` later keeps those still named in the text.
 */
export function MentionInput({
	projectId,
	label,
	value,
	onChange,
	onMention,
	placeholder,
	maxLength,
	describedBy,
	autoFocus = false,
}: {
	projectId: number;
	label: string;
	value: string;
	onChange: (value: string) => void;
	onMention: (person: MentionPerson) => void;
	placeholder?: string;
	maxLength?: number;
	describedBy?: string;
	autoFocus?: boolean;
}) {
	const id = useId();
	const people = useMentionable(projectId).data ?? [];
	const field = useRef<HTMLTextAreaElement>(null);
	const caretAfterPick = useRef<number | null>(null);
	const [mention, setMention] = useState<MentionQuery | null>(null);
	const [active, setActive] = useState(0);
	// Not trimmed: a space typed after a whole name ends the mention, a space inside one (`@Ada Lo`) does not.
	const wanted = mention ? searchable(mention.query) : "";
	const offered = mention ? people.filter(({ name }) => searchable(name).includes(wanted)) : [];
	const current = offered.length > 0 ? offered[Math.min(active, offered.length - 1)] : undefined;
	const optionId = (index: number) => `${id}-option-${index}`;
	const currentIndex = current ? offered.indexOf(current) : -1;
	useActiveOptionInView(current ? optionId(currentIndex) : undefined);

	// The caret goes after the inserted name once the new text is in the field.
	useLayoutEffect(() => {
		if (caretAfterPick.current === null) return;
		field.current?.setSelectionRange(caretAfterPick.current, caretAfterPick.current);
		caretAfterPick.current = null;
	});

	function pick(person: MentionPerson): void {
		if (!mention) return;
		const inserted = insertMention(value, mention, field.current?.selectionStart ?? value.length, person.name);
		caretAfterPick.current = inserted.caret;
		onChange(inserted.text);
		onMention(person);
		setMention(null);
	}

	function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): void {
		if (!current) return;
		if (event.key === "ArrowDown" || event.key === "ArrowUp") {
			const step = event.key === "ArrowDown" ? 1 : -1;
			setActive((currentIndex + step + offered.length) % offered.length);
		} else if (event.key === "Enter") {
			pick(current);
		} else if (event.key === "Escape") {
			setMention(null);
		} else return;
		event.preventDefault();
	}

	return (
		<div className="mention-field">
			<label className="sr" htmlFor={`${id}-input`}>
				{label}
			</label>
			<textarea
				ref={field}
				id={`${id}-input`}
				role="combobox"
				aria-expanded={current !== undefined}
				aria-controls={`${id}-list`}
				aria-autocomplete="list"
				aria-activedescendant={current ? optionId(currentIndex) : undefined}
				aria-describedby={describedBy}
				// biome-ignore lint/a11y/noAutofocus: the field replaces the Edit button the user just pressed.
				autoFocus={autoFocus}
				value={value}
				maxLength={maxLength}
				placeholder={placeholder}
				onChange={(event) => {
					const { value: text, selectionStart } = event.currentTarget;
					onChange(text);
					setMention(mentionAt(text, selectionStart));
					setActive(0);
				}}
				onBlur={() => setMention(null)}
				onKeyDown={onKeyDown}
			/>
			<div
				id={`${id}-list`}
				role="listbox"
				aria-label={messages.report.mentionList}
				className="listbox"
				hidden={current === undefined}
			>
				{current
					? offered.map((person, index) => (
							// The field keeps the focus (aria-activedescendant): a press on an option must not move it.
							// biome-ignore lint/a11y/useKeyWithClickEvents: the keyboard picks from the field, per the combobox pattern.
							<div
								key={person.id}
								tabIndex={-1}
								id={optionId(index)}
								role="option"
								aria-selected={person === current}
								onMouseDown={(event) => event.preventDefault()}
								onClick={() => pick(person)}
							>
								{person.name}
							</div>
						))
					: null}
			</div>
		</div>
	);
}
