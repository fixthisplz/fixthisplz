import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useId, useRef } from "react";
import { api } from "../../api.js";
import { FormAlert } from "../../FormAlert.js";
import { errorMessage, messages } from "../../messages.js";
import { useOrigins } from "../../project-queries.js";
import { queryKeys } from "../../query-client.js";
import { Tip } from "../../Tip.js";

const text = messages.projects;

/** The addresses of the sites allowed to send the project's reports. */
export function AddressesTopic({ projectId, canEdit }: { projectId: number; canEdit: boolean }) {
	const client = useQueryClient();
	const origins = useOrigins(projectId);
	const input = useRef<HTMLInputElement>(null);
	const errorId = useId();
	const store = (answer: { origins: string[] }) => client.setQueryData(queryKeys.origins(projectId), answer);
	const add = useMutation({
		mutationFn: (origin: string) => api.post<{ origins: string[] }>(`/projects/${projectId}/origins`, { origin }),
		onSuccess: store,
	});
	const remove = useMutation({
		mutationFn: (origin: string) =>
			api.delete<{ origins: string[] }>(`/projects/${projectId}/origins?origin=${encodeURIComponent(origin)}`),
		onSuccess: (answer) => {
			store(answer);
			// The removed address took its button with it: the focus goes to the field to add one.
			input.current?.focus();
		},
	});

	function submit(event: FormEvent<HTMLFormElement>): void {
		event.preventDefault();
		const form = event.currentTarget;
		add.mutate(String(new FormData(form).get("origin")), { onSuccess: () => form.reset() });
	}

	return (
		<>
			<p className="pane-intro">{text.originsIntro}</p>
			<Tip id="allowed-addresses" />
			{origins.isPending ? <p className="muted">{messages.loading}</p> : null}
			{origins.isError ? <p className="alert">{errorMessage(origins.error)}</p> : null}
			{origins.data?.length === 0 ? <p className="warning">{text.originsEmpty}</p> : null}
			{origins.data?.length ? (
				<ul className="origins" aria-label={text.originsLabel}>
					{origins.data.map((origin) => (
						<li key={origin} className="origin">
							<span>{origin}</span>
							{canEdit ? (
								<button
									type="button"
									aria-label={text.removeOrigin(origin)}
									title={text.removeOrigin(origin)}
									disabled={remove.isPending && remove.variables === origin}
									onClick={() => remove.mutate(origin)}
								>
									×
								</button>
							) : null}
						</li>
					))}
				</ul>
			) : null}
			<FormAlert error={remove.error} />
			{canEdit ? (
				<form className="add-origin" onSubmit={submit} noValidate>
					<label>
						{text.origin}
						<input
							ref={input}
							name="origin"
							inputMode="url"
							autoComplete="off"
							spellCheck={false}
							required
							placeholder={text.originPlaceholder}
							aria-invalid={add.isError}
							aria-describedby={add.isError ? errorId : undefined}
						/>
					</label>
					<button className="btn" type="submit" disabled={add.isPending}>
						{add.isPending ? text.adding : text.addOrigin}
					</button>
					<div role="alert" className="field-error">
						{add.error ? <p id={errorId}>{errorMessage(add.error)}</p> : null}
					</div>
				</form>
			) : null}
		</>
	);
}
