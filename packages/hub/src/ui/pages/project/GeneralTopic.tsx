import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useNavigate } from "react-router";
import type { Project } from "../../../shared/projects.js";
import { api } from "../../api.js";
import { ColorField } from "../../ColorField.js";
import { CancelButton, Dialog } from "../../Dialog.js";
import { Done } from "../../Done.js";
import { FormAlert } from "../../FormAlert.js";
import { messages } from "../../messages.js";
import { useProjectSaved } from "../../project-queries.js";
import { matchesProjectName, type ProjectPermissions } from "../../projects.js";
import { queryKeys } from "../../query-client.js";
import { Section } from "../../Section.js";

const text = messages.projects;

/** A project's name and colour, archive and deletion; read-only words for someone who may change none of them. */
export function GeneralTopic({ project, can }: { project: Project; can: ProjectPermissions }) {
	return (
		<>
			{can.editSettings ? (
				<>
					<DetailsSection project={project} />
					<ArchiveSection project={project} />
				</>
			) : (
				<p className="muted">{can.readSettings ? text.generalReadOnly : text.noSettings}</p>
			)}
			{can.delete ? <DeleteSection project={project} /> : null}
		</>
	);
}

function DetailsSection({ project }: { project: Project }) {
	const saved = useProjectSaved();
	const save = useMutation({
		mutationFn: (body: { name: string; color: string }) => api.patch<Project>(`/projects/${project.id}`, body),
		onSuccess: saved,
	});

	function submit(event: FormEvent<HTMLFormElement>): void {
		event.preventDefault();
		const fields = new FormData(event.currentTarget);
		save.mutate({ name: String(fields.get("name")), color: String(fields.get("color")) });
	}

	return (
		<Section title={text.detailsHeading}>
			<form className="stack" onSubmit={submit}>
				<FormAlert error={save.error} />
				<label>
					{messages.fields.name}
					<input name="name" required maxLength={100} autoComplete="off" defaultValue={project.name} />
				</label>
				<ColorField defaultValue={project.color} />
				<div className="actions">
					<button className="btn primary" type="submit" disabled={save.isPending}>
						{save.isPending ? text.saving : text.save}
					</button>
					<Done message={save.isSuccess ? text.saved : null} />
				</div>
			</form>
		</Section>
	);
}

function ArchiveSection({ project }: { project: Project }) {
	const saved = useProjectSaved();
	const toggle = useMutation({
		mutationFn: (archived: boolean) => api.patch<Project>(`/projects/${project.id}`, { archived }),
		onSuccess: saved,
	});
	const archived = project.archivedAt !== null;
	let done: string | null = null;
	if (toggle.isSuccess) done = toggle.data.archivedAt ? text.archivedDone : text.unarchivedDone;

	return (
		<Section title={text.archiveHeading}>
			<p className="muted">{text.archiveIntro}</p>
			<FormAlert error={toggle.error} />
			<div className="actions">
				<button type="button" className="btn" disabled={toggle.isPending} onClick={() => toggle.mutate(!archived)}>
					{archived ? text.unarchive : text.archive}
				</button>
				<Done message={done} />
			</div>
		</Section>
	);
}

function DeleteSection({ project }: { project: Project }) {
	const client = useQueryClient();
	const navigate = useNavigate();
	const [confirming, setConfirming] = useState(false);
	const [typed, setTyped] = useState("");
	const remove = useMutation({
		mutationFn: () => api.delete(`/projects/${project.id}`),
		onSuccess: async () => {
			await navigate("/projects");
			client.removeQueries({ queryKey: queryKeys.project(project.id) });
			void client.invalidateQueries({ queryKey: queryKeys.projects, exact: true });
		},
	});
	const close = () => {
		setConfirming(false);
		setTyped("");
	};

	function submit(event: FormEvent<HTMLFormElement>): void {
		event.preventDefault();
		if (matchesProjectName(typed, project.name)) remove.mutate();
	}

	return (
		<Section title={text.deleteHeading}>
			<p className="muted">{text.deleteIntro}</p>
			<button type="button" className="btn danger" onClick={() => setConfirming(true)}>
				{text.delete}
			</button>
			{confirming ? (
				<Dialog title={text.deleteTitle(project.name)} onClose={close}>
					<form className="stack" onSubmit={submit}>
						<p className="warning">{text.deleteBody}</p>
						<FormAlert error={remove.error} />
						<label>
							{text.deleteConfirm(project.name)}
							<input
								name="confirm"
								autoComplete="off"
								spellCheck={false}
								value={typed}
								onChange={(event) => setTyped(event.target.value)}
							/>
						</label>
						<div className="actions">
							<button
								className="btn danger"
								type="submit"
								disabled={!matchesProjectName(typed, project.name) || remove.isPending}
							>
								{remove.isPending ? text.deleting : text.deleteSubmit}
							</button>
							<CancelButton onClick={close} />
						</div>
					</form>
				</Dialog>
			) : null}
		</Section>
	);
}
