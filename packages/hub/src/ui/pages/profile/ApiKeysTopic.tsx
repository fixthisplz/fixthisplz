import { type FormEvent, useId, useState } from "react";
import { Link } from "react-router";
import { type CreatedApiKey, MAX_API_KEY_NAME_LENGTH } from "../../../shared/api-keys.js";
import { API_DOCS_PATH } from "../../../shared/api-snippets.js";
import { MAX_PASSWORD_LENGTH } from "../../../shared/passwords.js";
import { ApiKeyTable } from "../../ApiKeyTable.js";
import { useCreateApiKey, useOwnApiKeys, useRevokeOwnApiKey } from "../../api-key-queries.js";
import { type ExpiryChoice, expiresAtOf, expiryChoices, latestExpiryDay, today } from "../../api-keys.js";
import { Checkbox } from "../../Checkbox.js";
import { CopyButton } from "../../CopyButton.js";
import { LazyDateField } from "../../DateRange.js";
import { CancelButton, Dialog } from "../../Dialog.js";
import { FormAlert } from "../../FormAlert.js";
import { errorMessage, messages } from "../../messages.js";
import { Select } from "../../Select.js";
import { Tip } from "../../Tip.js";

const text = messages.apiKeys;

/**
 * Profile → API keys (spec §6.5, §9): one's keys with Revoke, *Create a key* while one holds fewer than the hub allows,
 * then the new key in a *Copy it now* dialog with a curl line, and a link to the API reference.
 */
export function ApiKeysTopic() {
	const own = useOwnApiKeys();
	const revoke = useRevokeOwnApiKey();
	const [creating, setCreating] = useState(false);
	const [created, setCreated] = useState<CreatedApiKey | null>(null);
	if (own.isPending) return <p className="muted">{messages.loading}</p>;
	if (!own.data) return <p className="alert">{errorMessage(own.error)}</p>;
	const { keys, limits } = own.data;
	const full = keys.length >= limits.keysPerPerson;

	return (
		<>
			<p className="pane-intro">
				{text.intro} <Link to={API_DOCS_PATH}>{text.docs}</Link>
			</p>
			<Tip id="api-keys-read-only" />
			<div className="actions">
				{full ? (
					<p className="hint">{text.limitReached(keys.length)}</p>
				) : (
					<button type="button" className="btn primary" onClick={() => setCreating(true)}>
						{text.create}
					</button>
				)}
			</div>
			{keys.length === 0 ? (
				<p className="muted">{text.empty}</p>
			) : (
				<ApiKeyTable
					label={text.listLabel}
					keys={keys}
					revokeHint={(key) => text.revokeHint(key.name)}
					revoke={revoke}
				/>
			)}
			{creating ? (
				<CreateDialog
					maxLifetimeDays={limits.maxLifetimeDays}
					onClose={() => setCreating(false)}
					onCreated={(answer) => {
						setCreating(false);
						setCreated(answer);
					}}
				/>
			) : null}
			{created ? <ShownDialog secret={created.secret} onClose={() => setCreated(null)} /> : null}
		</>
	);
}

function CreateDialog({
	maxLifetimeDays,
	onClose,
	onCreated,
}: {
	maxLifetimeDays: number | null;
	onClose: () => void;
	onCreated: (created: CreatedApiKey) => void;
}) {
	const id = useId();
	const choices = expiryChoices(maxLifetimeDays);
	const [readOnly, setReadOnly] = useState(false);
	// 90 days preselected (spec §6.5), else the longest preset the lifetime allows, else a date.
	const presets = choices.filter((choice) => choice !== "date" && choice !== "never");
	const [expiry, setExpiry] = useState<ExpiryChoice>(presets.includes("90") ? "90" : (presets.at(-1) ?? "date"));
	const [day, setDay] = useState<string | null>(null);
	const create = useCreateApiKey();
	const options = choices.map((choice) => ({ value: choice, label: text.expiryChoices[choice] }));

	function submit(event: FormEvent<HTMLFormElement>): void {
		event.preventDefault();
		const fields = new FormData(event.currentTarget);
		create.mutate(
			{
				name: String(fields.get("name")),
				readOnly,
				expiresAt: expiresAtOf(expiry, day),
				password: String(fields.get("password")),
			},
			{ onSuccess: onCreated },
		);
	}

	return (
		<Dialog title={text.createTitle} onClose={onClose}>
			<form className="stack" onSubmit={submit}>
				<FormAlert error={create.error} />
				<label>
					{text.name}
					<input
						name="name"
						required
						maxLength={MAX_API_KEY_NAME_LENGTH}
						autoComplete="off"
						aria-describedby={`${id}-name`}
					/>
					<span id={`${id}-name`} className="hint">
						{text.nameHint}
					</span>
				</label>
				<Checkbox label={text.readOnly} hint={text.readOnlyHint} checked={readOnly} onChange={setReadOnly} />
				<Select
					label={text.expiry}
					value={expiry}
					options={options}
					onChange={(value) => setExpiry(value as ExpiryChoice)}
				/>
				{expiry === "date" ? (
					<LazyDateField
						label={text.expiryDay}
						value={day}
						min={today()}
						max={latestExpiryDay(maxLifetimeDays)}
						onChange={setDay}
					/>
				) : null}
				<label>
					{text.password}
					<input
						name="password"
						type="password"
						autoComplete="current-password"
						required
						maxLength={MAX_PASSWORD_LENGTH}
						aria-describedby={`${id}-password`}
					/>
					<span id={`${id}-password`} className="hint">
						{text.passwordHint}
					</span>
				</label>
				<div className="actions">
					<button
						type="submit"
						className="btn primary"
						disabled={create.isPending || (expiry === "date" && day === null)}
					>
						{create.isPending ? text.creating : text.submit}
					</button>
					<CancelButton onClick={onClose} />
				</div>
			</form>
		</Dialog>
	);
}

/** The new key, this once, with a curl line that reads one's own profile with it. */
function ShownDialog({ secret, onClose }: { secret: string; onClose: () => void }) {
	const command = `curl -H "Authorization: Bearer ${secret}" ${location.origin}/api/v1/me`;
	return (
		<Dialog title={text.shownTitle} onClose={onClose}>
			<p className="warning">{text.shownHint}</p>
			<h3>{text.secret}</h3>
			<div className="key">
				<span className="mono">{secret}</span>
				<CopyButton text={secret} label={text.copyKey} />
			</div>
			<h3>{text.tryIt}</h3>
			<div className="key">
				<span className="mono">{command}</span>
				<CopyButton text={command} label={text.copyCommand} />
			</div>
			<div className="actions link-done">
				<button type="button" className="btn primary" onClick={onClose}>
					{text.done}
				</button>
			</div>
		</Dialog>
	);
}
