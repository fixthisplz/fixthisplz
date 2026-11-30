import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, type ReactNode, useRef, useState } from "react";
import { Navigate } from "react-router";
import type { Assignment, Invitation, InvitationLink, TeamUser } from "../../shared/team.js";
import { AccessForm } from "../AccessForm.js";
import { api } from "../api.js";
import { CopyButton } from "../CopyButton.js";
import { CancelButton, Dialog } from "../Dialog.js";
import { Done } from "../Done.js";
import { FormAlert } from "../FormAlert.js";
import { errorMessage, messages } from "../messages.js";
import { Person } from "../Person.js";
import { useProjects } from "../project-queries.js";
import { queryKeys } from "../query-client.js";
import { Section } from "../Section.js";
import { SettingsScreen } from "../SettingsScreen.js";
import { useMe } from "../session.js";
import { accessLines, assignmentOf, draftFor, expiryText } from "../team.js";
import { useInvitations, useTeam } from "../team-queries.js";

const text = messages.team;

type Opened =
	| { kind: "invite" }
	| { kind: "edit"; person: TeamUser }
	| { kind: "remove"; person: TeamUser }
	| { kind: "twoFactor"; person: TeamUser }
	| { kind: "link"; answer: InvitationLink };

/** Spec §6.3, §6.4, §9: the people of the hub, their role and access, and the pending invitations (admin). */
export function TeamPage() {
	const me = useMe();
	if (me.user.role !== "admin") return <Navigate to="/settings/preferences" replace />;
	return <Team />;
}

function Team() {
	const [opened, setOpened] = useState<Opened | null>(null);
	const [done, setDone] = useState<string | null>(null);
	const inviteButton = useRef<HTMLButtonElement>(null);
	const projects = useProjects();
	const projectNames = new Map(projects.data?.map((project) => [project.id, project.name]));
	const close = () => setOpened(null);
	// A row's button can disappear with the action (deleted person, cancelled invitation): the focus comes here,
	// once the dialog has closed and given the focus back to that button.
	const finished = (message: string) => {
		setDone(message);
		setTimeout(() => inviteButton.current?.focus());
	};

	return (
		<SettingsScreen pageTitle={text.title}>
			<div className="pane-head">
				<h2>{text.title}</h2>
				<button ref={inviteButton} type="button" className="btn primary" onClick={() => setOpened({ kind: "invite" })}>
					{text.invite}
				</button>
			</div>
			<p className="pane-intro">{text.intro}</p>
			<Done message={done} />
			<People projectNames={projectNames} onOpen={setOpened} />
			<Invitations
				projectNames={projectNames}
				onLink={(answer) => setOpened({ kind: "link", answer })}
				onCancelled={finished}
			/>
			{opened?.kind === "invite" ? (
				<InviteDialog onClose={close} onCreated={(answer) => setOpened({ kind: "link", answer })} />
			) : null}
			{opened?.kind === "edit" ? (
				<EditDialog
					person={opened.person}
					onTwoFactor={() => setOpened({ kind: "twoFactor", person: opened.person })}
					onClose={close}
					onSaved={() => {
						close();
						setDone(text.saved);
					}}
				/>
			) : null}
			{opened?.kind === "remove" ? (
				<RemoveDialog
					person={opened.person}
					onClose={close}
					onRemoved={() => {
						close();
						finished(text.removedDone(opened.person.name));
					}}
				/>
			) : null}
			{opened?.kind === "twoFactor" ? (
				<TwoFactorResetDialog
					person={opened.person}
					onClose={close}
					onReset={() => {
						close();
						setDone(text.twoFactorTurnedOff(opened.person.name));
					}}
				/>
			) : null}
			{opened?.kind === "link" ? <LinkDialog answer={opened.answer} onClose={close} /> : null}
		</SettingsScreen>
	);
}

function AccessCell({ lines }: { lines: string[] }) {
	return (
		<ul className="access-lines">
			{lines.map((line) => (
				<li key={line}>{line}</li>
			))}
		</ul>
	);
}

function People({ projectNames, onOpen }: { projectNames: Map<number, string>; onOpen: (opened: Opened) => void }) {
	const me = useMe();
	const team = useTeam();

	return (
		<Section title={text.peopleHeading}>
			{team.isPending ? <p className="muted">{messages.loading}</p> : null}
			{team.isError ? <p className="alert">{errorMessage(team.error)}</p> : null}
			{team.data ? (
				<div className="table-wrap">
					<table className="team">
						<thead>
							<tr>
								<th scope="col">{text.person}</th>
								<th scope="col">{text.role}</th>
								<th scope="col">{text.access}</th>
								<td />
							</tr>
						</thead>
						<tbody>
							{team.data.map((person) => (
								<tr key={person.id}>
									<td>
										<Person
											name={person.name}
											email={person.email}
											tags={
												<>
													{person.id === me.user.id ? <span className="tag">{text.you}</span> : null}
													{person.twoFactor ? <span className="tag">{text.twoFactorTag}</span> : null}
												</>
											}
										/>
									</td>
									<td>
										<span className={`role ${person.role}`}>{text.roles[person.role]}</span>
									</td>
									<td>
										<AccessCell lines={accessLines(person.role, person.access, projectNames)} />
									</td>
									<td className="end">
										{/* Not on one's own row: an admin changing their own role would lose this page mid-way, and the hub
										refuses to delete one's own account. */}
										{person.id === me.user.id ? null : (
											<span className="row-actions">
												<button
													type="button"
													className="btn"
													aria-label={text.editLabel(person.name)}
													onClick={() => onOpen({ kind: "edit", person })}
												>
													{text.edit}
												</button>
												<button
													type="button"
													className="btn danger"
													aria-label={text.removeLabel(person.name)}
													onClick={() => onOpen({ kind: "remove", person })}
												>
													{text.remove}
												</button>
											</span>
										)}
									</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			) : null}
		</Section>
	);
}

function Invitations({
	projectNames,
	onLink,
	onCancelled,
}: {
	projectNames: Map<number, string>;
	onLink: (answer: InvitationLink) => void;
	onCancelled: (message: string) => void;
}) {
	const client = useQueryClient();
	const invitations = useInvitations();
	const reload = () => client.invalidateQueries({ queryKey: queryKeys.invitations });
	const resend = useMutation({
		mutationFn: (id: number) => api.post<InvitationLink>(`/invitations/${id}/resend`),
		onSuccess: (answer) => {
			void reload();
			onLink(answer);
		},
	});
	const cancel = useMutation({
		mutationFn: (id: number) => api.delete(`/invitations/${id}`),
		onSuccess: async () => {
			await reload();
			onCancelled(text.invitationCancelled);
		},
	});
	const now = new Date();
	const busy = (invitation: Invitation) =>
		(resend.isPending && resend.variables === invitation.id) ||
		(cancel.isPending && cancel.variables === invitation.id);

	return (
		<Section title={text.invitationsHeading}>
			{invitations.isPending ? <p className="muted">{messages.loading}</p> : null}
			{invitations.isError ? <p className="alert">{errorMessage(invitations.error)}</p> : null}
			<FormAlert error={resend.error ?? cancel.error} />
			{invitations.data?.length === 0 ? <p className="muted">{text.invitationsEmpty}</p> : null}
			{invitations.data?.length ? (
				<div className="table-wrap">
					<table className="team">
						<thead>
							<tr>
								<th scope="col">{text.email}</th>
								<th scope="col">{text.role}</th>
								<th scope="col">{text.access}</th>
								<th scope="col">{text.expires}</th>
								<td />
							</tr>
						</thead>
						<tbody>
							{invitations.data.map((invitation) => (
								<tr key={invitation.id}>
									<td>
										{invitation.email}
										<span className="hint">
											{messages.labelled(text.invitedBy, invitation.invitedBy ?? text.noAuthor)}
										</span>
									</td>
									<td>
										<span className={`role ${invitation.role}`}>{text.roles[invitation.role]}</span>
									</td>
									<td>
										<AccessCell lines={accessLines(invitation.role, invitation.access, projectNames)} />
									</td>
									<td className="muted">{expiryText(invitation.expiresAt, now)}</td>
									<td className="end">
										<span className="row-actions">
											<button
												type="button"
												className="btn"
												aria-label={text.resendLabel(invitation.email)}
												disabled={busy(invitation)}
												onClick={() => resend.mutate(invitation.id)}
											>
												{resend.isPending && resend.variables === invitation.id ? text.resending : text.resend}
											</button>
											<button
												type="button"
												className="btn danger"
												aria-label={text.cancelLabel(invitation.email)}
												disabled={busy(invitation)}
												onClick={() => cancel.mutate(invitation.id)}
											>
												{text.cancelInvitation}
											</button>
										</span>
									</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			) : null}
		</Section>
	);
}

/** The role and access form, sent as an `Assignment` once `assignmentOf()` finds nothing missing. */
function AssignmentFields({
	person,
	onSubmit,
	error,
	pending,
	submitLabel,
	pendingLabel,
	onClose,
	children,
}: {
	person?: TeamUser;
	onSubmit: (assignment: Assignment, fields: FormData) => void;
	error: Error | null;
	pending: boolean;
	submitLabel: string;
	pendingLabel: string;
	onClose: () => void;
	children?: ReactNode;
}) {
	const projects = useProjects();
	const [draft, setDraft] = useState(() => draftFor(person));
	const [tried, setTried] = useState(false);
	const assignment = assignmentOf(draft);
	const problem = tried && "problem" in assignment ? assignment.problem : null;

	function submit(event: FormEvent<HTMLFormElement>): void {
		event.preventDefault();
		setTried(true);
		if (!("problem" in assignment)) onSubmit(assignment, new FormData(event.currentTarget));
	}

	return (
		<form className="stack" onSubmit={submit}>
			<FormAlert error={error ?? (projects.isError ? projects.error : null)} />
			{children}
			<AccessForm draft={draft} onChange={setDraft} projects={projects.data ?? []} problem={problem} />
			<div className="actions">
				<button className="btn primary" type="submit" disabled={pending}>
					{pending ? pendingLabel : submitLabel}
				</button>
				<CancelButton onClick={onClose} />
			</div>
		</form>
	);
}

function InviteDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (answer: InvitationLink) => void }) {
	const client = useQueryClient();
	const invite = useMutation({
		mutationFn: (body: Assignment & { email: string }) => api.post<InvitationLink>("/invitations", body),
		onSuccess: (answer) => {
			void client.invalidateQueries({ queryKey: queryKeys.invitations });
			onCreated(answer);
		},
	});

	return (
		<Dialog title={text.inviteTitle} onClose={onClose}>
			<AssignmentFields
				onSubmit={(assignment, fields) => invite.mutate({ ...assignment, email: String(fields.get("email")) })}
				error={invite.error}
				pending={invite.isPending}
				submitLabel={text.inviteSubmit}
				pendingLabel={text.inviting}
				onClose={onClose}
			>
				<label>
					{messages.fields.email}
					<input name="email" type="email" required autoComplete="off" spellCheck={false} />
				</label>
			</AssignmentFields>
		</Dialog>
	);
}

function EditDialog({
	person,
	onTwoFactor,
	onClose,
	onSaved,
}: {
	person: TeamUser;
	onTwoFactor: () => void;
	onClose: () => void;
	onSaved: () => void;
}) {
	const client = useQueryClient();
	const save = useMutation({
		mutationFn: (assignment: Assignment) => api.patch<TeamUser>(`/users/${encodeURIComponent(person.id)}`, assignment),
		onSuccess: async () => {
			await client.invalidateQueries({ queryKey: queryKeys.team });
			onSaved();
		},
	});

	return (
		<Dialog title={text.editTitle(person.name)} onClose={onClose}>
			<AssignmentFields
				person={person}
				onSubmit={(assignment) => save.mutate(assignment)}
				error={save.error}
				pending={save.isPending}
				submitLabel={text.editSubmit}
				pendingLabel={text.saving}
				onClose={onClose}
			>
				{person.twoFactor ? (
					<Section title={text.twoFactorTitle}>
						<p className="hint">{text.twoFactorOn(person.name)}</p>
						<div className="actions">
							<button type="button" className="btn danger" onClick={onTwoFactor}>
								{text.turnOffTwoFactor}
							</button>
						</div>
					</Section>
				) : null}
			</AssignmentFields>
		</Dialog>
	);
}

/** Turns off the two-factor of someone who lost both their phone and their recovery codes (spec §6.2), once confirmed. */
function TwoFactorResetDialog({
	person,
	onClose,
	onReset,
}: {
	person: TeamUser;
	onClose: () => void;
	onReset: () => void;
}) {
	const client = useQueryClient();
	const reset = useMutation({
		mutationFn: () => api.delete(`/users/${encodeURIComponent(person.id)}/two-factor`),
		onSuccess: async () => {
			await client.invalidateQueries({ queryKey: queryKeys.team });
			onReset();
		},
	});

	return (
		<Dialog title={text.turnOffTwoFactorTitle(person.name)} onClose={onClose}>
			<p className="warning">{text.turnOffTwoFactorBody(person.name)}</p>
			<FormAlert error={reset.error} />
			<div className="actions">
				<button type="button" className="btn danger" disabled={reset.isPending} onClick={() => reset.mutate()}>
					{reset.isPending ? text.turningOffTwoFactor : text.turnOffTwoFactor}
				</button>
				<CancelButton onClick={onClose} />
			</div>
		</Dialog>
	);
}

function RemoveDialog({
	person,
	onClose,
	onRemoved,
}: {
	person: TeamUser;
	onClose: () => void;
	onRemoved: () => void;
}) {
	const client = useQueryClient();
	const remove = useMutation({
		mutationFn: () => api.delete(`/users/${encodeURIComponent(person.id)}`),
		onSuccess: async () => {
			// Their open invitations were cancelled and their access went: every list that showed them reloads.
			await Promise.all(
				[queryKeys.team, queryKeys.invitations, queryKeys.projects].map((queryKey) =>
					client.invalidateQueries({ queryKey }),
				),
			);
			onRemoved();
		},
	});

	return (
		<Dialog title={text.removeTitle(person.name)} onClose={onClose}>
			<p className="warning">{text.removeBody}</p>
			<ul className="consequences">
				{text.removeConsequences.map((line) => (
					<li key={line}>{line}</li>
				))}
			</ul>
			<FormAlert error={remove.error} />
			<div className="actions">
				<button type="button" className="btn danger" disabled={remove.isPending} onClick={() => remove.mutate()}>
					{remove.isPending ? text.removing : text.removeSubmit}
				</button>
				<CancelButton onClick={onClose} />
			</div>
		</Dialog>
	);
}

/**
 * The invitation link, shown once after creating or resending: the hub keeps only a hash of its token. With SMTP the
 * hub also e-mailed it, which the dialog says; the link stays, in case the e-mail is lost (spec §6.4).
 */
function LinkDialog({ answer, onClose }: { answer: InvitationLink; onClose: () => void }) {
	return (
		<Dialog title={text.linkTitle} onClose={onClose}>
			<p>{answer.emailed ? text.linkEmailed(answer.invitation.email) : text.linkIntro(answer.invitation.email)}</p>
			<div className="key">
				<span className="mono">
					<span className="sr">{text.linkLabel}: </span>
					{answer.link}
				</span>
				<CopyButton text={answer.link} label={text.copyLink} />
			</div>
			<div className="actions link-done">
				<button type="button" className="btn primary" onClick={onClose}>
					{text.linkDone}
				</button>
			</div>
		</Dialog>
	);
}
