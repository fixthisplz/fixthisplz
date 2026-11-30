import { useMutation, useQuery } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Link, useLocation } from "react-router";
import type { SignInAnswer } from "../../shared/account.js";
import { api } from "../api.js";
import { Done } from "../Done.js";
import { FormAlert } from "../FormAlert.js";
import { messages } from "../messages.js";
import { PublicScreen } from "../PublicScreen.js";
import { queryKeys } from "../query-client.js";
import { LINK_REQUEST_PATHS, useSessionActions } from "../session.js";
import { TwoFactorStep } from "../TwoFactorStep.js";

/** What `ResetPasswordPage` leaves in the location's state once the password changed. */
export interface SignInState {
	passwordReset?: boolean;
}

/** The sign-in page, moving to the code step for an account with two-factor (spec §6.2). */
export function SignInPage() {
	const { signedInAs } = useSessionActions();
	const [codeStep, setCodeStep] = useState(false);
	const passwordReset = (useLocation().state as SignInState | null)?.passwordReset === true;
	const options = useQuery({
		queryKey: queryKeys.signInOptions,
		queryFn: () => api.get<{ emailLinks: boolean }>("/sign-in/options"),
	});
	const signIn = useMutation({
		mutationFn: (body: { email: string; password: string }) => api.post<SignInAnswer>("/sign-in", body),
		// The routing guard then leaves this page for the app.
		onSuccess: (answer) => (answer.twoFactor === true ? setCodeStep(true) : signedInAs(answer)),
	});

	function submit(event: FormEvent<HTMLFormElement>): void {
		event.preventDefault();
		const form = new FormData(event.currentTarget);
		signIn.mutate({ email: String(form.get("email")), password: String(form.get("password")) });
	}

	if (codeStep) {
		return (
			<PublicScreen title={messages.twoFactorStep.title}>
				<TwoFactorStep
					onSignedIn={signedInAs}
					onRestart={() => {
						signIn.reset();
						setCodeStep(false);
					}}
				/>
			</PublicScreen>
		);
	}
	return (
		<PublicScreen title={messages.signIn.title}>
			<form onSubmit={submit}>
				<Done message={passwordReset ? messages.signIn.passwordReset : null} />
				<FormAlert error={signIn.error} />
				<label>
					{messages.fields.email}
					<input name="email" type="email" autoComplete="username" required />
				</label>
				<label>
					{messages.fields.password}
					<input name="password" type="password" autoComplete="current-password" required />
				</label>
				<button className="btn primary" type="submit" disabled={signIn.isPending}>
					{signIn.isPending ? messages.signIn.pending : messages.signIn.submit}
				</button>
				{options.data?.emailLinks ? (
					<p className="alt alt-links">
						<Link to={LINK_REQUEST_PATHS.passwordReset}>{messages.signIn.forgot}</Link>
						<Link to={LINK_REQUEST_PATHS.signInLink}>{messages.signIn.emailLink}</Link>
					</p>
				) : null}
				<p className="alt">{messages.signIn.noAccount}</p>
			</form>
		</PublicScreen>
	);
}
