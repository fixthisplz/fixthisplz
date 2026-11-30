import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useId } from "react";
import { Navigate, useParams } from "react-router";
import type { Me, SessionInfo } from "../../shared/account.js";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "../../shared/passwords.js";
import { api } from "../api.js";
import { Done } from "../Done.js";
import { FormAlert } from "../FormAlert.js";
import { describeDevice, formatDateTime } from "../format.js";
import { errorMessage, messages } from "../messages.js";
import { queryKeys } from "../query-client.js";
import { Screen } from "../Screen.js";
import { Section } from "../Section.js";
import { SectionsLayout } from "../SectionsLayout.js";
import { useMe, useSessionActions } from "../session.js";
import { ApiKeysTopic } from "./profile/ApiKeysTopic.js";
import { LanguageForm } from "./profile/LanguageForm.js";
import { NotificationsTopic } from "./profile/NotificationsTopic.js";
import { TwoFactorTopic } from "./profile/TwoFactorTopic.js";

const text = messages.profile;

// Spec §9, one route each under `/profile/`.
const topics = [
	{ path: "account", label: text.topics.account, Pane: AccountTopic },
	{ path: "password", label: text.topics.password, Pane: PasswordTopic },
	{ path: "two-factor", label: text.topics.twoFactor, Pane: TwoFactorTopic },
	{ path: "sessions", label: text.topics.sessions, Pane: SessionsTopic },
	{ path: "keys", label: text.topics.keys, Pane: ApiKeysTopic },
	{ path: "notifications", label: text.topics.notifications, Pane: NotificationsTopic },
] as const;
const links = topics.map(({ path, label }) => ({ to: `/profile/${path}`, label }));

/** The profile, its topics in a second sidebar (`/profile/:topic`); `/profile`, or an unknown topic, leads to the first. */
export function ProfilePage() {
	const params = useParams();
	const current = topics.find(({ path }) => path === params.topic);
	if (!current) return <Navigate to={`/profile/${topics[0].path}`} replace />;
	return (
		<Screen title={text.title} documentTitle={`${current.label} · ${text.title}`} className="screen flush">
			<SectionsLayout label={text.topicsLabel} links={links}>
				<div className="pane-head">
					<h2>{current.label}</h2>
				</div>
				<current.Pane />
			</SectionsLayout>
		</Screen>
	);
}

function AccountTopic() {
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
		<>
			{/* A section of its own, so the language below stands apart (`.pane section`). */}
			<section>
				<form className="stack" onSubmit={submit}>
					<FormAlert error={save.error} />
					<label>
						{messages.fields.name}
						<input
							name="name"
							autoComplete="name"
							required
							maxLength={100}
							defaultValue={me.user.name}
							aria-describedby={`${id}-name-hint`}
						/>
						<span id={`${id}-name-hint`} className="hint">
							{text.nameHint}
						</span>
					</label>
					<label>
						{messages.fields.email}
						<input type="email" readOnly value={me.user.email} aria-describedby={`${id}-email-hint`} />
						<span id={`${id}-email-hint`} className="hint">
							{text.emailHint}
						</span>
					</label>
					<div className="actions">
						<button className="btn primary" type="submit" disabled={save.isPending}>
							{save.isPending ? text.saving : text.saveName}
						</button>
						<Done message={save.isSuccess ? text.nameSaved : null} />
					</div>
				</form>
			</section>
			<Section title={text.language}>
				<LanguageForm choice={me.user.languageChoice} />
			</Section>
		</>
	);
}

function PasswordTopic() {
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
		<>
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
		</>
	);
}

function SessionsTopic() {
	const client = useQueryClient();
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
		<>
			<p className="pane-intro">{text.sessionsIntro}</p>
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
		</>
	);
}
