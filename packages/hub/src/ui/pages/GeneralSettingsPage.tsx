import { type FormEvent, useId, useState } from "react";
import type { Language } from "../../shared/languages.js";
import {
	DEFAULT_GENERAL_SETTINGS,
	GENERAL_BOUNDS,
	type GeneralSettings,
	MAX_HUB_NAME_LENGTH,
} from "../../shared/settings-values.js";
import { Checkbox } from "../Checkbox.js";
import { FormAlert } from "../FormAlert.js";
import { languageOptions } from "../language-options.js";
import { messages } from "../messages.js";
import { NumberSetting } from "../NumberSetting.js";
import { Select } from "../Select.js";
import { SettingRow, settingDescription } from "../SettingRow.js";
import { SettingsSave } from "../SettingsSave.js";
import { AdminSettingsPane } from "../SettingsScreen.js";
import { boundsText } from "../settings-form.js";
import { useChangeGeneralSettings, useGeneralSettings } from "../settings-queries.js";

const text = messages.generalSettings;

type NumberField = keyof typeof GENERAL_BOUNDS;
const numberFields = Object.keys(GENERAL_BOUNDS) as NumberField[];
/** The form as typed: the name, the default language, the tips, and each number as text (`null`: keep forever). */
type Draft = { hubName: string; defaultLanguage: Language; tipsEnabled: boolean } & Record<NumberField, string | null>;

const toDraft = (settings: GeneralSettings): Draft => ({
	hubName: settings.hubName,
	defaultLanguage: settings.defaultLanguage,
	tipsEnabled: settings.tipsEnabled,
	notificationRefreshSeconds: String(settings.notificationRefreshSeconds),
	notificationRetentionDays:
		settings.notificationRetentionDays === null ? null : String(settings.notificationRetentionDays),
});

/** Spec §9: Settings → General, the hub's name, the bell's values, the default language and the tips (admin). */
export function GeneralSettingsPage() {
	return (
		<AdminSettingsPane title={text.title} intro={text.intro}>
			<GeneralSettingsLoader />
		</AdminSettingsPane>
	);
}

function GeneralSettingsLoader() {
	const stored = useGeneralSettings();
	if (stored.isPending) return <p className="muted">{messages.loading}</p>;
	if (!stored.data) return <FormAlert error={stored.error} />;
	return <GeneralSettingsForm stored={stored.data} />;
}

function GeneralSettingsForm({ stored }: { stored: GeneralSettings }) {
	const id = useId();
	const [draft, setDraft] = useState(() => toDraft(stored));
	const save = useChangeGeneralSettings();

	function submit(event: FormEvent<HTMLFormElement>): void {
		event.preventDefault();
		const typed: GeneralSettings = {
			hubName: draft.hubName,
			notificationRefreshSeconds: Number(draft.notificationRefreshSeconds),
			notificationRetentionDays:
				draft.notificationRetentionDays === null ? null : Number(draft.notificationRetentionDays),
			defaultLanguage: draft.defaultLanguage,
			tipsEnabled: draft.tipsEnabled,
		};
		const fields = Object.keys(typed) as (keyof GeneralSettings)[];
		const patch = Object.fromEntries(
			fields.filter((field) => typed[field] !== stored[field]).map((field) => [field, typed[field]]),
		);
		if (Object.keys(patch).length === 0) return;
		save.mutate(patch, { onSuccess: (answer) => setDraft(toDraft(answer)) });
	}

	return (
		<form className="setting-rows" onSubmit={submit}>
			<FormAlert error={save.error} />
			<SettingRow
				id={id}
				label={text.hubName}
				help={text.hubNameHint}
				bounds={boundsText({ min: 1, max: MAX_HUB_NAME_LENGTH }, DEFAULT_GENERAL_SETTINGS.hubName, text.characters)}
			>
				<input
					id={id}
					name="hubName"
					required
					maxLength={MAX_HUB_NAME_LENGTH}
					autoComplete="off"
					value={draft.hubName}
					aria-describedby={settingDescription(id)}
					onChange={(event) => setDraft({ ...draft, hubName: event.target.value })}
				/>
			</SettingRow>
			{numberFields.map((field) => (
				<NumberSetting
					key={field}
					label={text.fields[field].label}
					help={text.help[field]}
					unit={text.fields[field].unit}
					bounds={GENERAL_BOUNDS[field]}
					defaultValue={DEFAULT_GENERAL_SETTINGS[field]}
					value={draft[field]}
					onChange={(value) => setDraft({ ...draft, [field]: value })}
				/>
			))}
			<SettingRow id={`${id}-language`} group label={text.defaultLanguage} help={text.defaultLanguageHint}>
				<Select
					label={text.defaultLanguage}
					hideLabel
					value={draft.defaultLanguage}
					options={languageOptions}
					onChange={(value) => setDraft({ ...draft, defaultLanguage: value as Language })}
				/>
			</SettingRow>
			<SettingRow id={`${id}-tips`} group label={text.tipsRow} help={text.tipsHint}>
				<Checkbox
					label={text.tipsEnabled}
					checked={draft.tipsEnabled}
					onChange={(tipsEnabled) => setDraft({ ...draft, tipsEnabled })}
				/>
			</SettingRow>
			<SettingsSave pending={save.isPending} saved={save.isSuccess} />
		</form>
	);
}
