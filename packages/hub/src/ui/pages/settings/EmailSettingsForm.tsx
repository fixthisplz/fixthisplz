import { type FormEvent, useId, useState } from "react";
import {
	type EmailSecurity,
	type EmailStatus,
	emailSecurities,
	type MailServer,
	type MailServerInput,
} from "../../../shared/settings.js";
import type { DeliverySettings } from "../../../shared/settings-values.js";
import { Checkbox } from "../../Checkbox.js";
import { DeliveryValueRows, useDeliveryDraft } from "../../DeliveryValuesForm.js";
import { CancelButton, Dialog } from "../../Dialog.js";
import { Done } from "../../Done.js";
import { FormAlert } from "../../FormAlert.js";
import { messages } from "../../messages.js";
import { Section } from "../../Section.js";
import { Select } from "../../Select.js";
import { SettingRow, settingDescription } from "../../SettingRow.js";
import { DELIVERY_SECTIONS } from "../../settings-form.js";
import {
	useChangeDeliverySettings,
	useRemoveMailServer,
	useSaveMailServer,
	useTestEmail,
} from "../../settings-queries.js";

const text = messages.mailServer;
const securityOptions = emailSecurities.map((value) => ({ value, label: text.securities[value] }));

/** The mail server as typed: the stored one, or an empty one on port 587 with STARTTLS. */
interface ServerDraft {
	host: string;
	port: string;
	security: EmailSecurity;
	user: string;
	password: string;
	removePassword: boolean;
	from: string;
}

function toServerDraft(server: MailServer | null): ServerDraft {
	return {
		host: server?.host ?? "",
		port: String(server?.port ?? 587),
		security: server?.security ?? "starttls",
		user: server?.user ?? "",
		password: "",
		removePassword: false,
		from: server?.from ?? "",
	};
}

function toInput(draft: ServerDraft): MailServerInput {
	const { password, removePassword } = draft;
	return {
		host: draft.host.trim(),
		port: Number(draft.port),
		security: draft.security,
		user: draft.user.trim() || null,
		from: draft.from.trim(),
		...(removePassword ? { password: null } : password ? { password } : {}),
	};
}

/** Whether the host, port, security or user differ from the stored server: its password is then needed again. */
function serverMoved(stored: MailServer, input: MailServerInput): boolean {
	return (
		input.host !== stored.host ||
		input.port !== stored.port ||
		input.security !== stored.security ||
		input.user !== stored.user
	);
}

/** What the Save would send of the server: null when nothing changed, or no server is typed while none is stored. */
function serverToSave(stored: MailServer | null, draft: ServerDraft): MailServerInput | null {
	const input = toInput(draft);
	if (!stored) return input.host || input.from || input.user || draft.password ? input : null;
	const changed = serverMoved(stored, input) || input.from !== stored.from || input.password !== undefined;
	return changed ? input : null;
}

/**
 * Settings → E-mail (spec §9, §10.1) as one form with one Save: the mail server (host, port, security, user, password
 * never shown, only replaced or removed, sender), Turn e-mail off, Send a test with its result in place, then the
 * e-mail values. The Save sends the values that changed (`PATCH /settings/delivery`), then the server if it changed
 * (`PUT /settings/email`). The server is read-only, with a note, when `SMTP_URL` sets it.
 */
export function EmailSettingsForm({ status, values: storedValues }: { status: EmailStatus; values: DeliverySettings }) {
	const readOnly = status.source === "environment";
	const stored = status.server;
	const [server, setServer] = useState(() => toServerDraft(stored));
	// The stored server changed (saved, turned off, or elsewhere): the fields show it again.
	const [shown, setShown] = useState(stored);
	if (JSON.stringify(shown) !== JSON.stringify(stored)) {
		setShown(stored);
		setServer(toServerDraft(stored));
	}
	const values = useDeliveryDraft(storedValues, DELIVERY_SECTIONS.email);
	const [saved, setSaved] = useState(false);
	const [confirmOff, setConfirmOff] = useState(false);
	const saveServer = useSaveMailServer();
	const saveValues = useChangeDeliverySettings();
	const remove = useRemoveMailServer();
	const ids = { host: useId(), port: useId(), security: useId(), user: useId(), password: useId(), from: useId() };
	const hasPassword = stored?.hasPassword === true;
	const toSave = readOnly ? null : serverToSave(stored, server);
	const passwordNeeded =
		hasPassword && stored !== null && toSave?.user != null && !server.password && !server.removePassword
			? serverMoved(stored, toSave)
			: false;
	const serverRequired = stored !== null || toSave !== null;
	const pending = saveServer.isPending || saveValues.isPending;
	const change = (field: keyof ServerDraft, value: string | boolean) =>
		setServer((current) => ({ ...current, [field]: value }));

	async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
		event.preventDefault();
		setSaved(false);
		saveServer.reset();
		saveValues.reset();
		const patch = values.patch();
		if (!patch && !toSave) return;
		try {
			if (patch) values.reset(await saveValues.mutateAsync(patch));
			if (toSave) {
				await saveServer.mutateAsync(toSave);
				setServer((current) => ({ ...current, password: "", removePassword: false }));
			}
			setSaved(true);
		} catch {
			// The refusal is shown by the form's alert, from the mutation's error.
		}
	}

	return (
		<form onSubmit={submit}>
			<FormAlert error={saveValues.error ?? saveServer.error} />
			<Section title={text.title}>
				<p className={status.enabled ? "done" : "warning"}>{status.enabled ? text.on : text.off}</p>
				{readOnly ? <p className="hint">{text.fromEnvironment}</p> : null}
				<div className="setting-rows">
					<SettingRow id={ids.host} label={text.host} help={text.hostHelp}>
						<input
							id={ids.host}
							required={serverRequired}
							maxLength={253}
							autoComplete="off"
							spellCheck={false}
							value={server.host}
							onChange={(event) => change("host", event.target.value)}
							readOnly={readOnly}
							aria-describedby={settingDescription(ids.host)}
						/>
					</SettingRow>
					<SettingRow id={ids.port} label={text.port} help={text.portHelp} bounds={text.portBounds}>
						<input
							id={ids.port}
							type="number"
							inputMode="numeric"
							required
							min={1}
							max={65535}
							step={1}
							value={server.port}
							onChange={(event) => change("port", event.target.value)}
							readOnly={readOnly}
							aria-describedby={settingDescription(ids.port)}
						/>
					</SettingRow>
					<SettingRow id={ids.security} group label={text.security} help={text.securityHelp}>
						<span className="setting-stack">
							<Select
								label={text.security}
								hideLabel
								value={server.security}
								options={securityOptions}
								disabled={readOnly}
								onChange={(value) => change("security", value)}
							/>
							{server.security === "none" ? <span className="warning">{text.noneWarning}</span> : null}
						</span>
					</SettingRow>
					{readOnly ? null : (
						<>
							<SettingRow id={ids.user} label={text.user} help={text.userHelp} bounds={text.optional}>
								<input
									id={ids.user}
									maxLength={254}
									autoComplete="off"
									spellCheck={false}
									value={server.user}
									onChange={(event) => change("user", event.target.value)}
									aria-describedby={settingDescription(ids.user)}
								/>
							</SettingRow>
							<SettingRow
								id={ids.password}
								label={text.password}
								help={text.passwordHelp}
								bounds={passwordNeeded ? text.passwordAgain : hasPassword ? text.passwordStored : text.optional}
							>
								<span className="setting-stack">
									<input
										id={ids.password}
										type="password"
										maxLength={256}
										autoComplete="new-password"
										required={passwordNeeded}
										disabled={server.removePassword}
										value={server.password}
										onChange={(event) => change("password", event.target.value)}
										aria-describedby={settingDescription(ids.password)}
									/>
									{hasPassword ? (
										<Checkbox
											label={text.removePassword}
											checked={server.removePassword}
											onChange={(checked) => change("removePassword", checked)}
										/>
									) : null}
								</span>
							</SettingRow>
						</>
					)}
					<SettingRow id={ids.from} label={text.from} help={text.fromHelp}>
						<input
							id={ids.from}
							required={serverRequired}
							maxLength={320}
							autoComplete="off"
							spellCheck={false}
							value={server.from}
							onChange={(event) => change("from", event.target.value)}
							readOnly={readOnly}
							aria-describedby={settingDescription(ids.from)}
						/>
					</SettingRow>
				</div>
				{status.enabled ? <TestEmail /> : null}
			</Section>
			<Section title={messages.deliverySettings.valuesTitle}>
				<div className="setting-rows">
					<DeliveryValueRows values={values} />
				</div>
			</Section>
			<div className="actions setting-save">
				<button className="btn primary" type="submit" disabled={pending}>
					{pending ? text.saving : text.save}
				</button>
				{status.source === "settings" ? (
					<button type="button" className="btn" onClick={() => setConfirmOff(true)}>
						{text.turnOff}
					</button>
				) : null}
				<Done message={saved ? text.saved : null} />
			</div>
			{confirmOff ? (
				<Dialog title={text.turnOffTitle} onClose={() => setConfirmOff(false)}>
					<p>{text.turnOffBody}</p>
					<FormAlert error={remove.error} />
					<div className="actions">
						<button
							type="button"
							className="btn danger"
							disabled={remove.isPending}
							onClick={() => remove.mutate(undefined, { onSuccess: () => setConfirmOff(false) })}
						>
							{remove.isPending ? text.turningOff : text.turnOffSubmit}
						</button>
						<CancelButton onClick={() => setConfirmOff(false)} />
					</div>
				</Dialog>
			) : null}
		</form>
	);
}

/** Send a test e-mail, its result in place. */
function TestEmail() {
	const test = useTestEmail();
	const result = test.data;
	return (
		<div className="email-test">
			<div className="actions">
				<button
					type="button"
					className="btn"
					disabled={test.isPending}
					aria-describedby="email-test-hint"
					onClick={() => test.mutate()}
				>
					{test.isPending ? text.testing : text.test}
				</button>
				<span id="email-test-hint" className="hint">
					{text.testHint}
				</span>
			</div>
			<FormAlert error={test.error} />
			<div role="status">
				{result ? (
					<p className={result.ok ? "done" : "alert"}>{result.ok ? text.testSent : text.testFailed(result.error)}</p>
				) : null}
			</div>
		</div>
	);
}
