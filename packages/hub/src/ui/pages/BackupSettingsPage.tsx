import { type FormEvent, useId, useState } from "react";
import { BACKUP_BOUNDS, type BackupSettings, DEFAULT_BACKUP_SETTINGS } from "../../shared/settings-values.js";
import { useBackUpNow, useBackups } from "../backup-queries.js";
import { Checkbox } from "../Checkbox.js";
import { FormAlert } from "../FormAlert.js";
import { formatDateTime, formatSize } from "../format.js";
import { messages } from "../messages.js";
import { NumberSetting } from "../NumberSetting.js";
import { Section } from "../Section.js";
import { SettingRow } from "../SettingRow.js";
import { SettingsSave } from "../SettingsSave.js";
import { AdminSettingsPane } from "../SettingsScreen.js";
import { changedFields, foreverKindOf, fromTextValues, toTextValues } from "../settings-form.js";
import { useBackupSettings, useChangeBackupSettings } from "../settings-queries.js";
import { BackupList } from "./settings/BackupList.js";

const text = messages.backupSettings;
const fields = Object.keys(BACKUP_BOUNDS) as (keyof typeof BACKUP_BOUNDS)[];

/**
 * Spec §9, §12: Settings → Backups (admin): where the backups stand with Back up now, the files, the daily backup and
 * the copies kept, how to restore.
 */
export function BackupSettingsPage() {
	return (
		<AdminSettingsPane title={text.title} intro={text.intro}>
			<Section title={text.statusTitle}>
				<BackupOverview />
			</Section>
			<Section title={text.valuesTitle}>
				<BackupValuesLoader />
			</Section>
			<Section title={text.restoreTitle}>
				<ol className="restore-steps">
					{text.restoreSteps.map((step) => (
						<li key={step}>{step}</li>
					))}
				</ol>
				<p className="hint">{text.restoreAfter}</p>
				<p className="hint">{text.restoreReadme}</p>
			</Section>
		</AdminSettingsPane>
	);
}

/** The last backup, the next run, the free space and its warning, Back up now (the list read until it is written), then the files. */
function BackupOverview() {
	const [waitingFor, setWaitingFor] = useState<string | null>(null);
	const backups = useBackups(waitingFor);
	const backUp = useBackUpNow();
	const list = backups.data;
	if (backups.isPending) return <p className="muted">{messages.loading}</p>;
	if (!list) return <FormAlert error={backups.error} />;
	const writing = backUp.isPending || (waitingFor !== null && list.last?.name !== waitingFor);
	const { last } = list;
	return (
		<>
			<div className="backup-status">
				<p className={last?.result === "failed" ? "warning" : undefined}>
					{last === null
						? text.noneYet
						: last.result === "created"
							? text.lastCreated(formatDateTime(last.at))
							: text.lastFailed(formatDateTime(last.at), last.error ?? "")}
				</p>
				<p>{list.nextAt === null ? text.nextOff : text.next(formatDateTime(list.nextAt))}</p>
				<p>{text.free(formatSize(list.freeBytes))}</p>
				{list.lowDisk ? <p className="warning">{text.lowDisk}</p> : null}
				<FormAlert error={backUp.error} />
				<div className="actions">
					<button
						type="button"
						className="btn"
						disabled={writing}
						onClick={() => backUp.mutate(undefined, { onSuccess: ({ name }) => setWaitingFor(name) })}
					>
						{writing ? text.backingUp : text.backUpNow}
					</button>
				</div>
			</div>
			<BackupList backups={list.backups} />
		</>
	);
}

function BackupValuesLoader() {
	const stored = useBackupSettings();
	if (stored.isPending) return <p className="muted">{messages.loading}</p>;
	if (!stored.data) return <FormAlert error={stored.error} />;
	return <BackupValuesForm stored={stored.data} />;
}

/** The daily backup on or off and the numbers, saved together. */
function BackupValuesForm({ stored }: { stored: BackupSettings }) {
	const id = useId();
	const [enabled, setEnabled] = useState(stored.enabled);
	const [draft, setDraft] = useState(() => toTextValues(stored, fields));
	const save = useChangeBackupSettings();

	function submit(event: FormEvent<HTMLFormElement>): void {
		event.preventDefault();
		// The low disk warning has no "keep them all": its field is never null.
		const patch = changedFields(stored, { ...stored, enabled, ...fromTextValues(draft) } as BackupSettings);
		if (Object.keys(patch).length === 0) return;
		save.mutate(patch, {
			onSuccess: (answer) => {
				setEnabled(answer.enabled);
				setDraft(toTextValues(answer, fields));
			},
		});
	}

	return (
		<form className="setting-rows" onSubmit={submit}>
			<FormAlert error={save.error} />
			<SettingRow id={id} group label={text.daily} help={text.enabledHint}>
				<Checkbox label={text.enabled} checked={enabled} onChange={setEnabled} />
			</SettingRow>
			{fields.map((field) => (
				<NumberSetting
					key={field}
					label={text.fields[field].label}
					help={text.help[field]}
					unit={text.fields[field].unit}
					bounds={BACKUP_BOUNDS[field]}
					defaultValue={DEFAULT_BACKUP_SETTINGS[field]}
					forever={foreverKindOf(field)}
					value={draft[field]}
					onChange={(value) => setDraft({ ...draft, [field]: value })}
				/>
			))}
			<SettingsSave pending={save.isPending} saved={save.isSuccess} />
		</form>
	);
}
