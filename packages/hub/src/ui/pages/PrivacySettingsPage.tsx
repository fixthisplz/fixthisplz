import { type FormEvent, useState } from "react";
import type { RetentionPreview as Preview } from "../../shared/privacy.js";
import { DEFAULT_PRIVACY_SETTINGS, PRIVACY_BOUNDS, type PrivacySettings } from "../../shared/settings-values.js";
import { Done } from "../Done.js";
import { FormAlert } from "../FormAlert.js";
import { messages } from "../messages.js";
import { NumberSetting } from "../NumberSetting.js";
import { useApplyRetention, useRetentionPreview } from "../privacy-queries.js";
import { Section } from "../Section.js";
import { SettingsSave } from "../SettingsSave.js";
import { AdminSettingsPane } from "../SettingsScreen.js";
import { changedFields, foreverKindOf, fromTextValues, toTextValues } from "../settings-form.js";
import { useChangePrivacySettings, usePrivacySettings } from "../settings-queries.js";
import { Tip } from "../Tip.js";
import { ReporterRequests } from "./settings/ReporterRequests.js";

const text = messages.privacySettings;
const fields = Object.keys(PRIVACY_BOUNDS) as (keyof PrivacySettings)[];

/**
 * Spec §9, §11.2, §11.3: Settings → Privacy (admin): how long each kind of data is kept, what the next run
 * removes and Apply now, then the reporter requests.
 */
export function PrivacySettingsPage() {
	return (
		<AdminSettingsPane title={text.title} intro={text.intro}>
			<Section title={text.retentionTitle}>
				<p className="hint">{text.retentionIntro}</p>
				<Tip id="retention" />
				<RetentionPreview />
				<RetentionLoader />
			</Section>
			<ReporterRequests />
		</AdminSettingsPane>
	);
}

const KINDS = Object.keys(text.previewCounts) as (keyof Preview)[];

/** "The next run removes …", read again after a save, and Apply now. */
function RetentionPreview() {
	const preview = useRetentionPreview();
	const apply = useApplyRetention();
	const counts = preview.data;
	const parts = counts
		? KINDS.filter((kind) => counts[kind] > 0).map((kind) => text.previewCounts[kind](counts[kind]))
		: [];
	return (
		<div className="retention-preview">
			<FormAlert error={preview.error ?? apply.error} />
			{counts ? (
				<p className="retention-counts">{parts.length === 0 ? text.previewNothing : text.preview(parts)}</p>
			) : null}
			<button type="button" className="btn" disabled={apply.isPending} onClick={() => apply.mutate()}>
				{apply.isPending ? text.applying : text.applyNow}
			</button>
			<Done message={apply.isSuccess ? text.applied : null} />
		</div>
	);
}

function RetentionLoader() {
	const stored = usePrivacySettings();
	if (stored.isPending) return <p className="muted">{messages.loading}</p>;
	if (!stored.data) return <FormAlert error={stored.error} />;
	return <RetentionForm stored={stored.data} />;
}

/** The retention values, one row each, saved together. */
function RetentionForm({ stored }: { stored: PrivacySettings }) {
	const [draft, setDraft] = useState(() => toTextValues(stored, fields));
	const save = useChangePrivacySettings();

	function submit(event: FormEvent<HTMLFormElement>): void {
		event.preventDefault();
		const patch = changedFields(stored, fromTextValues(draft));
		if (Object.keys(patch).length === 0) return;
		save.mutate(patch, { onSuccess: (answer) => setDraft(toTextValues(answer, fields)) });
	}

	return (
		<form className="setting-rows" onSubmit={submit}>
			<FormAlert error={save.error} />
			{fields.map((field) => (
				<NumberSetting
					key={field}
					label={text.fields[field].label}
					help={text.help[field]}
					unit={text.fields[field].unit}
					bounds={PRIVACY_BOUNDS[field]}
					defaultValue={DEFAULT_PRIVACY_SETTINGS[field]}
					forever={foreverKindOf(field)}
					value={draft[field]}
					onChange={(value) => setDraft({ ...draft, [field]: value })}
				/>
			))}
			<SettingsSave pending={save.isPending} saved={save.isSuccess} />
		</form>
	);
}
