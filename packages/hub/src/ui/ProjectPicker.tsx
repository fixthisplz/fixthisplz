import { type KeyboardEvent, type Ref, useId, useState } from "react";
import type { ProjectColor } from "../shared/project-colors.js";
import type { Project } from "../shared/projects.js";
import { ProjectDot } from "./ColorField.js";
import { useActiveOptionInView } from "./listbox.js";
import { messages } from "./messages.js";
import { projectsToPick } from "./projects.js";

const text = messages.picker;

/** Several projects, picked one at a time: each pick is reported and the field cleared for the next. */
interface PickSeveral {
	excluded: number[];
	onPick: (projectId: number) => void;
}

/** One project or all of them: the field shows the choice, `allLabel` names the choice of every project (null). */
interface ChooseOne {
	value: number | null;
	allLabel: string;
	onChange: (projectId: number | null) => void;
}

interface Choice {
	id: number | null;
	name: string;
	color?: ProjectColor;
}

/**
 * A searchable list of projects on the WAI-ARIA combobox pattern (an input with a listbox popup): typing filters by
 * name, Down and Up move through the options, Enter picks the active one, Escape closes the list, then drops the text.
 * It picks several projects (`excluded` are not offered; after a pick the text is cleared, the focus stays; with
 * every project chosen the field turns read-only, not disabled: a disabled field would drop the focus to the page),
 * or chooses one (`value`): the field shows the choice with its dot, the list offers `allLabel` first, and leaving the
 * field without a pick puts the choice back. `ref` is the field's, for callers that move the focus back to it.
 */
export function ProjectPicker({
	label,
	hideLabel = false,
	projects,
	describedBy,
	ref,
	...mode
}: {
	label: string;
	hideLabel?: boolean;
	projects: Project[];
	describedBy?: string;
	ref?: Ref<HTMLInputElement>;
} & (PickSeveral | ChooseOne)) {
	const id = useId();
	// Null while the field shows the choice (one project) or is empty (several).
	const [typed, setTyped] = useState<string | null>(null);
	const [expanded, setExpanded] = useState(false);
	const [active, setActive] = useState(0);
	const one = "onChange" in mode ? mode : null;
	const several = "onPick" in mode ? mode : null;
	const search = typed?.trim() ?? "";
	const options: Choice[] = one
		? [...(search ? [] : [{ id: null, name: one.allLabel }]), ...projectsToPick(projects, [], search)]
		: projectsToPick(projects, several?.excluded ?? [], search);
	const shown = expanded && options.length > 0;
	const current = shown ? options[Math.min(active, options.length - 1)] : undefined;
	const optionId = (choice: Choice) => `${id}-option-${choice.id ?? "all"}`;
	useActiveOptionInView(current ? optionId(current) : undefined);
	const chosen = one ? projects.find((project) => project.id === one.value) : undefined;
	const allChosen = several !== null && several.excluded.length >= projects.length;

	function open(index: number): void {
		setExpanded(true);
		setActive(index);
	}

	// Opens on the current choice when the field shows it.
	const startIndex = () =>
		one && typed === null
			? Math.max(
					options.findIndex((choice) => choice.id === one.value),
					0,
				)
			: 0;

	function pick(projectId: number | null): void {
		if (one) {
			if (projectId !== one.value) one.onChange(projectId);
		} else if (projectId !== null) several?.onPick(projectId);
		setTyped(null);
		setExpanded(false);
		setActive(0);
	}

	function onKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
		const last = options.length - 1;
		const index = Math.min(active, last);
		if (event.key === "ArrowDown") {
			event.preventDefault();
			open(shown ? (index + 1) % options.length : startIndex());
		} else if (event.key === "ArrowUp") {
			event.preventDefault();
			open(shown ? (index - 1 + options.length) % options.length : one ? startIndex() : last);
		} else if (event.key === "Enter" && current) {
			// Picks instead of sending the form the picker sits in.
			event.preventDefault();
			pick(current.id);
		} else if (event.key === "Escape" && (expanded || typed !== null)) {
			// Kept from the dialog around the form, which would close on the same key.
			event.preventDefault();
			if (expanded) setExpanded(false);
			else setTyped(null);
		}
	}

	return (
		<div className="picker">
			<label htmlFor={`${id}-input`} className={hideLabel ? "sr" : undefined}>
				{label}
			</label>
			<div className={chosen && typed === null ? "picker-field has-dot" : "picker-field"}>
				{chosen && typed === null ? <ProjectDot color={chosen.color} /> : null}
				<input
					ref={ref}
					id={`${id}-input`}
					type="text"
					role="combobox"
					aria-expanded={shown}
					aria-controls={`${id}-list`}
					aria-autocomplete="list"
					aria-activedescendant={current ? optionId(current) : undefined}
					aria-describedby={describedBy ? `${id}-status ${describedBy}` : `${id}-status`}
					autoComplete="off"
					spellCheck={false}
					placeholder={one ? undefined : allChosen ? text.allChosen : text.placeholder}
					readOnly={allChosen}
					value={typed ?? (one ? (chosen?.name ?? one.allLabel) : "")}
					onChange={(event) => {
						setTyped(event.target.value);
						open(0);
					}}
					// Typing then replaces the choice shown rather than adding to it (on click too: the mouse would
					// drop a selection made on focus).
					onFocus={(event) => {
						if (one && typed === null) event.currentTarget.select();
					}}
					onClick={(event) => {
						if (one && typed === null) event.currentTarget.select();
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
					? options.map((choice) => (
							// The input keeps the focus (aria-activedescendant): a press on an option must not move it.
							// biome-ignore lint/a11y/useKeyWithClickEvents: the keyboard picks from the input, per the combobox pattern.
							<div
								key={choice.id ?? "all"}
								tabIndex={-1}
								id={optionId(choice)}
								role="option"
								aria-selected={choice.id === current?.id}
								className={one && choice.id === one.value ? "is-chosen" : undefined}
								onMouseDown={(event) => event.preventDefault()}
								onClick={() => pick(choice.id)}
							>
								{choice.color ? <ProjectDot color={choice.color} /> : null}
								{choice.name}
							</div>
						))
					: null}
			</div>
			<p id={`${id}-status`} className="hint" role="status">
				{expanded && options.length === 0 && search ? text.noMatch(search) : ""}
			</p>
		</div>
	);
}
