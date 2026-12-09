import { useMutation } from "@tanstack/react-query";
import { useId, useState } from "react";
import { version as widgetVersion } from "../../../../../widget/package.json";
import type { Project } from "../../../shared/projects.js";
import { api } from "../../api.js";
import { CopyButton } from "../../CopyButton.js";
import { CancelButton, Dialog } from "../../Dialog.js";
import { Done } from "../../Done.js";
import { FormAlert } from "../../FormAlert.js";
import { formatDateTime } from "../../format.js";
import { messages } from "../../messages.js";
import { useProjectSaved } from "../../project-queries.js";
import { widgetSnippets } from "../../projects.js";
import { Section } from "../../Section.js";
import { MaskingSection } from "./MaskingSection.js";
import { WidgetDisplaySection } from "./WidgetDisplaySection.js";

const text = messages.projects;

type ProjectKey = NonNullable<Project["key"]>;

/** A project's public key, its replacement, its masking setting, the widget's appearance and display, and the snippets that add the widget to the site. */
export function WidgetTopic({
	project,
	projectKey,
	canEdit,
}: {
	project: Project;
	projectKey: ProjectKey;
	canEdit: boolean;
}) {
	const saved = useProjectSaved();
	const [confirming, setConfirming] = useState(false);
	const replace = useMutation({
		mutationFn: (grace: boolean) => api.post<Project>(`/projects/${project.id}/key`, { grace }),
		onSuccess: (answer) => {
			saved(answer);
			setConfirming(false);
		},
	});
	const { publicKey, endpoint, settingsUrl, widgetUrl, previousKeyExpiresAt } = projectKey;
	const snippets = widgetSnippets(endpoint, settingsUrl, widgetUrl, widgetVersion);
	let done: string | null = null;
	if (replace.data) {
		const graceEnd = replace.data.key?.previousKeyExpiresAt;
		done = graceEnd ? text.keyReplaced(formatDateTime(graceEnd)) : text.keyReplacedAtOnce;
	}

	return (
		<>
			<Section title={text.publicKey}>
				<div className="key">
					<span className="mono">
						<span className="sr">{text.publicKey}: </span>
						{publicKey}
					</span>
					<CopyButton text={publicKey} label={text.copyKey} />
					{canEdit ? (
						<button type="button" className="btn" onClick={() => setConfirming(true)}>
							{text.replaceKey}
						</button>
					) : null}
				</div>
				<p className="hint">{text.keyHint}</p>
				<Done message={done} />
				{previousKeyExpiresAt && !replace.data ? (
					<p className="warning">{text.previousKeyUntil(formatDateTime(previousKeyExpiresAt))}</p>
				) : null}
			</Section>
			{project.masking ? <MaskingSection projectId={project.id} masking={project.masking} canEdit={canEdit} /> : null}
			{project.widgetDisplay ? (
				<WidgetDisplaySection projectId={project.id} widgetDisplay={project.widgetDisplay} canEdit={canEdit} />
			) : null}
			<Section title={text.widgetHeading}>
				<Snippet title={text.npmHeading} code={snippets.npm} copyLabel={text.copyNpm} />
				<Snippet title={text.scriptHeading} code={snippets.script} copyLabel={text.copyScript} />
				<Snippet title={text.hubScriptHeading} code={snippets.hub} copyLabel={text.copyHubScript} />
				<p className="hint">{text.snippetHint}</p>
			</Section>
			{confirming ? (
				<ReplaceKeyDialog
					previousKeyExpiresAt={previousKeyExpiresAt}
					pending={replace.isPending}
					error={replace.error}
					onReplace={(grace) => replace.mutate(grace)}
					onClose={() => setConfirming(false)}
				/>
			) : null}
		</>
	);
}

/** The confirmation of a key replacement, with the choice to keep the current key for 24 hours (default) or not. */
function ReplaceKeyDialog({
	previousKeyExpiresAt,
	pending,
	error,
	onReplace,
	onClose,
}: {
	previousKeyExpiresAt: string | null;
	pending: boolean;
	error: Error | null;
	onReplace: (grace: boolean) => void;
	onClose: () => void;
}) {
	const id = useId();
	const [grace, setGrace] = useState(true);
	const choices = [
		[true, text.graceKeep, text.graceKeepHint],
		[false, text.graceStop, text.graceStopHint],
	] as const;

	return (
		<Dialog title={text.replaceTitle} onClose={onClose}>
			<div className="stack">
				<p>{text.replaceBody}</p>
				<fieldset className="choices">
					<legend>{text.graceLegend}</legend>
					{choices.map(([value, label, hint]) => (
						<label key={label}>
							<input type="radio" name={`${id}-grace`} checked={grace === value} onChange={() => setGrace(value)} />
							<span>
								{label}
								<span className="hint">{hint}</span>
							</span>
						</label>
					))}
				</fieldset>
				{previousKeyExpiresAt ? (
					<p className="warning">{text.replaceStopsPrevious(formatDateTime(previousKeyExpiresAt))}</p>
				) : null}
				<FormAlert error={error} />
				<div className="actions">
					<button type="button" className="btn primary" disabled={pending} onClick={() => onReplace(grace)}>
						{pending ? text.replacing : text.replaceSubmit}
					</button>
					<CancelButton onClick={onClose} />
				</div>
			</div>
		</Dialog>
	);
}

function Snippet({ title, code, copyLabel }: { title: string; code: string; copyLabel: string }) {
	return (
		<div className="snippet-block">
			<div className="snippet-head">
				<h4>{title}</h4>
				<CopyButton text={code} label={copyLabel} />
			</div>
			{/* Long lines wrap (styles.css), so nothing needs scrolling and the block needs no focus. */}
			<pre className="snippet">{code}</pre>
		</div>
	);
}
