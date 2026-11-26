import { useMutation } from "@tanstack/react-query";
import { Link, useParams } from "react-router";
import { ApiError, api } from "../api.js";
import { FormAlert } from "../FormAlert.js";
import { messages } from "../messages.js";
import { PublicScreen } from "../PublicScreen.js";
import { LINK_REQUEST_PATHS } from "../session.js";

const text = messages.signInLink;

/**
 * The page of a sign-in link: the token is used only when its button is clicked, so a mail scanner opening the link
 * does not use it up; then a fresh load of the app, as after accepting an invitation.
 */
export function SignInLinkPage() {
	const token = useParams().token ?? "";
	const verify = useMutation({
		mutationFn: () => api.post("/sign-in/link/verify", { token }),
		onSuccess: () => window.location.replace("/inbox"),
	});
	const linkInvalid = verify.error instanceof ApiError && verify.error.code === "hub_link_invalid";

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
