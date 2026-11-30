import { useMutation } from "@tanstack/react-query";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { Me } from "../shared/account.js";
import { type ApiError, api } from "./api.js";
import { FormAlert } from "./FormAlert.js";
import { messages } from "./messages.js";

const text = messages.twoFactorStep;

// The code step's lockout: its real time left, from the hub's `Retry-After`.
const OWN_ERRORS = {
	hub_sign_in_locked: (error: ApiError) =>
		error.retryAfterSeconds === null ? undefined : text.locked(Math.ceil(error.retryAfterSeconds / 60)),
};

/**
 * The second step of signing in (spec §6.2), after a right password or sign-in link answered `{ twoFactor: true }`:
 * a code from the app, or *Use a recovery code instead*; `onSignedIn` gets the hub's `Me`, `onRestart` goes back to
 * the first step (the challenge may have expired). After a recovery code it first says how many are left, with
 * *Continue*.
 */
export function TwoFactorStep({ onSignedIn, onRestart }: { onSignedIn: (me: Me) => void; onRestart: () => void }) {
	const [recovery, setRecovery] = useState(false);
	const [signedIn, setSignedIn] = useState<{ me: Me; codesLeft: number } | null>(null);
	const field = useRef<HTMLInputElement>(null);
	const continueButton = useRef<HTMLButtonElement>(null);
	const check = useMutation({
		mutationFn: (body: { code: string } | { recoveryCode: string }) =>
			api.post<Me & { recoveryCodesLeft?: number }>("/sign-in/two-factor", body),
		onSuccess: ({ recoveryCodesLeft, ...me }) => {
			if (recoveryCodesLeft === undefined) return onSignedIn(me);
			flushSync(() => setSignedIn({ me, codesLeft: recoveryCodesLeft }));
			continueButton.current?.focus();
		},
	});

	// The page moved to this step: the field to type in comes into focus, as after switching the kind of code.
	useEffect(() => {
		field.current?.focus();
	}, []);
	const switchKind = () => {
		flushSync(() => setRecovery(!recovery));
		field.current?.focus();
	};

	function submit(event: FormEvent<HTMLFormElement>): void {
		event.preventDefault();
		const typed = String(new FormData(event.currentTarget).get("code")).trim();
		check.mutate(recovery ? { recoveryCode: typed } : { code: typed.replace(/\s/g, "") });
	}

	if (signedIn) {
		// A form, as the code step was, so the page spaces it the same.
		return (
			<form
				onSubmit={(event) => {
					event.preventDefault();
					onSignedIn(signedIn.me);
				}}
			>
				<p className="alt">{text.codesLeft(signedIn.codesLeft)}</p>
				<button ref={continueButton} className="btn primary" type="submit">
					{text.continue}
				</button>
			</form>
		);
	}

	return (
		<form onSubmit={submit}>
			<p className="alt">{recovery ? text.recoveryIntro : text.intro}</p>
			<FormAlert error={check.error} own={OWN_ERRORS} />
			<label key={recovery ? "recovery" : "code"}>
				{recovery ? text.recoveryCode : text.code}
				<input
					ref={field}
					name="code"
					required
					autoComplete={recovery ? "off" : "one-time-code"}
					inputMode={recovery ? "text" : "numeric"}
					spellCheck={false}
					maxLength={20}
				/>
			</label>
			<button className="btn primary" type="submit" disabled={check.isPending}>
				{check.isPending ? text.pending : text.submit}
			</button>
			<p className="alt alt-links">
				<button type="button" className="text-button" onClick={switchKind}>
					{recovery ? text.useCode : text.useRecovery}
				</button>
				<button type="button" className="text-button" onClick={onRestart}>
					{text.restart}
				</button>
			</p>
		</form>
	);
}
