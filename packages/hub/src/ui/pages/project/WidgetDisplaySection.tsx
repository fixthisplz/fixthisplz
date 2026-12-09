import {
	BUTTON_ICONS,
	BUTTON_POSITIONS,
	DEFAULT_APPEARANCE,
	DEFAULT_DISPLAY,
	DIALOG_THEMES,
	DISPLAY_MODES,
	LINK_NAME_PATTERN,
	widgetLimits,
} from "@fixthisplz/schema";
import { useMutation, useMutationState } from "@tanstack/react-query";
import { type ReactNode, useId, useRef, useState } from "react";
import { loaderMessages } from "../../../../../widget/src/lib/i18n.js";
import type { Project } from "../../../shared/projects.js";
import type { WidgetDisplay, WidgetDisplayPatch } from "../../../shared/widget-display.js";
import { api } from "../../api.js";
import { CopyButton } from "../../CopyButton.js";
import { Done } from "../../Done.js";
import { FormAlert } from "../../FormAlert.js";
import { HexColorField } from "../../HexColorField.js";
import { errorMessage, messages } from "../../messages.js";
import { NumberSetting, RestoreButton } from "../../NumberSetting.js";
import { useOrigins, useProjectSaved } from "../../project-queries.js";
import { Section } from "../../Section.js";
import { Select } from "../../Select.js";
import { SettingRow, settingDescription } from "../../SettingRow.js";
import { WidgetIcon } from "../../WidgetIcon.js";
import { WidgetPreview } from "./WidgetPreview.js";

const text = messages.projects;
const names = text.widgetFields;

type Values = WidgetDisplay["display"] & WidgetDisplay["appearance"];
type Field = keyof Values;
type Changes = { [K in Field]?: Values[K] | null };
/** The values typed: saved when their field is left or Enter is pressed. */
type Typed = "revealDays" | "linkName" | "label" | "buttonSize" | "radius";
type NumberField = "revealDays" | "buttonSize" | "radius";

// Field names are unique across both parts, so the section works on one flat set of values.
const DEFAULTS: Values = { ...DEFAULT_DISPLAY, ...DEFAULT_APPEARANCE };
const DISPLAY_FIELDS = new Set(Object.keys(DEFAULT_DISPLAY));
const NUMBER_FIELDS: Record<NumberField, { readonly min: number; readonly max: number }> = {
	revealDays: widgetLimits.revealDays,
	buttonSize: widgetLimits.buttonSize,
	radius: widgetLimits.radius,
};
// The widget's own default label, in the dashboard's language: what an empty label shows.
const DEFAULT_LABEL = loaderMessages[messages.locale].buttonLabel;

/** A change as `PATCH /projects/{id}` takes it; a default value is sent as `null`, which removes it. */
function patchOf(changes: Changes): WidgetDisplayPatch {
	const patch: { display?: Record<string, unknown>; appearance?: Record<string, unknown> } = {};
	for (const [field, value] of Object.entries(changes)) {
		const part = DISPLAY_FIELDS.has(field) ? "display" : "appearance";
		patch[part] = { ...patch[part], [field]: value === DEFAULTS[field as Field] ? null : value };
	}
	return patch as WidgetDisplayPatch;
}

/** The value typed in a field, checked; a problem to show otherwise. */
function parseTyped(field: Typed, typed: string): { value: string | number } | { problem: string } {
	if (field === "linkName") {
		const name = typed.trim().toLowerCase();
		return LINK_NAME_PATTERN.test(name) ? { value: name } : { problem: text.linkNameInvalid };
	}
	if (field === "label") return { value: typed.trim() };
	const { min, max } = NUMBER_FIELDS[field];
	const number = Number(typed);
	return /^\d+$/.test(typed.trim()) && number >= min && number <= max
		? { value: number }
		: { problem: text.outOfBounds(names[field], min, max) };
}

/**
 * The Widget topic's Appearance and display section (spec 2026-12-09 §8): when the button shows and the review link,
 * the review links of the allowed sites, the button's and dialog's look, and their preview. A choice is saved at once,
 * a typed value when its field is left or Enter is pressed; each change sends only its fields, so several may be on
 * their way, all shown meanwhile. Read-only without `settings: write`.
 */
export function WidgetDisplaySection({
	projectId,
	widgetDisplay,
	canEdit,
}: {
	projectId: number;
	widgetDisplay: WidgetDisplay;
	canEdit: boolean;
}) {
	const saved = useProjectSaved();
	const mutationKey = ["widget-display", projectId];
	const save = useMutation({
		mutationKey,
		mutationFn: (patch: WidgetDisplayPatch) => api.patch<Project>(`/projects/${projectId}`, { widgetDisplay: patch }),
		onSuccess: saved,
	});
	const sending = useMutationState({
		filters: { mutationKey, status: "pending" },
		select: (mutation) => mutation.state.variables as WidgetDisplayPatch,
	});
	const [drafts, setDrafts] = useState<Partial<Record<Typed, string>>>({});
	const [problems, setProblems] = useState<Partial<Record<Typed, string>>>({});

	// What is saving is shown at once, over the saved values; `null` shows the default.
	const values = { ...widgetDisplay.display, ...widgetDisplay.appearance } as Values;
	for (const patch of sending) {
		for (const [field, value] of Object.entries({ ...patch.display, ...patch.appearance })) {
			Object.assign(values, { [field]: value ?? DEFAULTS[field as Field] });
		}
	}

	const change = (changes: Changes) => save.mutate(patchOf(changes));
	const typed = (field: Typed) => drafts[field] ?? String(values[field]);
	const type = (field: Typed, value: string) => {
		setDrafts((current) => ({ ...current, [field]: value }));
		setProblems(({ [field]: _, ...others }) => others);
	};
	const restore = (field: Field) => {
		setDrafts(({ [field as Typed]: _, ...others }) => others);
		setProblems(({ [field as Typed]: _, ...others }) => others);
		change({ [field]: null });
	};

	function commit(): void {
		const changes: Record<string, string | number> = {};
		const found: Partial<Record<Typed, string>> = {};
		for (const [field, draft] of Object.entries(drafts) as [Typed, string][]) {
			const parsed = parseTyped(field, draft);
			if ("problem" in parsed) found[field] = parsed.problem;
			else if (parsed.value !== values[field]) changes[field] = parsed.value;
		}
		setProblems(found);
		setDrafts((current) => Object.fromEntries(Object.entries(current).filter(([field]) => field in found)));
		if (Object.keys(changes).length > 0) change(changes as Changes);
	}

	const rowsEvents = {
		onBlur: commit,
		onKeyDown: (event: { key: string; target: EventTarget }) => {
			if (event.key === "Enter" && event.target instanceof HTMLInputElement) commit();
		},
	};
	const numberRow = (field: NumberField, unit: string, help: string) => (
		<NumberSetting
			label={names[field]}
			help={help}
			unit={unit}
			bounds={NUMBER_FIELDS[field]}
			defaultValue={DEFAULTS[field]}
			value={typed(field)}
			onChange={(value) => type(field, value ?? "")}
			onRestore={() => restore(field)}
			disabled={!canEdit}
		/>
	);
	const numberProblems = (fields: NumberField[]) => (
		<div role="alert" className="field-error">
			{fields.map((field) => (problems[field] ? <p key={field}>{problems[field]}</p> : null))}
		</div>
	);
	const reviewLink = (origin: string) => `${origin}/?${widgetDisplay.display.linkName}`;

	return (
		<Section title={text.displayHeading}>
			<div className="widget-display">
				<p className="muted">{text.displayIntro}</p>

				<h4>{text.displayGroup}</h4>
				<div className="setting-rows" {...rowsEvents}>
					<ChoiceRow
						field="mode"
						help={text.modeHelp}
						value={values.mode}
						options={DISPLAY_MODES.map((mode) => ({ value: mode, ...text.modes[mode] }))}
						canEdit={canEdit}
						onChange={(mode) => change({ mode })}
						onRestore={() => restore("mode")}
					/>
					{values.mode === "reveal" ? numberRow("revealDays", text.days, text.revealDaysHelp) : null}
					<TextRow
						field="linkName"
						help={text.linkNameHelp}
						bounds={`${text.linkNameBounds} · ${text.choiceBounds(DEFAULTS.linkName)}`}
						value={typed("linkName")}
						maxLength={widgetLimits.linkNameLength}
						problem={problems.linkName}
						canEdit={canEdit}
						onType={(value) => type("linkName", value)}
						onRestore={() => restore("linkName")}
					/>
				</div>
				{numberProblems(["revealDays"])}

				<ReviewLinks projectId={projectId} linkOf={reviewLink} />

				<h4>{text.appearanceGroup}</h4>
				<div className="setting-rows" {...rowsEvents}>
					<SelectRow
						value={values.position}
						canEdit={canEdit}
						onChange={(position) => change({ position })}
						onRestore={() => restore("position")}
					/>
					<TextRow
						field="label"
						help={text.labelHelp}
						bounds={text.labelBounds(DEFAULT_LABEL)}
						value={typed("label")}
						placeholder={DEFAULT_LABEL}
						maxLength={widgetLimits.labelLength}
						canEdit={canEdit}
						onType={(value) => type("label", value)}
						onRestore={() => restore("label")}
					/>
					<ChoiceRow
						field="icon"
						help={text.iconHelp}
						value={values.icon}
						options={BUTTON_ICONS.map((icon) => ({
							value: icon,
							label: text.icons[icon],
							icon: <WidgetIcon name={icon} />,
						}))}
						canEdit={canEdit}
						onChange={(icon) => change({ icon })}
						onRestore={() => restore("icon")}
					/>
					{numberRow("buttonSize", text.pixels, text.buttonSizeHelp)}
					<ColorRow
						field="buttonColor"
						help={text.buttonColorHelp}
						value={values.buttonColor}
						canEdit={canEdit}
						onChange={(buttonColor) => change({ buttonColor })}
						onRestore={() => restore("buttonColor")}
					/>
					<ColorRow
						field="accentColor"
						help={text.accentColorHelp}
						value={values.accentColor}
						canEdit={canEdit}
						onChange={(accentColor) => change({ accentColor })}
						onRestore={() => restore("accentColor")}
					/>
					<ChoiceRow
						field="theme"
						help={text.themeHelp}
						value={values.theme}
						options={DIALOG_THEMES.map((theme) => ({ value: theme, label: text.themes[theme] }))}
						canEdit={canEdit}
						onChange={(theme) => change({ theme })}
						onRestore={() => restore("theme")}
					/>
					{numberRow("radius", text.pixels, text.radiusHelp)}
				</div>
				{numberProblems(["buttonSize", "radius"])}

				<WidgetPreview appearance={values} title={values.label || DEFAULT_LABEL} />
				<FormAlert error={save.error} />
				<Done message={save.isSuccess ? text.saved : null} />
			</div>
		</Section>
	);
}

/** The review link of each allowed site, ready to copy. */
function ReviewLinks({ projectId, linkOf }: { projectId: number; linkOf: (origin: string) => string }) {
	const origins = useOrigins(projectId);
	return (
		<div className="review-links">
			<h4>{text.reviewLinks}</h4>
			{origins.isError ? <p className="alert">{errorMessage(origins.error)}</p> : null}
			{origins.data?.length === 0 ? <p className="muted">{text.reviewLinksEmpty}</p> : null}
			{origins.data?.length ? (
				<>
					<ul aria-label={text.reviewLinks}>
						{origins.data.map((origin) => (
							<li key={origin} className="key">
								<span className="mono">{linkOf(origin)}</span>
								<CopyButton text={linkOf(origin)} label={text.copyReviewLink(origin)} />
							</li>
						))}
					</ul>
					<p className="hint">{text.reviewLinksHint}</p>
				</>
			) : null}
		</div>
	);
}

/** Restore the default, while the value differs from it and the reader may change it. */
function restoreAction(
	field: Field,
	value: unknown,
	canEdit: boolean,
	onRestore: () => void,
	focus: () => HTMLElement | null,
) {
	return canEdit && value !== DEFAULTS[field] ? (
		<RestoreButton label={names[field]} onClick={onRestore} focusTarget={focus} />
	) : null;
}

/** One choice among a few, as radio buttons each with its label and its icon or one-line hint. */
function ChoiceRow<T extends string>({
	field,
	help,
	value,
	options,
	canEdit,
	onChange,
	onRestore,
}: {
	field: "mode" | "icon" | "theme";
	help: string;
	value: T;
	options: { value: T; label: string; hint?: string; icon?: ReactNode }[];
	canEdit: boolean;
	onChange: (value: T) => void;
	onRestore: () => void;
}) {
	const id = useId();
	const fallback = options.find((option) => option.value === DEFAULTS[field])?.label ?? "";
	return (
		<SettingRow
			id={id}
			label={names[field]}
			help={help}
			bounds={text.choiceBounds(fallback)}
			group
			actions={restoreAction(field, value, canEdit, onRestore, () =>
				document.getElementById(`${id}-${DEFAULTS[field]}`),
			)}
		>
			<div className={options.some((option) => option.icon) ? "choices icon-choices" : "choices"}>
				{options.map((option) => (
					<label key={option.value}>
						<input
							type="radio"
							id={`${id}-${option.value}`}
							name={id}
							checked={value === option.value}
							disabled={!canEdit}
							onChange={() => onChange(option.value)}
						/>
						{option.icon}
						<span>
							{option.label}
							{option.hint ? <span className="hint">{option.hint}</span> : null}
						</span>
					</label>
				))}
			</div>
		</SettingRow>
	);
}

/** The button's position, a `Select` of readable places. */
function SelectRow({
	value,
	canEdit,
	onChange,
	onRestore,
}: {
	value: Values["position"];
	canEdit: boolean;
	onChange: (value: Values["position"]) => void;
	onRestore: () => void;
}) {
	const id = useId();
	const row = useRef<HTMLDivElement>(null);
	return (
		<div ref={row} className="setting-select">
			<SettingRow
				id={id}
				label={names.position}
				help={text.positionHelp}
				bounds={text.choiceBounds(text.positions[DEFAULTS.position])}
				group
				actions={restoreAction(
					"position",
					value,
					canEdit,
					onRestore,
					() => row.current?.querySelector<HTMLElement>('[role="combobox"]') ?? null,
				)}
			>
				<Select
					label={names.position}
					hideLabel
					value={value}
					options={BUTTON_POSITIONS.map((position) => ({ value: position, label: text.positions[position] }))}
					onChange={(position) => onChange(position as Values["position"])}
					disabled={!canEdit}
				/>
			</SettingRow>
		</div>
	);
}

/** A typed text, with its error once it is left invalid. */
function TextRow({
	field,
	help,
	bounds,
	value,
	placeholder,
	maxLength,
	problem,
	canEdit,
	onType,
	onRestore,
}: {
	field: "linkName" | "label";
	help: string;
	bounds: string;
	value: string;
	placeholder?: string;
	maxLength: number;
	problem?: string;
	canEdit: boolean;
	onType: (value: string) => void;
	onRestore: () => void;
}) {
	const id = useId();
	const input = useRef<HTMLInputElement>(null);
	return (
		<SettingRow
			id={id}
			label={names[field]}
			help={help}
			bounds={bounds}
			actions={restoreAction(field, value, canEdit, onRestore, () => input.current)}
		>
			<input
				ref={input}
				id={id}
				value={value}
				placeholder={placeholder}
				maxLength={maxLength}
				autoComplete="off"
				spellCheck={false}
				disabled={!canEdit}
				aria-invalid={problem !== undefined}
				aria-describedby={`${settingDescription(id)}${problem ? ` ${id}-error` : ""}`}
				onChange={(event) => onType(event.target.value)}
			/>
			<span role="alert" className="field-error">
				{problem ? <span id={`${id}-error`}>{problem}</span> : null}
			</span>
		</SettingRow>
	);
}

/** A free colour, `HexColorField`. */
function ColorRow({
	field,
	help,
	value,
	canEdit,
	onChange,
	onRestore,
}: {
	field: "buttonColor" | "accentColor";
	help: string;
	value: string;
	canEdit: boolean;
	onChange: (value: string) => void;
	onRestore: () => void;
}) {
	const id = useId();
	return (
		<SettingRow
			id={id}
			label={names[field]}
			help={help}
			bounds={text.colorBounds(DEFAULTS[field])}
			actions={restoreAction(field, value, canEdit, onRestore, () => document.getElementById(id))}
		>
			<HexColorField
				id={id}
				label={names[field]}
				value={value}
				onChange={onChange}
				disabled={!canEdit}
				describedBy={settingDescription(id)}
			/>
		</SettingRow>
	);
}
