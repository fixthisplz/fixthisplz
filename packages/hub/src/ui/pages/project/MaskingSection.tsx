import { DEFAULT_MASKED_PARAMS, limits, type MaskingSettings, normalizeMaskedParam } from "@fixthisplz/schema";
import { useMutation } from "@tanstack/react-query";
import { type FormEvent, useId, useRef, useState } from "react";
import type { Project } from "../../../shared/projects.js";
import { api } from "../../api.js";
import { Checkbox } from "../../Checkbox.js";
import { Done } from "../../Done.js";
import { FormAlert } from "../../FormAlert.js";
import { messages } from "../../messages.js";
import { Pill } from "../../Pill.js";
import { useProjectSaved } from "../../project-queries.js";
import { Section } from "../../Section.js";

const text = messages.projects;

const isSuggested = (keys: readonly string[]) =>
	keys.length === DEFAULT_MASKED_PARAMS.length && keys.every((key, index) => key === DEFAULT_MASKED_PARAMS[index]);

/**
 * The project's masking setting (Widget topic): on or off, and the URL parameter names whose values are masked. Each
 * change is saved at once and shown while it saves; changes made meanwhile are ignored. Read-only without
 * `settings: write`.
 */
export function MaskingSection({
	projectId,
	masking,
	canEdit,
}: {
	projectId: number;
	masking: MaskingSettings;
	canEdit: boolean;
}) {
	const saved = useProjectSaved();
	const field = useRef<HTMLInputElement>(null);
	const errorId = useId();
	const [fieldError, setFieldError] = useState<string | null>(null);
	const save = useMutation({
		mutationFn: (next: MaskingSettings) => api.patch<Project>(`/projects/${projectId}`, { masking: next }),
		onSuccess: saved,
	});
	// What is saving is shown at once; the project's answer replaces it.
	const shown = save.isPending ? save.variables : masking;
	const change = (next: MaskingSettings, onSuccess?: () => void) => {
		if (!save.isPending) save.mutate(next, { onSuccess });
	};
	// The removed name, or the restore button, took the focus with it: it goes to the field to add a name.
	const focusField = () => field.current?.focus();

	function add(event: FormEvent<HTMLFormElement>): void {
		event.preventDefault();
		const form = event.currentTarget;
		const name = normalizeMaskedParam(String(new FormData(form).get("name")));
		let problem: string | null = null;
		if (name === null) problem = text.maskedParamInvalid;
		else if (shown.keys.includes(name)) problem = text.maskedParamExists;
		else if (shown.keys.length >= limits.maskedParams) problem = text.maskedParamsFull;
		setFieldError(problem);
		if (name === null || problem) return;
		change({ ...shown, keys: [...shown.keys, name] }, () => form.reset());
	}

	return (
		<Section title={text.maskingHeading}>
			<div className="masking">
				<p className="muted">{text.maskingIntro}</p>
				<Checkbox
					label={text.maskingToggle}
					hint={text.maskingToggleHint}
					checked={shown.enabled}
					disabled={!canEdit}
					onChange={(enabled) => change({ ...shown, enabled })}
				/>
				{shown.enabled ? (
					<>
						{shown.keys.length ? (
							<ul className="pills" aria-label={text.maskedParamsLabel}>
								{shown.keys.map((name) =>
									canEdit ? (
										<Pill
											key={name}
											removeLabel={text.removeMaskedParam(name)}
											onRemove={() => change({ ...shown, keys: shown.keys.filter((key) => key !== name) }, focusField)}
										>
											{name}
										</Pill>
									) : (
										<Pill key={name}>{name}</Pill>
									),
								)}
							</ul>
						) : (
							<p className="muted">{text.maskedParamsEmpty}</p>
						)}
						{canEdit ? (
							<form className="add-origin" onSubmit={add} noValidate>
								<label>
									{text.maskedParam}
									<input
										ref={field}
										name="name"
										autoComplete="off"
										spellCheck={false}
										maxLength={limits.maskedParamLength}
										placeholder={text.maskedParamPlaceholder}
										aria-invalid={fieldError !== null}
										aria-describedby={fieldError ? errorId : undefined}
										onChange={() => setFieldError(null)}
									/>
								</label>
								<button className="btn" type="submit">
									{text.addMaskedParam}
								</button>
								<div role="alert" className="field-error">
									{fieldError ? <p id={errorId}>{fieldError}</p> : null}
								</div>
							</form>
						) : null}
						{canEdit && !isSuggested(shown.keys) ? (
							<div className="actions">
								<button
									type="button"
									className="btn"
									onClick={() => change({ ...shown, keys: [...DEFAULT_MASKED_PARAMS] }, focusField)}
								>
									{text.restoreMaskedParams}
								</button>
							</div>
						) : null}
					</>
				) : (
					<p className="warning">{text.maskingOff}</p>
				)}
				<FormAlert error={save.error} />
				<Done message={save.isSuccess ? text.saved : null} />
			</div>
		</Section>
	);
}
