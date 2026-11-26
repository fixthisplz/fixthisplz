import { useMutation } from "@tanstack/react-query";
import type { FormEvent } from "react";
import { Link } from "react-router";
import type { LinkKind } from "../../shared/email-links.js";
import { api } from "../api.js";
import { Done } from "../Done.js";
import { FormAlert } from "../FormAlert.js";
import { messages } from "../messages.js";
import { PublicScreen } from "../PublicScreen.js";

const text = messages.linkRequest;
const ENDPOINTS: Record<LinkKind, string> = { passwordReset: "/password/forgot", signInLink: "/sign-in/link" };

/**
 * "Forgot your password?" and "E-mail me a sign-in link" (spec §6.2): the address, then the same line whether an
 * account uses it or not.
 */
export function LinkRequestPage({ kind }: { kind: LinkKind }) {
	const ask = useMutation({ mutationFn: (email: string) => api.post(ENDPOINTS[kind], { email }) });

	function submit(event: FormEvent<HTMLFormElement>): void {
		event.preventDefault();
		ask.mutate(String(new FormData(event.currentTarget).get("email")));
	}

	return (
		<PublicScreen title={text[kind].title}>
			<form onSubmit={submit} aria-describedby="link-request-intro">
				<p id="link-request-intro" className="alt">
					{text[kind].intro}
				</p>
				<Done message={ask.isSuccess ? text.sent : null} />
				<FormAlert error={ask.error} />
				<label>
					{messages.fields.email}
					<input name="email" type="email" autoComplete="username" required />
				</label>
				<button className="btn primary" type="submit" disabled={ask.isPending}>
					{ask.isPending ? text.pending : text.submit}
				</button>
				<p className="alt">
					<Link to="/sign-in">{text.back}</Link>
				</p>
			</form>
		</PublicScreen>
	);
}
