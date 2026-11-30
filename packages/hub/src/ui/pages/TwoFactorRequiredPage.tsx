import { useMutation } from "@tanstack/react-query";
import { api } from "../api.js";
import { FormAlert } from "../FormAlert.js";
import { messages } from "../messages.js";
import { useSessionActions } from "../session.js";
import { TwoFactorSetup } from "../TwoFactorSetup.js";

const text = messages.twoFactor;

/**
 * The full-screen page of an admin the hub holds until they use two-factor (spec §6.2, §9): why, the setup, and Sign
 * out. The routing guard shows it in place of every page; once the codes are saved, the dashboard follows.
 */
export function TwoFactorRequiredPage() {
	const { signedInAs, signedOut } = useSessionActions();
	const signOut = useMutation({ mutationFn: () => api.post("/sign-out"), onSuccess: signedOut });
	return (
		<div className="held">
			<title>{`${text.requiredTitle} · ${messages.titleSuffix}`}</title>
			<main className="held-main">
				<h1>{text.requiredTitle}</h1>
				<p className="pane-intro">{text.requiredIntro}</p>
				<TwoFactorSetup onDone={signedInAs} />
				<FormAlert error={signOut.error} />
				<div className="actions">
					<button type="button" className="btn" disabled={signOut.isPending} onClick={() => signOut.mutate()}>
						{text.signOut}
					</button>
				</div>
			</main>
		</div>
	);
}
