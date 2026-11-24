import { type KeyboardEvent, type Ref, useId, useState } from "react";
import type { Project } from "../shared/projects.js";
import { ProjectDot } from "./ColorField.js";
import { messages } from "./messages.js";
import { projectsToPick } from "./projects.js";

const text = messages.picker;

/**
 * A searchable list of projects on the WAI-ARIA combobox pattern (an input with a listbox popup): typing filters by
 * name, Down and Up move through the options, Enter picks the active one, Escape closes the list, then clears the text.
 * Projects in `excluded` are not offered. After a pick the text is cleared and the focus stays in the field; `ref` is
 * the field's, for callers that move the focus back to it. With every project chosen the field turns read-only, not
 * disabled: a disabled field would drop the focus to the page, after the last pick or when a pill's × moves it here.
 */
export function ProjectPicker({
	label,
	projects,
	excluded,
	onPick,
	describedBy,
	ref,
}: {
	label: string;
	projects: Project[];
	excluded: number[];
	onPick: (projectId: number) => void;
	describedBy?: string;
	ref?: Ref<HTMLInputElement>;
}) {
	const id = useId();
	const [typed, setTyped] = useState("");
	const [expanded, setExpanded] = useState(false);
	const [active, setActive] = useState(0);
	const options = projectsToPick(projects, excluded, typed);
	const shown = expanded && options.length > 0;
	const current = shown ? options[Math.min(active, options.length - 1)] : undefined;
	const optionId = (projectId: number) => `${id}-option-${projectId}`;
	const left = projects.length - excluded.length;

	function open(index: number): void {
		setExpanded(true);
		setActive(index);
	}

	function pick(projectId: number): void {
		onPick(projectId);
		setTyped("");
		setExpanded(false);
		setActive(0);
	}

	function onKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
		const last = options.length - 1;
		const index = Math.min(active, last);
		if (event.key === "ArrowDown") {
			event.preventDefault();
			open(shown ? (index + 1) % options.length : 0);
		} else if (event.key === "ArrowUp") {
			event.preventDefault();
			open(shown ? (index - 1 + options.length) % options.length : last);
		} else if (event.key === "Enter" && current) {
			// Picks instead of sending the form the picker sits in.
			event.preventDefault();
			pick(current.id);
		} else if (event.key === "Escape" && (expanded || typed)) {
			// Kept from the dialog around the form, which would close on the same key.
			event.preventDefault();
			if (expanded) setExpanded(false);
			else setTyped("");
		}
	}

	return (
		<div className="picker">
			<label htmlFor={`${id}-input`}>{label}</label>
			<input
				ref={ref}
				id={`${id}-input`}
				type="text"
				role="combobox"
				aria-expanded={shown}
				aria-controls={`${id}-list`}
				aria-autocomplete="list"
				aria-activedescendant={current ? optionId(current.id) : undefined}
				aria-describedby={describedBy ? `${id}-status ${describedBy}` : `${id}-status`}
				autoComplete="off"
				spellCheck={false}
				placeholder={left > 0 ? text.placeholder : text.allChosen}
				readOnly={left === 0}
				value={typed}
				onChange={(event) => {
					setTyped(event.target.value);
					open(0);
				}}
				onClick={() => setExpanded(!expanded)}
				onBlur={() => setExpanded(false)}
				onKeyDown={onKeyDown}
			/>
			<div id={`${id}-list`} role="listbox" aria-label={label} hidden={!shown}>
				{shown
					? options.map((project) => (
							// The input keeps the focus (aria-activedescendant): a press on an option must not move it.
							// biome-ignore lint/a11y/useKeyWithClickEvents: the keyboard picks from the input, per the combobox pattern.
							<div
								key={project.id}
								tabIndex={-1}
								id={optionId(project.id)}
								role="option"
								aria-selected={project.id === current?.id}
								onMouseDown={(event) => event.preventDefault()}
								onClick={() => pick(project.id)}
							>
								<ProjectDot color={project.color} />
								{project.name}
							</div>
						))
					: null}
			</div>
			<p id={`${id}-status`} className="hint" role="status">
				{expanded && options.length === 0 && typed.trim() ? text.noMatch(typed.trim()) : ""}
			</p>
		</div>
	);
}
