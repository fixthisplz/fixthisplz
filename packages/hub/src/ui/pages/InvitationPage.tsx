import { useMutation, useQuery } from "@tanstack/react-query";
import type { FormEvent } from "react";
import { Link, useParams } from "react-router";
import type { Me } from "../../shared/account.js";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "../../shared/passwords.js";
import type { InvitationPreview } from "../../shared/team.js";
import { api } from "../api.js";
import { messages } from "../messages.js";
import { PublicScreen } from "../PublicScreen.js";
import { queryKeys } from "../query-client.js";
import { invitationLinkProblem } from "../team.js";

const text = messages.invitation;

/** Spec §6.4: the invited person sees the e-mail, sets their name and password, and lands in the app signed in. */
export function InvitationPage() {
	const token = useParams().token ?? "";
	const path = `/invitations/accept/${encodeURIComponent(token)}`;
	const preview = useQuery({ queryKey: queryKeys.invitation(token), queryFn: () => api.get<InvitationPreview>(path) });
	const accept = useMutation({
		mutationFn: (body: { name: string; password: string }) => api.post<Me>(path, body),
		// A fresh load of the app: nothing cached for someone signed in before in this browser survives the new session.
		onSuccess: () => window.location.replace("/"),
	});

	function submit(event: FormEvent<HTMLFormElement>): void {
		event.preventDefault();
		const form = new FormData(event.currentTarget);
		accept.mutate({ name: String(form.get("name")), password: String(form.get("password")) });
	}

	if (preview.isError) {
		return (
			<PublicScreen title={text.title}>
				<p className="alert" role="alert">
					{invitationLinkProblem(preview.error)}
				</p>
				<p className="alt">
					<Link to="/sign-in">{text.signIn}</Link>
				</p>
			</PublicScreen>
		);
	}
	if (preview.isPending) {
		return (
			<PublicScreen title={text.title}>
				<p className="muted" role="status">
					{messages.loading}
				</p>
			</PublicScreen>
		);
	}

	const { email, role, invitedBy } = preview.data;
	return (
		<PublicScreen title={text.title}>
			<form onSubmit={submit} aria-describedby="invitation-intro">
				<p id="invitation-intro" className="alt">
					{text.intro(invitedBy, text.roles[role])}
				</p>
				<div role="alert">{accept.error ? <p className="alert">{invitationLinkProblem(accept.error)}</p> : null}</div>
				<label>
					{messages.fields.email}
					{/* Read-only, and there for password managers to save the new account under it. */}
					<input name="email" type="email" autoComplete="username" readOnly value={email} />
				</label>
				<label>
					{messages.fields.name}
					<input name="name" autoComplete="name" required maxLength={100} />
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
						aria-describedby="invitation-password-hint"
					/>
					<span id="invitation-password-hint" className="hint">
						{messages.fields.passwordHint}
					</span>
				</label>
				<button className="btn primary" type="submit" disabled={accept.isPending || accept.isSuccess}>
					{accept.isPending || accept.isSuccess ? text.pending : text.submit}
				</button>
			</form>
		</PublicScreen>
	);
}
