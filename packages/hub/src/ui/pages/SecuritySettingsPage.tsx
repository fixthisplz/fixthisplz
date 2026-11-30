import { type FormEvent, useId, useState } from "react";
import {
	DEFAULT_PASSWORD_SETTINGS,
	DEFAULT_SECURITY_SETTINGS,
	PASSWORD_BOUNDS,
	type PasswordSettings,
	SECURITY_BOUNDS,
	type SecuritySettings,
} from "../../shared/settings-values.js";
import { ApiKeyTable } from "../ApiKeyTable.js";
import { useHubApiKeys, useRevokeHubApiKey } from "../api-key-queries.js";
import { Checkbox } from "../Checkbox.js";
import { FormAlert } from "../FormAlert.js";
import { messages } from "../messages.js";
import { NumberSetting } from "../NumberSetting.js";
import { Section } from "../Section.js";
import { SettingRow } from "../SettingRow.js";
import { SettingsSave } from "../SettingsSave.js";
import { AdminSettingsPane } from "../SettingsScreen.js";
import { useMe } from "../session.js";
import { changedFields, foreverKindOf, fromTextValues, toTextValues } from "../settings-form.js";
import {
	useChangePasswordSettings,
	useChangeSecuritySettings,
	usePasswordSettings,
	useSecuritySettings,
} from "../settings-queries.js";

const text = messages.securitySettings;
type NumberField = keyof typeof SECURITY_BOUNDS;
// Each section's numbers, in their order there; both save with one `PATCH /settings/security`.
const TWO_FACTOR_FIELDS = [
	"twoFactorMaxFailedCodes",
	"twoFactorLockoutMinutes",
	"twoFactorChallengeMinutes",
	"recoveryCodeCount",
] as const satisfies readonly NumberField[];
const KEY_FIELDS = (Object.keys(SECURITY_BOUNDS) as NumberField[]).filter(
	(field) => !(TWO_FACTOR_FIELDS as readonly string[]).includes(field),
);

/**
 * Spec §6.2, §6.5, §9: Settings → Security (admin): two-factor, the API key limits, every key of the hub with Revoke,
 * then the breached-password check.
 */
export function SecuritySettingsPage() {
	return (
		<AdminSettingsPane title={text.title} intro={text.intro}>
			<Section title={text.twoFactorTitle}>
				<p className="hint">{text.twoFactorIntro}</p>
				<SecurityLoader fields={TWO_FACTOR_FIELDS} requirement />
			</Section>
			<Section title={text.apiKeysTitle}>
				<p className="hint">{text.apiKeysIntro}</p>
				<SecurityLoader fields={KEY_FIELDS} />
			</Section>
			<Section title={text.keysTitle}>
				<HubKeys />
			</Section>
			<Section title={text.passwordsTitle}>
				<p className="hint">{text.passwordsIntro}</p>
				<PasswordsLoader />
			</Section>
		</AdminSettingsPane>
	);
}

function SecurityLoader(props: { fields: readonly NumberField[]; requirement?: boolean }) {
	const stored = useSecuritySettings();
	if (stored.isPending) return <p className="muted">{messages.loading}</p>;
	if (!stored.data) return <FormAlert error={stored.error} />;
	return <SecurityForm stored={stored.data} {...props} />;
}

/**
 * Some numbers of the section, one row each, saved together; with `requirement`, first the two-factor requirement,
 * which only an admin who uses two-factor turns on (the hub refuses it otherwise).
 */
function SecurityForm({
	stored,
	fields,
	requirement = false,
}: {
	stored: SecuritySettings;
	fields: readonly NumberField[];
	requirement?: boolean;
}) {
	const id = useId();
	const me = useMe();
	const [draft, setDraft] = useState(() => toTextValues(stored, fields));
	const [required, setRequired] = useState(stored.requireTwoFactorForAdmins);
	const save = useChangeSecuritySettings();
	const mayRequire = me.twoFactor.enabled || stored.requireTwoFactorForAdmins;

	function submit(event: FormEvent<HTMLFormElement>): void {
		event.preventDefault();
		const before = { requireTwoFactorForAdmins: stored.requireTwoFactorForAdmins, ...toNumbers(stored, fields) };
		const patch = changedFields(before, { requireTwoFactorForAdmins: required, ...fromTextValues(draft) });
		if (Object.keys(patch).length === 0) return;
		save.mutate(patch as Partial<SecuritySettings>, {
			onSuccess: (answer) => {
				setDraft(toTextValues(answer, fields));
				setRequired(answer.requireTwoFactorForAdmins);
			},
		});
	}

	return (
		<form className="setting-rows" onSubmit={submit}>
			<FormAlert error={save.error} />
			{requirement ? (
				<SettingRow id={id} group label={text.requireRow} help={mayRequire ? text.requireHint : text.requireNeedsYours}>
					<Checkbox label={text.require} checked={required} disabled={!mayRequire} onChange={setRequired} />
				</SettingRow>
			) : null}
			{fields.map((field) => (
				<NumberSetting
					key={field}
					label={text.fields[field].label}
					help={text.help[field]}
					unit={text.fields[field].unit}
					bounds={SECURITY_BOUNDS[field]}
					defaultValue={DEFAULT_SECURITY_SETTINGS[field]}
					forever={foreverKindOf(field)}
					value={draft[field]}
					onChange={(value) => setDraft({ ...draft, [field]: value })}
				/>
			))}
			<SettingsSave pending={save.isPending} saved={save.isSuccess} />
		</form>
	);
}

// The numbers of `fields` among the stored values.
const toNumbers = (stored: SecuritySettings, fields: readonly NumberField[]) =>
	Object.fromEntries(fields.map((field) => [field, stored[field]])) as Record<NumberField, number | null>;

/** Every key of the hub with its owner, each revocable once confirmed. */
function HubKeys() {
	const keys = useHubApiKeys();
	const revoke = useRevokeHubApiKey();
	if (keys.isPending) return <p className="muted">{messages.loading}</p>;
	if (!keys.data) return <FormAlert error={keys.error} />;
	if (keys.data.length === 0) return <p className="muted">{text.keysEmpty}</p>;
	return (
		<ApiKeyTable
			label={text.keysLabel}
			keys={keys.data}
			revokeHint={(key) => text.revokeHint(key.name, key.owner.name)}
			revoke={revoke}
		/>
	);
}

function PasswordsLoader() {
	const stored = usePasswordSettings();
	if (stored.isPending) return <p className="muted">{messages.loading}</p>;
	if (!stored.data) return <FormAlert error={stored.error} />;
	return <PasswordsForm stored={stored.data} />;
}

/** The breached-password check on or off and its timeout, saved together. */
function PasswordsForm({ stored }: { stored: PasswordSettings }) {
	const id = useId();
	const [breachedCheck, setBreachedCheck] = useState(stored.breachedCheck);
	// A string as typed; never null, since the timeout has no "keep forever".
	const [waitSeconds, setWaitSeconds] = useState<string | null>(String(stored.breachedTimeoutSeconds));
	const save = useChangePasswordSettings();

	function submit(event: FormEvent<HTMLFormElement>): void {
		event.preventDefault();
		const patch = changedFields(stored, { breachedCheck, breachedTimeoutSeconds: Number(waitSeconds) });
		if (Object.keys(patch).length === 0) return;
		save.mutate(patch, {
			onSuccess: (answer) => {
				setBreachedCheck(answer.breachedCheck);
				setWaitSeconds(String(answer.breachedTimeoutSeconds));
			},
		});
	}

	return (
		<form className="setting-rows" onSubmit={submit}>
			<FormAlert error={save.error} />
			<SettingRow id={id} group label={text.breachedCheckRow} help={text.breachedCheckHint}>
				<Checkbox label={text.breachedCheck} checked={breachedCheck} onChange={setBreachedCheck} />
			</SettingRow>
			<NumberSetting
				label={text.fields.breachedTimeoutSeconds.label}
				help={text.help.breachedTimeoutSeconds}
				unit={text.fields.breachedTimeoutSeconds.unit}
				bounds={PASSWORD_BOUNDS.breachedTimeoutSeconds}
				defaultValue={DEFAULT_PASSWORD_SETTINGS.breachedTimeoutSeconds}
				value={waitSeconds}
				onChange={setWaitSeconds}
			/>
			<SettingsSave pending={save.isPending} saved={save.isSuccess} />
		</form>
	);
}
