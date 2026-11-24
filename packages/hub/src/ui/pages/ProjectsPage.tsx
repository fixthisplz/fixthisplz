import { useMutation } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Link, useNavigate } from "react-router";
import { DEFAULT_PROJECT_COLOR } from "../../shared/project-colors.js";
import type { Project } from "../../shared/projects.js";
import { api } from "../api.js";
import { ColorField, ProjectDot } from "../ColorField.js";
import { CancelButton, Dialog } from "../Dialog.js";
import { FormAlert } from "../FormAlert.js";
import { formatDateTime } from "../format.js";
import { errorMessage, messages } from "../messages.js";
import { useProjectSaved, useProjects } from "../project-queries.js";
import { rightsSummary } from "../projects.js";
import { Screen } from "../Screen.js";
import { useMe } from "../session.js";

const text = messages.projects;

/** Spec §9: the projects the user can see, with their rights, and creation for an admin. */
export function ProjectsPage() {
	const me = useMe();
	const projects = useProjects();
	const [creating, setCreating] = useState(false);
	const isAdmin = me.user.role === "admin";

	return (
		<Screen
			title={text.title}
			actions={
				isAdmin ? (
					<button type="button" className="btn primary" onClick={() => setCreating(true)}>
						{text.create}
					</button>
				) : null
			}
		>
			<p className="pane-intro">{text.intro}</p>
			{projects.isPending ? <p className="muted">{messages.loading}</p> : null}
			{projects.isError ? <p className="alert">{errorMessage(projects.error)}</p> : null}
			{projects.data?.length === 0 ? <p className="muted">{isAdmin ? text.emptyAdmin : text.emptyMember}</p> : null}
			{projects.data?.length ? (
				<div className="table-wrap">
					<table>
						<thead>
							<tr>
								<th scope="col">{text.project}</th>
								<th scope="col">{text.yourRights}</th>
								<th scope="col">{text.created}</th>
							</tr>
						</thead>
						<tbody>
							{projects.data.map((project) => (
								<tr key={project.id}>
									<td>
										<Link className="project-link" to={`/projects/${project.id}`}>
											<ProjectDot color={project.color} />
											{project.name}
										</Link>
										{project.archivedAt ? <span className="tag">{text.archived}</span> : null}
									</td>
									<td>{rightsSummary(project.rights, me.user.role)}</td>
									<td>{formatDateTime(project.createdAt)}</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			) : null}
			{creating ? <CreateProjectDialog onClose={() => setCreating(false)} /> : null}
		</Screen>
	);
}

function CreateProjectDialog({ onClose }: { onClose: () => void }) {
	const navigate = useNavigate();
	const saved = useProjectSaved();
	const create = useMutation({
		mutationFn: (body: { name: string; color: string }) => api.post<Project>("/projects", body),
		onSuccess: (project) => {
			saved(project);
			void navigate(`/projects/${project.id}`);
		},
	});

	function submit(event: FormEvent<HTMLFormElement>): void {
		event.preventDefault();
		const fields = new FormData(event.currentTarget);
		create.mutate({ name: String(fields.get("name")), color: String(fields.get("color")) });
	}

	return (
		<Dialog title={text.createTitle} onClose={onClose}>
			<form className="stack" onSubmit={submit}>
				<FormAlert error={create.error} />
				<label>
					{messages.fields.name}
					<input name="name" required maxLength={100} autoComplete="off" />
				</label>
				<ColorField defaultValue={DEFAULT_PROJECT_COLOR} />
				<div className="actions">
					<button className="btn primary" type="submit" disabled={create.isPending}>
						{create.isPending ? text.creating : text.createSubmit}
					</button>
					<CancelButton onClick={onClose} />
				</div>
			</form>
		</Dialog>
	);
}
