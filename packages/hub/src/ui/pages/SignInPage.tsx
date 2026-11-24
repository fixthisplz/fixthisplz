import { useMutation } from "@tanstack/react-query";
import type { FormEvent } from "react";
import type { Me } from "../../shared/account.js";
import { api } from "../api.js";
import { FormAlert } from "../FormAlert.js";
import { messages } from "../messages.js";
import { PublicScreen } from "../PublicScreen.js";
import { useSessionActions } from "../session.js";

export function SignInPage() {
	const { signedInAs } = useSessionActions();
	const signIn = useMutation({
		mutationFn: (body: { email: string; password: string }) => api.post<Me>("/sign-in", body),
		// The routing guard then leaves this page for the app.
		onSuccess: signedInAs,
	});

	function submit(event: FormEvent<HTMLFormElement>): void {
		event.preventDefault();
		const form = new FormData(event.currentTarget);
		signIn.mutate({ email: String(form.get("email")), password: String(form.get("password")) });
	}

	return (
		<PublicScreen title={messages.signIn.title}>
			<form onSubmit={submit}>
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
				<p className="alt">{messages.signIn.noAccount}</p>
			</form>
		</PublicScreen>
	);
}
