import type { Ref } from "react";
import type { Project } from "../shared/projects.js";
import { ProjectDot } from "./ColorField.js";
import { messages } from "./messages.js";
import { SearchSelect } from "./SearchSelect.js";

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

// The value of the choice of every project.
const ALL = "";

/**
 * A `SearchSelect` of projects, each with its colour dot: it picks several projects (`excluded` are not offered), or
 * chooses one (`value`), `allLabel` first naming every project (null).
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
	const options = projects.map((project) => ({
		value: String(project.id),
		label: project.name,
		icon: <ProjectDot color={project.color} />,
	}));
	const common = { label, hideLabel, describedBy, ref, noMatch: text.noMatch };
	if ("onChange" in mode) {
		return (
			<SearchSelect
				{...common}
				options={[{ value: ALL, label: mode.allLabel }, ...options]}
				value={mode.value === null ? ALL : String(mode.value)}
				onChange={(value) => mode.onChange(value === ALL ? null : Number(value))}
			/>
		);
	}
	return (
		<SearchSelect
			{...common}
			options={options}
			placeholder={text.placeholder}
			excluded={mode.excluded.map(String)}
			allChosen={text.allChosen}
			onPick={(value) => mode.onPick(Number(value))}
		/>
	);
}
