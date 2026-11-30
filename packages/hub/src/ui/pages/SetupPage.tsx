import { useMutation } from "@tanstack/react-query";
import type { FormEvent } from "react";
import type { Me } from "../../shared/account.js";
import type { Language } from "../../shared/languages.js";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "../../shared/passwords.js";
import { api } from "../api.js";
import { FormAlert } from "../FormAlert.js";
import { messages } from "../messages.js";
import { PublicScreen } from "../PublicScreen.js";
import { useSessionActions } from "../session.js";

interface SetupBody {
	code: string;
	name: string;
	email: string;
	password: string;
	/** The language this page is shown in, which becomes the hub's default (spec §6.1). */
	language: Language;
}

export function SetupPage() {
	const { signedInAs } = useSessionActions();
	const setup = useMutation({
		mutationFn: (body: SetupBody) => api.post<Me>("/setup", body),
		// The new admin is signed in: the routing guard leaves this page for the app.
		onSuccess: signedInAs,
	});

	function submit(event: FormEvent<HTMLFormElement>): void {
		event.preventDefault();
		const form = new FormData(event.currentTarget);
		const field = (name: Exclude<keyof SetupBody, "language">) => String(form.get(name));
		setup.mutate({
			code: field("code").trim(),
			name: field("name"),
			email: field("email"),
			password: field("password"),
			language: messages.locale,
		});
	}

	return (
		<PublicScreen title={messages.setup.title}>
			<form onSubmit={submit} aria-describedby="setup-intro">
				<p id="setup-intro" className="alt">
					{messages.setup.intro}
				</p>
				<FormAlert error={setup.error} />
				<label>
					{messages.setup.code}
					<input
						name="code"
						autoComplete="off"
						spellCheck={false}
						className="mono"
						required
						aria-describedby="setup-code-hint"
					/>
					<span id="setup-code-hint" className="hint">
						{messages.setup.codeHint}
					</span>
				</label>
				<label>
					{messages.fields.name}
					<input name="name" autoComplete="name" required maxLength={100} />
				</label>
				<label>
					{messages.fields.email}
					<input name="email" type="email" autoComplete="username" required />
				</label>
				<label>
					{messages.fields.password}
					<input
						name="password"
						type="password"
						autoComplete="new-password"
						required
						minLength={MIN_PASSWORD_LENGTH}
						maxLength={MAX_PASSWORD_LENGTH}
						aria-describedby="setup-password-hint"
					/>
					<span id="setup-password-hint" className="hint">
						{messages.fields.passwordHint}
					</span>
				</label>
				<button className="btn primary" type="submit" disabled={setup.isPending}>
					{setup.isPending ? messages.setup.pending : messages.setup.submit}
				</button>
			</form>
		</PublicScreen>
	);
}
