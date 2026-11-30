import { useMutation } from "@tanstack/react-query";
import { type FormEvent, useId, useState } from "react";
import type { Language } from "../../../shared/languages.js";
import { api } from "../../api.js";
import { FormAlert } from "../../FormAlert.js";
import { languageOptions } from "../../language-options.js";
import { messages } from "../../messages.js";
import { Select } from "../../Select.js";

const text = messages.profile;
const options = [{ value: "", label: text.languageAutomatic }, ...languageOptions];

/**
 * Profile → Account: the person's language (spec §9), Automatic or one of the hub's. Saved, the page reloads, since
 * every text and date format is chosen as the dashboard loads.
 */
export function LanguageForm({
	choice,
	reload = () => location.reload(),
}: {
	choice: Language | null;
	reload?: () => void;
}) {
	const id = useId();
	const [value, setValue] = useState<string>(choice ?? "");
	const save = useMutation({
		mutationFn: (language: Language | null) => api.patch("/me", { language }),
		onSuccess: reload,
	});

	function submit(event: FormEvent<HTMLFormElement>): void {
		event.preventDefault();
		save.mutate(value === "" ? null : (value as Language));
	}

	return (
		<form className="stack" onSubmit={submit} aria-describedby={`${id}-hint`}>
			<FormAlert error={save.error} />
			<Select label={text.language} hideLabel value={value} options={options} onChange={setValue} />
			<span id={`${id}-hint`} className="hint">
				{text.languageHint}
			</span>
			<div className="actions">
				<button className="btn primary" type="submit" disabled={save.isPending}>
					{save.isPending ? text.saving : text.saveLanguage}
				</button>
			</div>
		</form>
	);
}
