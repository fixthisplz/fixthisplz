import { useMutation } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "../../shared/passwords.js";
import { ApiError, api } from "../api.js";
import { FormAlert } from "../FormAlert.js";
import { messages } from "../messages.js";
import { PublicScreen } from "../PublicScreen.js";
import { LINK_REQUEST_PATHS } from "../session.js";
import type { SignInState } from "./SignInPage.js";

const text = messages.resetPassword;

/** The page of a password reset link: the new password twice, then the sign-in page with a success line. */
export function ResetPasswordPage() {
	const token = useParams().token ?? "";
	const navigate = useNavigate();
	const [mismatch, setMismatch] = useState(false);
	const reset = useMutation({
		mutationFn: (password: string) => api.post("/password/reset", { token, password }),
		onSuccess: () => navigate("/sign-in", { replace: true, state: { passwordReset: true } satisfies SignInState }),
	});
	const linkInvalid = reset.error instanceof ApiError && reset.error.code === "hub_link_invalid";

	function submit(event: FormEvent<HTMLFormElement>): void {
		event.preventDefault();
		const form = new FormData(event.currentTarget);
		const password = String(form.get("password"));
		const differ = password !== String(form.get("confirm"));
		setMismatch(differ);
		if (!differ) reset.mutate(password);
	}

	const passwordField = (name: string, label: string) => (
		<label>
			{label}
			<input
				name={name}
				type="password"
				autoComplete="new-password"
				required
				minLength={MIN_PASSWORD_LENGTH}
				maxLength={MAX_PASSWORD_LENGTH}
				aria-describedby="reset-password-hint"
			/>
		</label>
	);

	return (
		<PublicScreen title={text.title}>
			<form onSubmit={submit} aria-describedby="reset-password-intro">
				<p id="reset-password-intro" className="alt">
					{text.intro}
				</p>
				<FormAlert error={mismatch ? null : reset.error} />
				{mismatch ? (
					<p className="alert" role="alert">
						{text.mismatch}
					</p>
				) : null}
				{passwordField("password", text.newPassword)}
				<span id="reset-password-hint" className="hint">
					{messages.fields.passwordHint}
				</span>
				{passwordField("confirm", text.confirm)}
				<button className="btn primary" type="submit" disabled={reset.isPending || reset.isSuccess}>
					{reset.isPending || reset.isSuccess ? text.pending : text.submit}
				</button>
				<p className="alt">
					{linkInvalid ? (
						<Link to={LINK_REQUEST_PATHS.passwordReset}>{messages.linkRequest.askAgain}</Link>
					) : (
						<Link to="/sign-in">{messages.linkRequest.back}</Link>
					)}
				</p>
			</form>
		</PublicScreen>
	);
}
