import { type FormEvent, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { MAX_WEBHOOK_URL_LENGTH } from "../../../shared/limits.js";
import type { Webhook, WebhookDetail, WebhookEvent, WebhookFormat } from "../../../shared/webhooks.js";
import { Checkbox } from "../../Checkbox.js";
import { CopyButton } from "../../CopyButton.js";
import { CancelButton, Dialog } from "../../Dialog.js";
import { Done } from "../../Done.js";
import { FormAlert } from "../../FormAlert.js";
import { errorMessage, messages } from "../../messages.js";
import { Section } from "../../Section.js";
import { Select } from "../../Select.js";
import { useSaveWebhook, useTestWebhook, useWebhook, useWebhookSecret } from "../../webhook-queries.js";
import { withEvent } from "../../webhooks.js";

const text = messages.webhooks;
const formatOptions = (Object.keys(text.formats) as WebhookFormat[]).map((format) => ({
	value: format,
	label: text.formats[format],
}));
const eventChoices = Object.keys(text.eventHints) as WebhookEvent[];

/**
 * Adds a webhook (`webhook` null) or changes one: URL, format, events, on or off. Once it exists, the same dialog
 * offers its signing secret (generic JSON only: shown once after creation, then revealed or replaced) and a Test with
 * its result in place.
 */
export function WebhookDialog({
	projectId,
	webhook,
	onClose,
}: {
	projectId: number;
	webhook: Webhook | null;
	onClose: () => void;
}) {
	const [hint, setHint] = useState(webhook?.urlHint ?? null);
	return (
		<Dialog title={hint === null ? text.addTitle : text.editTitle(hint)} onClose={onClose}>
			{webhook ? (
				<StoredWebhook projectId={projectId} webhookId={webhook.id} onSaved={setHint} onClose={onClose} />
			) : (
				<WebhookEditor projectId={projectId} stored={null} onSaved={setHint} onClose={onClose} />
			)}
		</Dialog>
	);
}

type EditorProps = { projectId: number; onSaved: (hint: string) => void; onClose: () => void };

function StoredWebhook({ webhookId, ...props }: EditorProps & { webhookId: number }) {
	const detail = useWebhook(props.projectId, webhookId);
	if (detail.data) return <WebhookEditor {...props} stored={detail.data} />;
	return (
		<div className="stack">
			{detail.isError ? (
				<p className="alert">{errorMessage(detail.error)}</p>
			) : (
				<p className="muted">{messages.loading}</p>
			)}
			<div className="actions">
				<CancelButton onClick={props.onClose} />
			</div>
		</div>
	);
}

function WebhookEditor({ projectId, stored, onSaved, onClose }: EditorProps & { stored: WebhookDetail | null }) {
	const id = useId();
	const [saved, setSaved] = useState(stored);
	const [url, setUrl] = useState(stored?.url ?? "");
	const [format, setFormat] = useState<WebhookFormat>(stored?.format ?? "json");
	const [events, setEvents] = useState<WebhookEvent[]>(stored?.events ?? []);
	const [enabled, setEnabled] = useState(stored?.enabled ?? true);
	const [noEvent, setNoEvent] = useState(false);
	const [secret, setSecret] = useState<string | null>(null);
	const save = useSaveWebhook(projectId);

	function submit(event: FormEvent<HTMLFormElement>): void {
		event.preventDefault();
		setNoEvent(events.length === 0);
		if (events.length === 0) return;
		save.mutate(
			{ webhookId: saved?.id ?? null, body: { url, format, events, enabled } },
			{
				onSuccess: (answer) => {
					setSaved(answer.webhook);
					onSaved(answer.webhook.urlHint);
					if (answer.secret !== null) setSecret(answer.secret);
				},
			},
		);
	}

	let done: string | null = null;
	if (save.isSuccess) done = save.data.secret === null ? text.saved : text.created;

	return (
		<>
			<form className="stack webhook-form" onSubmit={submit} noValidate>
				<FormAlert error={save.error} />
				<label>
					{text.url}
					<input
						name="url"
						type="url"
						inputMode="url"
						required
						maxLength={MAX_WEBHOOK_URL_LENGTH}
						autoComplete="off"
						spellCheck={false}
						value={url}
						onChange={(event) => setUrl(event.target.value)}
						aria-describedby={`${id}-url`}
					/>
					<span id={`${id}-url`} className="hint">
						{stored?.urlLost ? `${text.urlLost}. ${text.urlHint}` : text.urlHint}
					</span>
				</label>
				<Select
					label={text.format}
					value={format}
					options={formatOptions}
					onChange={(value) => setFormat(value as WebhookFormat)}
				/>
				<fieldset className="choices" aria-describedby={noEvent ? `${id}-events` : undefined}>
					<legend>{text.eventsLegend}</legend>
					{eventChoices.map((choice) => (
						<Checkbox
							key={choice}
							label={text.eventNames[choice]}
							hint={text.eventHints[choice]}
							checked={events.includes(choice)}
							onChange={(on) => setEvents(withEvent(events, choice, on))}
						/>
					))}
					<div role="alert" className="field-error">
						{noEvent ? <p id={`${id}-events`}>{text.eventsMissing}</p> : null}
					</div>
				</fieldset>
				<Checkbox label={text.enabled} hint={text.enabledHint} checked={enabled} onChange={setEnabled} />
				<div className="actions">
					<button className="btn primary" type="submit" disabled={save.isPending}>
						{saved ? (save.isPending ? text.saving : text.save) : save.isPending ? text.creating : text.create}
					</button>
					{saved ? (
						<button type="button" className="btn" onClick={onClose}>
							{text.close}
						</button>
					) : (
						<CancelButton onClick={onClose} />
					)}
					<Done message={done} />
				</div>
			</form>
			{saved?.format === "json" ? (
				<SecretSection projectId={projectId} webhookId={saved.id} secret={secret} onSecret={setSecret} />
			) : null}
			{saved ? <TestSection projectId={projectId} webhookId={saved.id} /> : null}
		</>
	);
}

function SecretSection({
	projectId,
	webhookId,
	secret,
	onSecret,
}: {
	projectId: number;
	webhookId: number;
	secret: string | null;
	onSecret: (secret: string) => void;
}) {
	const id = useId();
	const field = useRef<HTMLInputElement>(null);
	const action = useWebhookSecret(projectId, webhookId);
	const run = (kind: "reveal" | "rotate") =>
		action.mutate(kind, {
			onSuccess: (answer) => {
				flushSync(() => onSecret(answer.secret));
				// Reveal is gone once the secret shows: the focus moves to it.
				if (kind === "reveal") field.current?.focus();
			},
		});
	const busy = action.isPending;

	return (
		<Section title={text.secretHeading}>
			<div className="stack">
				<p className="hint">{text.secretIntro}</p>
				{secret === null ? null : (
					<div className="key">
						<input
							ref={field}
							id={id}
							className="mono"
							readOnly
							value={secret}
							aria-label={text.secretLabel}
							onFocus={(event) => event.currentTarget.select()}
						/>
						<CopyButton text={secret} label={text.copySecret} />
					</div>
				)}
				<FormAlert error={action.error} />
				<div className="actions">
					{secret === null ? (
						<button type="button" className="btn" disabled={busy} onClick={() => run("reveal")}>
							{busy && action.variables === "reveal" ? text.revealing : text.reveal}
						</button>
					) : null}
					<button
						type="button"
						className="btn"
						disabled={busy}
						aria-describedby={`${id}-rotate`}
						onClick={() => run("rotate")}
					>
						{busy && action.variables === "rotate" ? text.rotating : text.rotate}
					</button>
					<Done message={action.isSuccess && action.variables === "rotate" ? text.rotated : null} />
				</div>
				<p id={`${id}-rotate`} className="hint">
					{text.rotateHint}
				</p>
			</div>
		</Section>
	);
}

function TestSection({ projectId, webhookId }: { projectId: number; webhookId: number }) {
	const test = useTestWebhook(projectId, webhookId);
	const result = test.data;

	return (
		<Section title={text.testHeading}>
			<div className="stack">
				<p className="hint">{text.testIntro}</p>
				<FormAlert error={test.error} />
				<div className="actions">
					<button type="button" className="btn" disabled={test.isPending} onClick={() => test.mutate()}>
						{test.isPending ? text.testing : text.test}
					</button>
				</div>
				<div role="status">
					{result ? (
						<p className={result.ok ? "done" : "alert"}>
							{result.ok ? text.testOk(result.status) : text.testFailed(result.error)}
						</p>
					) : null}
				</div>
			</div>
		</Section>
	);
}
