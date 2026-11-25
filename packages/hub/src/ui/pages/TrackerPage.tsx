import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useId, useLayoutEffect, useRef, useState } from "react";
import { Navigate } from "react-router";
import { MAX_PRIORITIES, MAX_STATUSES, MAX_TRACKER_LABEL } from "../../shared/limits.js";
import type { ProjectColor } from "../../shared/project-colors.js";
import type { Priority, Status } from "../../shared/reports.js";
import { api } from "../api.js";
import { Checkbox } from "../Checkbox.js";
import { ColorField } from "../ColorField.js";
import { CancelButton, Dialog } from "../Dialog.js";
import { Done } from "../Done.js";
import { FormAlert } from "../FormAlert.js";
import { trackerLabel } from "../inbox.js";
import { errorMessage, messages } from "../messages.js";
import { queryKeys } from "../query-client.js";
import { usePriorities, useReportsChanged, useStatuses } from "../report-queries.js";
import { Section } from "../Section.js";
import { Select } from "../Select.js";
import { SettingsScreen } from "../SettingsScreen.js";
import { useMe } from "../session.js";
import { movedKeys } from "../tracker.js";

const text = messages.tracker;

type Entry = Status | Priority;

/** What differs between the statuses and the priorities: their route, cache key, names, limit and texts. */
interface Kind {
	path: "/statuses" | "/priorities";
	field: "statuses" | "priorities";
	queryKey: readonly string[];
	names: Record<string, string>;
	max: number;
	texts: { title: string; add: string; addTitle: string; full: string };
	/** The dot's shape: round for a status, square for a priority, as everywhere else. */
	dot: string;
}

const statusKind: Kind = {
	path: "/statuses",
	field: "statuses",
	queryKey: queryKeys.statuses,
	names: messages.statuses,
	max: MAX_STATUSES,
	texts: text.statuses,
	dot: "dot",
};
const priorityKind: Kind = {
	path: "/priorities",
	field: "priorities",
	queryKey: queryKeys.priorities,
	names: messages.priorities,
	max: MAX_PRIORITIES,
	texts: text.priorities,
	dot: "dot square",
};

const isStatus = (entry: Entry): entry is Status => "isLocked" in entry;
const isPriority = (entry: Entry): entry is Priority => "isDefault" in entry;

/** Spec §5.2, §9: the hub's statuses and priorities, renamed, recoloured, reordered, added and deleted (admin). */
export function TrackerPage() {
	const me = useMe();
	if (me.user.role !== "admin") return <Navigate to="/projects" replace />;
	return <Tracker />;
}

function Tracker() {
	const statuses = useStatuses();
	const priorities = usePriorities();
	return (
		<SettingsScreen pageTitle={text.title}>
			<div className="pane-head">
				<h2>{text.title}</h2>
			</div>
			<p className="pane-intro">{text.intro}</p>
			{[
				{ kind: statusKind, query: statuses },
				{ kind: priorityKind, query: priorities },
			].map(({ kind, query }) => (
				<Section key={kind.field} title={kind.texts.title}>
					{query.isPending ? <p className="muted">{messages.loading}</p> : null}
					{query.isError ? <p className="alert">{errorMessage(query.error)}</p> : null}
					{query.data ? <TrackerList kind={kind} entries={query.data} /> : null}
				</Section>
			))}
		</SettingsScreen>
	);
}

type Opened = { action: "add" } | { action: "edit"; entry: Entry } | { action: "delete"; entry: Entry };

/** Has the tracker list and every report answer read again: names, colours, done dates and moved reports follow. */
function useTrackerChanged(kind: Kind) {
	const client = useQueryClient();
	const reportsChanged = useReportsChanged();
	return () => {
		void client.invalidateQueries({ queryKey: kind.queryKey });
		reportsChanged();
	};
}

function TrackerList({ kind, entries }: { kind: Kind; entries: Entry[] }) {
	const [opened, setOpened] = useState<Opened | null>(null);
	const [done, setDone] = useState<string | null>(null);
	const [announced, setAnnounced] = useState("");
	const list = useRef<HTMLOListElement>(null);
	// The button to focus once the list shows this order: React moves a moved row, which drops the focus, and a
	// deleted row's Remove button goes with it.
	const refocus = useRef<{ selector: string; order: string } | null>(null);
	const reorder = useReorder(kind);
	const full = entries.length >= kind.max;
	const nameOf = (entry: Entry) => trackerLabel(entry, kind.names);
	const close = () => setOpened(null);

	// After every render: the first one showing the new order focuses the button.
	const order = entries.map(({ key }) => key).join();
	useLayoutEffect(() => {
		if (refocus.current?.order !== order) return;
		list.current?.querySelector<HTMLElement>(refocus.current.selector)?.focus();
		refocus.current = null;
	});

	function move(entry: Entry, by: -1 | 1): void {
		const keys = movedKeys(
			entries.map(({ key }) => key),
			entry.key,
			by,
		);
		if (!keys) return;
		refocus.current = { selector: `[data-move="${entry.key}:${by}"]`, order: keys.join() };
		setAnnounced(text.moved(nameOf(entry), keys.indexOf(entry.key) + 1, keys.length));
		reorder.mutate(keys);
	}

	return (
		<>
			<Done message={done} />
			<FormAlert error={reorder.error} />
			<p className="hint">
				{text.listHint} {kind === statusKind ? `${text.boardHint} ${text.lockedHint}` : null}
			</p>
			<ol ref={list} className="tracker-list" aria-label={kind.texts.title}>
				{entries.map((entry, index) => {
					const name = nameOf(entry);
					return (
						<li key={entry.key} className="tracker-row">
							<span className="tracker-entry">
								<span className={`${kind.dot} dot-${entry.color}`} aria-hidden="true" />
								<span className="tracker-name">{name}</span>
								{isStatus(entry) && entry.isDone ? <span className="tag">{text.done}</span> : null}
								{isStatus(entry) && entry.isLocked ? <span className="tag">{text.locked}</span> : null}
								{isPriority(entry) && entry.isDefault ? <span className="tag">{text.priorities.default}</span> : null}
							</span>
							<span className="row-actions">
								<MoveButton
									label={text.moveUp(name)}
									moveId={`${entry.key}:-1`}
									symbol="↑"
									disabled={index === 0}
									onClick={() => move(entry, -1)}
								/>
								<MoveButton
									label={text.moveDown(name)}
									moveId={`${entry.key}:1`}
									symbol="↓"
									disabled={index === entries.length - 1}
									onClick={() => move(entry, 1)}
								/>
								<button
									type="button"
									className="btn"
									aria-label={text.editLabel(name)}
									data-edit={entry.key}
									onClick={() => setOpened({ action: "edit", entry })}
								>
									{text.edit}
								</button>
								{isStatus(entry) && entry.isLocked ? null : (
									<button
										type="button"
										className="btn danger"
										aria-label={text.deleteLabel(name)}
										onClick={() => setOpened({ action: "delete", entry })}
									>
										{text.remove}
									</button>
								)}
							</span>
						</li>
					);
				})}
			</ol>
			<p className="sr" role="status">
				{announced}
			</p>
			<div className="actions tracker-add">
				<button
					type="button"
					className="btn"
					// Not disabled: the reason stays next to a button screen readers still reach.
					aria-disabled={full}
					aria-describedby={full ? `${kind.field}-full` : undefined}
					onClick={() => {
						if (!full) setOpened({ action: "add" });
					}}
				>
					{kind.texts.add}
				</button>
				{full ? (
					<p id={`${kind.field}-full`} className="hint">
						{kind.texts.full}
					</p>
				) : null}
			</div>
			{opened?.action === "add" ? (
				<EntryDialog
					kind={kind}
					entry={null}
					onClose={close}
					onSaved={() => {
						close();
						setDone(text.saved);
					}}
				/>
			) : null}
			{opened?.action === "edit" ? (
				<EntryDialog
					kind={kind}
					entry={opened.entry}
					onClose={close}
					onSaved={() => {
						close();
						setDone(text.saved);
					}}
				/>
			) : null}
			{opened?.action === "delete" ? (
				<DeleteDialog
					kind={kind}
					entry={opened.entry}
					others={entries.filter(({ key }) => key !== opened.entry.key)}
					onClose={close}
					onDeleted={() => {
						// The next entry's Edit, or the one before for the last.
						const index = entries.indexOf(opened.entry);
						const others = entries.filter((entry) => entry !== opened.entry);
						const neighbour = others[Math.min(index, others.length - 1)];
						if (neighbour) {
							const order = others.map(({ key }) => key).join();
							refocus.current = { selector: `[data-edit="${neighbour.key}"]`, order };
						}
						close();
						setDone(text.deleted(nameOf(opened.entry)));
					}}
				/>
			) : null}
		</>
	);
}

/** A move button that keeps the focus at either end (`aria-disabled`, the click ignored), so moving again stays in place. */
function MoveButton({
	label,
	moveId,
	symbol,
	disabled,
	onClick,
}: {
	label: string;
	moveId: string;
	symbol: string;
	disabled: boolean;
	onClick: () => void;
}) {
	return (
		<button
			type="button"
			className="btn icon"
			aria-label={label}
			aria-disabled={disabled}
			data-move={moveId}
			onClick={() => {
				if (!disabled) onClick();
			}}
		>
			<span aria-hidden="true">{symbol}</span>
		</button>
	);
}

/** Shows the new order at once, then `PUT`s it; a refusal puts the list back as it was. */
function useReorder(kind: Kind) {
	const client = useQueryClient();
	return useMutation({
		mutationFn: (keys: string[]) => api.put(`${kind.path}/order`, { keys }),
		onMutate: async (keys: string[]) => {
			await client.cancelQueries({ queryKey: kind.queryKey });
			const before = client.getQueryData<Record<string, Entry[]>>(kind.queryKey);
			client.setQueryData<Record<string, Entry[]>>(kind.queryKey, (data) => {
				const entries = data?.[kind.field];
				if (!entries) return data;
				return { [kind.field]: keys.flatMap((key) => entries.filter((entry) => entry.key === key)) };
			});
			return { before };
		},
		onError: (_error, _keys, saved) => client.setQueryData(kind.queryKey, saved?.before),
		onSettled: () => client.invalidateQueries({ queryKey: kind.queryKey }),
	});
}

/** Adds an entry (`entry` null) or changes one: name (empty gives the dashboard's own name back), colour, done or default. */
function EntryDialog({
	kind,
	entry,
	onClose,
	onSaved,
}: {
	kind: Kind;
	entry: Entry | null;
	onClose: () => void;
	onSaved: () => void;
}) {
	const hintId = useId();
	const changed = useTrackerChanged(kind);
	const [isDone, setIsDone] = useState(entry !== null && isStatus(entry) && entry.isDone);
	const [isDefault, setIsDefault] = useState(false);
	const save = useMutation({
		mutationFn: (body: Record<string, unknown>) =>
			entry ? api.patch(`${kind.path}/${entry.key}`, body) : api.post(kind.path, body),
		onSuccess: () => {
			changed();
			onSaved();
		},
	});
	const ownName = entry ? kind.names[entry.key] : undefined;
	const offersDone = kind === statusKind && !(entry && isStatus(entry) && entry.isLocked);
	const offersDefault = kind === priorityKind && !(entry && isPriority(entry) && entry.isDefault);

	function submit(event: FormEvent<HTMLFormElement>): void {
		event.preventDefault();
		const fields = new FormData(event.currentTarget);
		const label = String(fields.get("label")).trim();
		const body: Record<string, unknown> = {
			label: label === "" && ownName ? null : label,
			color: String(fields.get("color")) as ProjectColor,
		};
		if (offersDone) body.isDone = isDone;
		if (offersDefault && (isDefault || !entry)) body.isDefault = isDefault;
		save.mutate(body);
	}

	return (
		<Dialog title={entry ? text.editTitle(trackerLabel(entry, kind.names)) : kind.texts.addTitle} onClose={onClose}>
			<form className="stack" onSubmit={submit}>
				<FormAlert error={save.error} />
				<label>
					{messages.fields.name}
					<input
						name="label"
						defaultValue={entry?.label ?? ""}
						placeholder={ownName}
						required={!ownName}
						maxLength={MAX_TRACKER_LABEL}
						autoComplete="off"
						aria-describedby={ownName ? hintId : undefined}
					/>
				</label>
				{ownName ? (
					<p id={hintId} className="hint">
						{text.nameHint(ownName)}
					</p>
				) : null}
				<ColorField defaultValue={entry?.color ?? "purple"} />
				{offersDone ? (
					<Checkbox
						label={text.statuses.isDone}
						hint={text.statuses.isDoneHint}
						checked={isDone}
						onChange={setIsDone}
					/>
				) : null}
				{offersDefault ? (
					<Checkbox
						label={text.priorities.isDefault}
						hint={text.priorities.isDefaultHint}
						checked={isDefault}
						onChange={setIsDefault}
					/>
				) : null}
				<div className="actions">
					<button className="btn primary" type="submit" disabled={save.isPending}>
						{save.isPending ? text.saving : text.save}
					</button>
					<CancelButton onClick={onClose} />
				</div>
			</form>
		</Dialog>
	);
}

/** Deletes an entry after choosing where its reports go, and the new default when it is the default priority. */
function DeleteDialog({
	kind,
	entry,
	others,
	onClose,
	onDeleted,
}: {
	kind: Kind;
	entry: Entry;
	others: Entry[];
	onClose: () => void;
	onDeleted: () => void;
}) {
	const changed = useTrackerChanged(kind);
	const options = others.map((other) => ({
		value: other.key,
		label: trackerLabel(other, kind.names),
		icon: <span className={`${kind.dot} dot-${other.color}`} aria-hidden="true" />,
	}));
	const first = others[0]?.key ?? "";
	const [moveTo, setMoveTo] = useState(first);
	const [newDefault, setNewDefault] = useState(first);
	const needsDefault = isPriority(entry) && entry.isDefault;
	const remove = useMutation({
		mutationFn: () => api.delete(`${kind.path}/${entry.key}`, needsDefault ? { moveTo, newDefault } : { moveTo }),
		onSuccess: () => {
			changed();
			onDeleted();
		},
	});

	return (
		<Dialog title={text.deleteTitle(trackerLabel(entry, kind.names))} onClose={onClose}>
			<div className="stack">
				<p className="warning">{text.deleteBody}</p>
				<FormAlert error={remove.error} />
				<Select label={text.moveTo} value={moveTo} options={options} onChange={setMoveTo} />
				{needsDefault ? (
					<Select label={text.priorities.newDefault} value={newDefault} options={options} onChange={setNewDefault} />
				) : null}
				<div className="actions">
					<button type="button" className="btn danger" disabled={remove.isPending} onClick={() => remove.mutate()}>
						{remove.isPending ? text.deleting : text.deleteSubmit}
					</button>
					<CancelButton onClick={onClose} />
				</div>
			</div>
		</Dialog>
	);
}
