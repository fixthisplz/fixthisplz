import { useMutation } from "@tanstack/react-query";
import { type FormEvent, type ReactNode, useId, useState } from "react";
import type { Me } from "../shared/account.js";
import { MAX_PASSWORD_LENGTH } from "../shared/passwords.js";
import { api } from "./api.js";
import { CopyButton } from "./CopyButton.js";
import { saveFile } from "./download.js";
import { FormAlert } from "./FormAlert.js";
import { useFocusOnMount } from "./focus-handoff.js";
import { messages } from "./messages.js";
import { QrCode } from "./QrCode.js";
import { Section } from "./Section.js";

const text = messages.twoFactor;

// A wrong code here is not a sign-in's: the person only types it again.
const CONFIRM_ERRORS = { hub_two_factor_invalid: () => text.wrongCode };

/**
 * A password field and its button, for the two-factor steps that need the password (spec §6.2); with `focusOnMount`,
 * the field takes the focus as it comes on the page.
 */
export function PasswordStep({
	hint,
	submitLabel,
	pendingLabel,
	pending,
	error,
	danger = false,
	focusOnMount = false,
	onSubmit,
	children,
}: {
	hint: string;
	submitLabel: string;
	pendingLabel: string;
	pending: boolean;
	error: Error | null;
	danger?: boolean;
	focusOnMount?: boolean;
	onSubmit: (password: string) => void;
	children?: ReactNode;
}) {
	const id = useId();
	const field = useFocusOnMount<HTMLInputElement>(focusOnMount);
	function submit(event: FormEvent<HTMLFormElement>): void {
		event.preventDefault();
		onSubmit(String(new FormData(event.currentTarget).get("password")));
	}
	return (
		<form className="stack" onSubmit={submit}>
			<FormAlert error={error} />
			<label>
				{text.password}
				<input
					ref={field}
					name="password"
					type="password"
					autoComplete="current-password"
					required
					maxLength={MAX_PASSWORD_LENGTH}
					aria-describedby={`${id}-hint`}
				/>
				<span id={`${id}-hint`} className="hint">
					{hint}
				</span>
			</label>
			<div className="actions">
				<button type="submit" className={danger ? "btn danger" : "btn primary"} disabled={pending}>
					{pending ? pendingLabel : submitLabel}
				</button>
				{children}
			</div>
		</form>
	);
}

/**
 * A set of recovery codes, shown once: to copy, to download as a text file, then *I saved them*. It comes after an
 * action, so its heading takes the focus.
 */
export function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
	const id = useId();
	const heading = useFocusOnMount<HTMLHeadingElement>();
	const lines = `${codes.join("\n")}\n`;
	return (
		<section aria-labelledby={id}>
			<h3 id={id} ref={heading} tabIndex={-1}>
				{text.codesTitle}
			</h3>
			<p className="warning">{text.codesIntro}</p>
			<ul className="recovery-codes" aria-label={text.codesLabel}>
				{codes.map((code) => (
					<li key={code} className="mono">
						{code}
					</li>
				))}
			</ul>
			<div className="actions">
				<CopyButton text={lines} label={text.copyCodes} />
				<button
					type="button"
					className="btn"
					onClick={() => saveFile(new Blob([lines], { type: "text/plain" }), text.fileName)}
				>
					{text.download}
				</button>
				<button type="button" className="btn primary" onClick={onDone}>
					{text.saved}
				</button>
			</div>
		</section>
	);
}

type Step =
	| { name: "start" }
	| { name: "password" }
	| { name: "scan"; totpUri: string; secret: string }
	| { name: "codes"; me: Me; codes: string[] };

/**
 * Turning two-factor on (spec §6.2): *Turn on*, the password, then the QR code (or the key in groups of four, or the
 * `otpauth://` link on a phone) and a code to confirm, then the recovery codes, each step taking the focus. The
 * session changes at the confirmation; `onDone` gets its `Me` once the codes are saved, so the page that follows
 * comes only then.
 */
export function TwoFactorSetup({ onDone }: { onDone: (me: Me) => void }) {
	const [step, setStep] = useState<Step>({ name: "start" });
	const setup = useMutation({
		mutationFn: (password: string) =>
			api.post<{ totpUri: string; secret: string }>("/me/two-factor/setup", { password }),
		onSuccess: (answer) => setStep({ name: "scan", ...answer }),
	});
	const confirm = useMutation({
		mutationFn: (code: string) => api.post<{ me: Me; recoveryCodes: string[] }>("/me/two-factor/confirm", { code }),
		onSuccess: ({ me, recoveryCodes }) => {
			// This browser's session changed: its next writes need the new token, even before the codes are saved.
			api.setCsrfToken(me.csrfToken);
			setStep({ name: "codes", me, codes: recoveryCodes });
		},
	});

	if (step.name === "start") {
		return (
			<div className="actions">
				<button type="button" className="btn primary" onClick={() => setStep({ name: "password" })}>
					{text.turnOn}
				</button>
			</div>
		);
	}
	if (step.name === "password") {
		return (
			<PasswordStep
				hint={text.passwordHint}
				submitLabel={text.next}
				pendingLabel={text.checking}
				pending={setup.isPending}
				error={setup.error}
				focusOnMount
				onSubmit={(password) => setup.mutate(password)}
			/>
		);
	}
	if (step.name === "codes") return <RecoveryCodes codes={step.codes} onDone={() => onDone(step.me)} />;
	return (
		<Scan
			totpUri={step.totpUri}
			secret={step.secret}
			pending={confirm.isPending}
			error={confirm.error}
			onCode={(code) => confirm.mutate(code)}
		/>
	);
}

function Scan({
	totpUri,
	secret,
	pending,
	error,
	onCode,
}: {
	totpUri: string;
	secret: string;
	pending: boolean;
	error: Error | null;
	onCode: (code: string) => void;
}) {
	const id = useId();
	const grouped = secret.match(/.{1,4}/g)?.join(" ") ?? secret;
	function submit(event: FormEvent<HTMLFormElement>): void {
		event.preventDefault();
		onCode(String(new FormData(event.currentTarget).get("code")).replace(/\s/g, ""));
	}
	return (
		<>
			<Section title={text.scanTitle} focusOnMount>
				<p className="hint">{text.scanIntro}</p>
				<div className="two-factor-scan">
					<QrCode value={totpUri} label={text.qrLabel} />
					<div className="stack">
						<p>{text.typeInstead}</p>
						<div className="key">
							<span className="mono">{grouped}</span>
							<CopyButton text={secret} label={text.copySecret} />
						</div>
						<a href={totpUri}>{text.openApp}</a>
					</div>
				</div>
			</Section>
			<Section title={text.confirmTitle}>
				<form className="stack" onSubmit={submit}>
					<FormAlert error={error} own={CONFIRM_ERRORS} />
					<label>
						{text.code}
						<input
							name="code"
							required
							autoComplete="one-time-code"
							inputMode="numeric"
							maxLength={9}
							spellCheck={false}
							aria-describedby={`${id}-code`}
						/>
						<span id={`${id}-code`} className="hint">
							{text.codeHint}
						</span>
					</label>
					<div className="actions">
						<button type="submit" className="btn primary" disabled={pending}>
							{pending ? text.confirming : text.confirm}
						</button>
					</div>
				</form>
			</Section>
		</>
	);
}
