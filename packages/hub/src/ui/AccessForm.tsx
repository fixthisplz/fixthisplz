import { useId, useRef, useState } from "react";
import type { Project } from "../shared/projects.js";
import { ProjectDot } from "./ColorField.js";
import { messages } from "./messages.js";
import { Pill } from "./Pill.js";
import { ProjectPicker } from "./ProjectPicker.js";
import { rightsSummary } from "./projects.js";
import { RightsMatrix } from "./RightsMatrix.js";
import { type AccessDraft, withProjectChosen, withRights } from "./team.js";

const text = messages.team;

/**
 * The role and access fields of the invitation and edit forms (spec §6.3, §6.4): Admin or Member; for a member, the
 * explicit choice of all projects (one rights matrix) or chosen projects (one matrix per project). Controlled by `draft`;
 * `problem` is what `assignmentOf()` found missing when the form was sent.
 */
export function AccessForm({
	draft,
	onChange,
	projects,
	problem,
}: {
	draft: AccessDraft;
	onChange: (draft: AccessDraft) => void;
	projects: Project[];
	problem: "scope" | "projects" | null;
}) {
	const id = useId();
	const roleHints = { admin: text.roleAdminHint, member: text.roleMemberHint };

	return (
		<div className="access">
			<fieldset className="choices">
				<legend>{text.role}</legend>
				{(["member", "admin"] as const).map((role) => (
					<label key={role}>
						<input
							type="radio"
							name={`${id}-role`}
							value={role}
							checked={draft.role === role}
							onChange={() => onChange({ ...draft, role })}
						/>
						<span>
							{text.roles[role]}
							<span className="hint">{roleHints[role]}</span>
						</span>
					</label>
				))}
			</fieldset>
			{draft.role === "member" ? (
				<>
					<fieldset className="choices" aria-describedby={problem === "scope" ? `${id}-scope-error` : undefined}>
						<legend>{text.scope}</legend>
						{(
							[
								["all", text.scopeAll, text.scopeAllHint],
								["projects", text.scopeChosen, text.scopeChosenHint],
							] as const
						).map(([scope, label, hint]) => (
							<label key={scope}>
								<input
									type="radio"
									name={`${id}-scope`}
									value={scope}
									checked={draft.scope === scope}
									onChange={() => onChange({ ...draft, scope })}
								/>
								<span>
									{label}
									<span className="hint">{hint}</span>
								</span>
							</label>
						))}
						<div role="alert" className="field-error">
							{problem === "scope" ? <p id={`${id}-scope-error`}>{text.scopeMissing}</p> : null}
						</div>
					</fieldset>
					{draft.scope === "all" ? (
						<RightsMatrix
							legend={text.rightsOnAll}
							name={`${id}-all`}
							rights={draft.rights}
							onChange={(rights) => onChange(withRights(draft, null, rights))}
						/>
					) : null}
					{draft.scope === "projects" ? (
						<ChosenProjects id={id} draft={draft} onChange={onChange} projects={projects} problem={problem} />
					) : null}
				</>
			) : null}
		</div>
	);
}

/**
 * The chosen projects: a searchable picker, the chosen ones as removable pills, and one collapsible rights matrix per
 * project. The project just picked opens and the others close, so the form stays short with many projects.
 */
function ChosenProjects({
	id,
	draft,
	onChange,
	projects,
	problem,
}: {
	id: string;
	draft: AccessDraft;
	onChange: (draft: AccessDraft) => void;
	projects: Project[];
	problem: "scope" | "projects" | null;
}) {
	const picker = useRef<HTMLInputElement>(null);
	const [opened, setOpened] = useState<number[]>(() => draft.projects.slice(-1).map((entry) => entry.projectId));
	if (projects.length === 0) return <p className="warning">{text.noProjects}</p>;

	const byId = new Map(projects.map((project) => [project.id, project]));
	const chosenIds = draft.projects.map((entry) => entry.projectId);
	const nameOf = (projectId: number) => byId.get(projectId)?.name ?? text.unknownProject(projectId);
	const errorId = `${id}-projects-error`;

	function remove(projectId: number): void {
		onChange(withProjectChosen(draft, projectId, false));
		// The pill took its button with it.
		picker.current?.focus();
	}

	return (
		<div className="chosen-projects">
			<ProjectPicker
				ref={picker}
				label={text.chooseProjects}
				projects={projects}
				excluded={chosenIds}
				describedBy={problem === "projects" ? errorId : undefined}
				onPick={(projectId) => {
					onChange(withProjectChosen(draft, projectId, true));
					setOpened([projectId]);
				}}
			/>
			<div role="alert" className="field-error">
				{problem === "projects" ? <p id={errorId}>{text.projectsMissing}</p> : null}
			</div>
			{draft.projects.length > 0 ? (
				<>
					<ul className="pills" aria-label={text.chosenProjects}>
						{draft.projects.map(({ projectId }) => (
							<Pill key={projectId} removeLabel={text.unchoose(nameOf(projectId))} onRemove={() => remove(projectId)}>
								<ProjectName project={byId.get(projectId)} name={nameOf(projectId)} />
							</Pill>
						))}
					</ul>
					<div className="project-rights">
						{draft.projects.map(({ projectId, rights }) => (
							<details
								key={projectId}
								open={opened.includes(projectId)}
								onToggle={(event) => {
									const isOpen = event.currentTarget.open;
									setOpened((current) => {
										const others = current.filter((entry) => entry !== projectId);
										return isOpen ? [...others, projectId] : others;
									});
								}}
							>
								<summary>
									<span className="project-rights-name">
										<ProjectName project={byId.get(projectId)} name={nameOf(projectId)} />
									</span>
									<span className="hint">{rightsSummary(rights, "member")}</span>
								</summary>
								<RightsMatrix
									legend={text.rightsOn(nameOf(projectId))}
									name={`${id}-project-${projectId}`}
									rights={rights}
									onChange={(changed) => onChange(withRights(draft, projectId, changed))}
								/>
							</details>
						))}
					</div>
				</>
			) : null}
		</div>
	);
}

/** A chosen project's dot and name; without a dot when the project is not in the list (no longer visible). */
function ProjectName({ project, name }: { project: Project | undefined; name: string }) {
	return (
		<>
			{project ? <ProjectDot color={project.color} /> : null}
			{name}
		</>
	);
}
