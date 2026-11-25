import { reportProjects } from "./inbox.js";
import { messages } from "./messages.js";
import { ProjectPicker } from "./ProjectPicker.js";
import { useProjects } from "./project-queries.js";

const text = messages.reportList;

/** The project filter of the reports' filter bar: all projects, or one whose reports the user reads, by search. */
export function ProjectFilter({
	value,
	onChange,
}: {
	value: number | null;
	onChange: (project: number | null) => void;
}) {
	return (
		<div className="filter">
			<ProjectPicker
				label={text.project}
				hideLabel
				projects={reportProjects(useProjects().data ?? [])}
				value={value}
				allLabel={text.allProjects}
				onChange={onChange}
			/>
		</div>
	);
}
