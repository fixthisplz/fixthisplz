import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useId } from "react";
import type { Me, SessionInfo } from "../../shared/account.js";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "../../shared/passwords.js";
import { api } from "../api.js";
import { FormAlert } from "../FormAlert.js";
import { describeDevice, formatDateTime } from "../format.js";
import { errorMessage, messages } from "../messages.js";
import { queryKeys } from "../query-client.js";
import { Screen } from "../Screen.js";
import { useMe, useSessionActions } from "../session.js";

const text = messages.profile;

/** Spec §9: name, password, sign-in sessions. Two-factor, notifications and API keys come in later steps. */
export function ProfilePage() {
	return (
		<Screen title={text.title}>
			<div className="profile">
				<NameSection />
				<PasswordSection />
				<SessionsSection />
			</div>
		</Screen>
	);
}

/** A success line, announced politely; nothing until there is one. */
function Done({ message }: { message: string | null }) {
	return <div role="status">{message ? <p className="done">{message}</p> : null}</div>;
}

function NameSection() {
	const me = useMe();
	const { signedInAs } = useSessionActions();
	const id = useId();
	const save = useMutation({
		mutationFn: (name: string) => api.patch<Me>("/me", { name }),
		onSuccess: signedInAs,
	});

	function submit(event: FormEvent<HTMLFormElement>): void {
		event.preventDefault();
		save.mutate(String(new FormData(event.currentTarget).get("name")));
	}

	return (
		<section aria-labelledby={`${id}-heading`}>
			<h2 id={`${id}-heading`}>{text.nameHeading}</h2>
			<p className="muted">{text.nameIntro}</p>
			<form className="stack" onSubmit={submit}>
				<FormAlert error={save.error} />
				<label>
					{messages.fields.name}
					<input name="name" autoComplete="name" required maxLength={100} defaultValue={me.user.name} />
				</label>
				<div className="actions">
					<button className="btn primary" type="submit" disabled={save.isPending}>
						{save.isPending ? text.saving : text.saveName}
					</button>
					<Done message={save.isSuccess ? text.nameSaved : null} />
				</div>
			</form>
		</section>
	);
}

function PasswordSection() {
	const me = useMe();
	const client = useQueryClient();
	const { signedInAs } = useSessionActions();
	const id = useId();
	const change = useMutation({
		mutationFn: (body: { currentPassword: string; newPassword: string }) => api.post<Me>("/me/password", body),
		onSuccess: (me) => {
			// The hub answers this browser's new session: its CSRF token replaces the old one.
			signedInAs(me);
			void client.invalidateQueries({ queryKey: queryKeys.sessions });
		},
	});

	function submit(event: FormEvent<HTMLFormElement>): void {
		event.preventDefault();
		const form = event.currentTarget;
		const fields = new FormData(form);
		change.mutate(
			{ currentPassword: String(fields.get("currentPassword")), newPassword: String(fields.get("newPassword")) },
			{ onSuccess: () => form.reset() },
		);
	}

	return (
		<section aria-labelledby={`${id}-heading`}>
			<h2 id={`${id}-heading`}>{text.passwordHeading}</h2>
			<p className="warning" id={`${id}-warning`}>
				{text.passwordWarning}
			</p>
			<form className="stack" onSubmit={submit} aria-describedby={`${id}-warning`}>
				<FormAlert error={change.error} />
				{/* Lets password managers file the new password under the right account. */}
				<input type="hidden" name="username" autoComplete="username" value={me.user.email} />
				<label>
					{text.currentPassword}
					<input
						name="currentPassword"
						type="password"
						autoComplete="current-password"
						required
						maxLength={MAX_PASSWORD_LENGTH}
					/>
				</label>
				<label>
					{text.newPassword}
					<input
						name="newPassword"
						type="password"
						autoComplete="new-password"
						required
						minLength={MIN_PASSWORD_LENGTH}
						maxLength={MAX_PASSWORD_LENGTH}
						aria-describedby={`${id}-hint`}
					/>
					<span id={`${id}-hint`} className="hint">
						{messages.fields.passwordHint}
					</span>
				</label>
				<div className="actions">
					<button className="btn primary" type="submit" disabled={change.isPending}>
						{change.isPending ? text.saving : text.changePassword}
					</button>
					<Done message={change.isSuccess ? text.passwordChanged : null} />
				</div>
			</form>
		</section>
	);
}

function SessionsSection() {
	const client = useQueryClient();
	const id = useId();
	const sessions = useQuery({
		queryKey: queryKeys.sessions,
		queryFn: () => api.get<{ sessions: SessionInfo[] }>("/me/sessions"),
		select: (answer) => answer.sessions,
	});
	const revoke = useMutation({
		mutationFn: (sessionId: string) => api.delete(`/me/sessions/${encodeURIComponent(sessionId)}`),
		onSettled: () => client.invalidateQueries({ queryKey: queryKeys.sessions }),
	});

	return (
		<section aria-labelledby={`${id}-heading`}>
			<h2 id={`${id}-heading`}>{text.sessionsHeading}</h2>
			<p className="muted">{text.sessionsIntro}</p>
			<FormAlert error={revoke.error} />
			<Done message={revoke.isSuccess ? text.sessionEnded : null} />
			{sessions.isPending ? <p className="muted">{messages.loading}</p> : null}
			{sessions.isError ? <p className="alert">{errorMessage(sessions.error)}</p> : null}
			{sessions.data ? (
				<div className="table-wrap">
					<table>
						<thead>
							<tr>
								<th scope="col">{text.device}</th>
								<th scope="col">{text.signedInAt}</th>
								<th scope="col">{text.lastActive}</th>
								<th scope="col">
									<span className="sr">{text.revoke}</span>
								</th>
							</tr>
						</thead>
						<tbody>
							{sessions.data.map((session) => {
								const device = describeDevice(session.userAgent);
								return (
									<tr key={session.id}>
										<td>
											<span title={session.userAgent ?? undefined}>{device}</span>
											{session.current ? <span className="tag">{text.thisBrowser}</span> : null}
										</td>
										<td>{formatDateTime(session.createdAt)}</td>
										<td>{formatDateTime(session.lastActiveAt)}</td>
										<td className="end">
											{session.current ? null : (
												<button
													type="button"
													className="btn"
													aria-label={text.revokeLabel(device)}
													disabled={revoke.isPending && revoke.variables === session.id}
													onClick={() => revoke.mutate(session.id)}
												>
													{text.revoke}
												</button>
											)}
										</td>
									</tr>
								);
							})}
						</tbody>
					</table>
				</div>
			) : null}
		</section>
	);
}
