import {
	type FormEvent,
	type KeyboardEvent,
	type ReactNode,
	useEffect,
	useId,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { MAX_NOTE_LENGTH } from "../shared/limits.js";
import type { Assignee, Priority, ReportActivityEntry, Status } from "../shared/reports.js";
import { Done } from "./Done.js";
import { FormAlert } from "./FormAlert.js";
import { formatAge, formatDateTime } from "./format.js";
import { MentionInput } from "./MentionInput.js";
import { type MentionPerson, mentionsIn, splitMentions } from "./mentions.js";
import { errorMessage, messages } from "./messages.js";
import { type ActivityTab, activityOfTab, activityText } from "./report.js";
import { useAddNote, useDeleteNote, useEditNote, useReportActivity } from "./report-queries.js";
import { useMe } from "./session.js";
import { Tip } from "./Tip.js";

const text = messages.report;
const TABS: ActivityTab[] = ["all", "activity", "notes"];

/**
 * A report's history in the pane, read like a chat: tabs All / Activity / Notes (WAI-ARIA tabs: Left, Right, Home and
 * End move between them), then a scrolling area of fixed height, oldest entry at the top, opened and kept scrolled
 * to the newest at the bottom, then the note composer with @mentions (reports: write). An author with reports: write
 * edits and deletes their own notes, an admin deletes anyone's; an edited note says so. Names come from the report's
 * own project's `statuses`, `priorities` and `assignees`.
 */
export function ActivityFeed({
	reportId,
	projectId,
	canWrite,
	statuses,
	priorities,
	assignees,
}: {
	reportId: number;
	projectId: number;
	canWrite: boolean;
	statuses: Status[];
	priorities: Priority[];
	assignees: Assignee[] | undefined;
}) {
	const id = useId();
	const me = useMe().user;
	const activity = useReportActivity(reportId);
	const remove = useDeleteNote(reportId);
	const [tab, setTab] = useState<ActivityTab>("all");
	const panel = useRef<HTMLDivElement>(null);
	const tabs = useRef<HTMLDivElement>(null);
	const shown = activityOfTab(activity.data ?? [], tab);
	const now = new Date();

	// The newest entry is at the bottom: show it on opening, on another tab, and when one arrives (a note just added).
	// biome-ignore lint/correctness/useExhaustiveDependencies: these say when the entries shown change.
	useLayoutEffect(() => {
		if (panel.current) panel.current.scrollTop = panel.current.scrollHeight;
	}, [shown.length, tab]);

	function focusTab(): void {
		tabs.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
	}

	function onTabKey(event: KeyboardEvent<HTMLButtonElement>): void {
		const index = TABS.indexOf(tab);
		const next = {
			ArrowLeft: (index - 1 + TABS.length) % TABS.length,
			ArrowRight: (index + 1) % TABS.length,
			Home: 0,
			End: TABS.length - 1,
		}[event.key];
		if (next === undefined) return;
		event.preventDefault();
		setTab(TABS[next] ?? "all");
		tabs.current?.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
	}

	return (
		<section className="report-section feed" aria-labelledby={`${id}-heading`}>
			<h3 id={`${id}-heading`}>{text.history}</h3>
			<div role="tablist" aria-label={text.tabs.label} className="chips feed-tabs" ref={tabs}>
				{TABS.map((each) => (
					<button
						key={each}
						type="button"
						role="tab"
						className="chip"
						id={`${id}-tab-${each}`}
						aria-selected={each === tab}
						aria-controls={`${id}-panel`}
						tabIndex={each === tab ? 0 : -1}
						onClick={() => setTab(each)}
						onKeyDown={onTabKey}
					>
						{text.tabs[each]}
					</button>
				))}
			</div>
			<FormAlert error={remove.error} />
			<div ref={panel} id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-tab-${tab}`} className="feed-scroll">
				{activity.isPending ? <p className="muted">{messages.loading}</p> : null}
				{activity.isError ? <p className="alert">{errorMessage(activity.error)}</p> : null}
				{activity.data && shown.length === 0 ? <p className="muted">{text.emptyTab}</p> : null}
				{shown.length > 0 ? (
					<ol className="timeline" aria-labelledby={`${id}-heading`}>
						{shown.map((entry) => {
							const when = (
								<time className="when" dateTime={entry.at} title={formatDateTime(entry.at)}>
									{formatAge(entry.at, now)}
								</time>
							);
							if (entry.kind === "note") {
								const own = canWrite && entry.user?.id === me.id;
								return (
									<NoteEntry
										key={entry.id}
										entry={entry}
										when={when}
										projectId={projectId}
										reportId={reportId}
										canEdit={own}
										canDelete={own || me.role === "admin"}
										deleting={remove.isPending}
										// The deleted note's button is gone: the focus goes to the tab shown.
										onDelete={() => remove.mutate(entry.id, { onSuccess: focusTab })}
									/>
								);
							}
							const { author, text: line } = activityText(entry, statuses, priorities, assignees);
							return (
								<li key={entry.id} className="event">
									{when}
									<span>{author ? `${author} · ${line}` : line}</span>
								</li>
							);
						})}
					</ol>
				) : null}
			</div>
			{canWrite && activity.data && !activity.data.some((entry) => entry.kind === "note") ? (
				<Tip id="notes-findings" />
			) : null}
			{canWrite ? <NoteComposer reportId={reportId} projectId={projectId} /> : null}
		</section>
	);
}

/** A note in the history: its author, an "edited" mark, its text with its mentions highlighted, and Edit and Delete. */
function NoteEntry({
	entry,
	when,
	projectId,
	reportId,
	canEdit,
	canDelete,
	deleting,
	onDelete,
}: {
	entry: ReportActivityEntry;
	when: ReactNode;
	projectId: number;
	reportId: number;
	canEdit: boolean;
	canDelete: boolean;
	deleting: boolean;
	onDelete: () => void;
}) {
	const [editing, setEditing] = useState(false);
	const editButton = useRef<HTMLButtonElement>(null);
	const wasEditing = useRef(false);
	const date = formatDateTime(entry.at);

	// Leaving the editor gives the focus back to the Edit button it replaced.
	useEffect(() => {
		if (!editing && wasEditing.current) editButton.current?.focus();
		wasEditing.current = editing;
	}, [editing]);

	return (
		<li className="event note">
			{when}
			<span>
				{entry.user?.name ?? text.activity.formerMember} · {text.noteLabel}
				{entry.editedAt ? (
					<>
						{" · "}
						<span className="edited" title={text.editedOn(formatDateTime(entry.editedAt))}>
							{text.edited}
						</span>
					</>
				) : null}
			</span>
			{editing ? (
				<NoteEditor entry={entry} projectId={projectId} reportId={reportId} onDone={() => setEditing(false)} />
			) : (
				<>
					<p className="note-body">
						{splitMentions(entry.body ?? "", entry.mentions).map((part, index) =>
							part.mention ? (
								// biome-ignore lint/suspicious/noArrayIndexKey: the runs of one text, never reordered.
								<span key={index} className="mention">
									{part.text}
								</span>
							) : (
								part.text
							),
						)}
					</p>
					{canEdit || canDelete ? (
						<span className="note-actions">
							{canEdit ? (
								<button
									ref={editButton}
									type="button"
									className="note-action"
									aria-label={text.editNoteLabel(date)}
									onClick={() => setEditing(true)}
								>
									{text.editAction}
								</button>
							) : null}
							{canDelete ? (
								<button
									type="button"
									className="note-action"
									aria-label={text.deleteNoteLabel(date)}
									disabled={deleting}
									onClick={onDelete}
								>
									{text.deleteAction}
								</button>
							) : null}
						</span>
					) : null}
				</>
			)}
		</li>
	);
}

/** One's own note being edited in place: Save replaces its text and mentions, Cancel or Escape leaves it as it was. */
function NoteEditor({
	entry,
	projectId,
	reportId,
	onDone,
}: {
	entry: ReportActivityEntry;
	projectId: number;
	reportId: number;
	onDone: () => void;
}) {
	const [body, setBody] = useState(entry.body ?? "");
	const [picked, setPicked] = useState<MentionPerson[]>(entry.mentions);
	const edit = useEditNote(reportId);

	function submit(event: FormEvent<HTMLFormElement>): void {
		event.preventDefault();
		const trimmed = body.trim();
		edit.mutate({ noteId: entry.id, body: trimmed, mentions: mentionsIn(trimmed, picked) }, { onSuccess: onDone });
	}

	function onKeyDown(event: KeyboardEvent<HTMLFormElement>): void {
		if (event.key !== "Escape" || event.defaultPrevented) return;
		// Kept from the pane, which would close on the same key.
		event.preventDefault();
		onDone();
	}

	return (
		<form className="composer note-editor" onSubmit={submit} onKeyDown={onKeyDown}>
			<FormAlert error={edit.error} />
			<MentionInput
				projectId={projectId}
				label={text.editNote}
				value={body}
				maxLength={MAX_NOTE_LENGTH}
				autoFocus
				onChange={setBody}
				onMention={(person) => setPicked((people) => [...people, person])}
			/>
			<div className="actions">
				<button type="submit" className="btn" disabled={edit.isPending || body.trim() === ""}>
					{edit.isPending ? text.savingNote : text.saveNote}
				</button>
				<button type="button" className="btn" onClick={onDone}>
					{messages.dialog.cancel}
				</button>
			</div>
		</form>
	);
}

/** The composer under the history: an internal note for the team, never sent to the reporter, with @mentions. */
function NoteComposer({ reportId, projectId }: { reportId: number; projectId: number }) {
	const id = useId();
	const [body, setBody] = useState("");
	const [picked, setPicked] = useState<MentionPerson[]>([]);
	const [added, setAdded] = useState(false);
	const add = useAddNote(reportId);

	function submit(event: FormEvent<HTMLFormElement>): void {
		event.preventDefault();
		setAdded(false);
		const trimmed = body.trim();
		add.mutate(
			{ body: trimmed, mentions: mentionsIn(trimmed, picked) },
			{
				onSuccess: () => {
					setBody("");
					setPicked([]);
					setAdded(true);
				},
			},
		);
	}

	return (
		<form className="composer" onSubmit={submit}>
			<FormAlert error={add.error} />
			<MentionInput
				projectId={projectId}
				label={text.addNote}
				value={body}
				maxLength={MAX_NOTE_LENGTH}
				placeholder={text.addNotePlaceholder}
				describedBy={`${id}-hint`}
				onChange={setBody}
				onMention={(person) => setPicked((people) => [...people, person])}
			/>
			<p id={`${id}-hint`} className="hint">
				{text.noteHint}
			</p>
			<div className="actions">
				<button type="submit" className="btn" disabled={add.isPending || body.trim() === ""}>
					{add.isPending ? text.addingNote : text.addNoteSubmit}
				</button>
				<Done message={added ? text.noteAdded : null} />
			</div>
		</form>
	);
}
