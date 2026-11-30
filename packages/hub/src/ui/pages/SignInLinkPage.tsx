import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import type { SignInAnswer } from "../../shared/account.js";
import { ApiError, api } from "../api.js";
import { FormAlert } from "../FormAlert.js";
import { messages } from "../messages.js";
import { PublicScreen } from "../PublicScreen.js";
import { LINK_REQUEST_PATHS } from "../session.js";
import { TwoFactorStep } from "../TwoFactorStep.js";

const text = messages.signInLink;

/**
 * The page of a sign-in link: the token is used only when its button is clicked, so a mail scanner opening the link
 * does not use it up; then the code step for an account with two-factor (spec §6.2), and a fresh load of the app, as
 * after accepting an invitation.
 */
export function SignInLinkPage() {
	const token = useParams().token ?? "";
	const navigate = useNavigate();
	const [codeStep, setCodeStep] = useState(false);
	const enterApp = () => window.location.replace("/inbox");
	const verify = useMutation({
		mutationFn: () => api.post<SignInAnswer>("/sign-in/link/verify", { token }),
		onSuccess: (answer) => (answer.twoFactor === true ? setCodeStep(true) : enterApp()),
	});
	const linkInvalid = verify.error instanceof ApiError && verify.error.code === "hub_link_invalid";

	if (codeStep) {
		return (
			<PublicScreen title={messages.twoFactorStep.title}>
				<TwoFactorStep onSignedIn={enterApp} onRestart={() => navigate("/sign-in")} />
			</PublicScreen>
		);
	}
	return (
		<PublicScreen title={text.title}>
			<p className="alt">{text.intro}</p>
			<FormAlert error={verify.error} />
			<button
				className="btn primary"
				type="button"
				onClick={() => verify.mutate()}
				disabled={verify.isPending || verify.isSuccess}
			>
				{verify.isPending || verify.isSuccess ? text.pending : text.submit}
			</button>
			<p className="alt">
				{linkInvalid ? (
					<Link to={LINK_REQUEST_PATHS.signInLink}>{messages.linkRequest.askAgain}</Link>
				) : (
					<Link to="/sign-in">{messages.linkRequest.back}</Link>
				)}
			</p>
		</PublicScreen>
	);
}
