import { type FormEvent, useId, useRef, useState } from "react";
import type { DeliverySettingsPatch } from "../shared/settings.js";
import { DEFAULT_DELIVERY_SETTINGS, DELIVERY_BOUNDS, type DeliverySettings } from "../shared/settings-values.js";
import { Done } from "./Done.js";
import { FormAlert } from "./FormAlert.js";
import { messages } from "./messages.js";
import { NumberSetting, RestoreButton } from "./NumberSetting.js";
import { Select } from "./Select.js";
import { SettingRow } from "./SettingRow.js";
import { changedFields, type DelayUnit, delayText, fromSeconds, resizeDelays, toSeconds } from "./settings-form.js";
import { useChangeDeliverySettings, useDeliverySettings } from "./settings-queries.js";

const text = messages.deliverySettings;

type Field = keyof DeliverySettings;
type ScalarField = Exclude<Field, "retryDelaysSeconds">;
type DelayRow = { value: string; unit: DelayUnit };
/** The form as typed: each value as text, `null` to keep forever; the delays as rows. */
type Draft = { values: Record<ScalarField, string | null>; delays: DelayRow[] };

const delayUnits = (Object.keys(text.units) as DelayUnit[]).map((unit) => ({ value: unit, label: text.units[unit] }));
const toRow = (seconds: number): DelayRow => {
	const { value, unit } = fromSeconds(seconds);
	return { value: String(value), unit };
};
const FIRST_DELAY = toRow(DEFAULT_DELIVERY_SETTINGS.retryDelaysSeconds[0] ?? 60);

function toDraft(settings: DeliverySettings): Draft {
	const { retryDelaysSeconds, ...scalars } = settings;
	const values = Object.fromEntries(
		Object.entries(scalars).map(([field, value]) => [field, value === null ? null : String(value)]),
	) as Draft["values"];
	return { values, delays: retryDelaysSeconds.map(toRow) };
}

function fromDraft({ values, delays }: Draft): DeliverySettings {
	const scalars = Object.fromEntries(
		Object.entries(values).map(([field, value]) => [field, value === null ? null : Number(value)]),
	) as Omit<DeliverySettings, "retryDelaysSeconds">;
	return { ...scalars, retryDelaysSeconds: delays.map((row) => toSeconds(Number(row.value), row.unit)) };
}

/** Whether a typed number of attempts is one the hub accepts, so the delays follow it. */
function isAttempts(value: string | null): value is string {
	const { min, max } = DELIVERY_BOUNDS.maxAttempts;
	const attempts = Number(value);
	return Number.isInteger(attempts) && attempts >= min && attempts <= max;
}

/**
 * Some of the delivery values (spec §10.6), one `SettingRow` each, saved together by one Save that sends a
 * `PATCH /settings/delivery` of those that changed. Used by the Webhooks and Jobs sections.
 */
export function DeliveryValuesForm({ fields }: { fields: readonly Field[] }) {
	const stored = useDeliverySettings();
	if (stored.isPending) return <p className="muted">{messages.loading}</p>;
	if (!stored.data) return <FormAlert error={stored.error} />;
	return <ValuesForm fields={fields} stored={stored.data} />;
}

function ValuesForm({ fields, stored }: { fields: readonly Field[]; stored: DeliverySettings }) {
	const values = useDeliveryDraft(stored, fields);
	const save = useChangeDeliverySettings();

	function submit(event: FormEvent<HTMLFormElement>): void {
		event.preventDefault();
		const patch = values.patch();
		if (patch) save.mutate(patch, { onSuccess: values.reset });
	}

	return (
		<form className="setting-rows" onSubmit={submit}>
			<FormAlert error={save.error} />
			<DeliveryValueRows values={values} />
			<div className="actions setting-save">
				<button className="btn primary" type="submit" disabled={save.isPending}>
					{save.isPending ? text.saving : text.save}
				</button>
				<Done message={save.isSuccess ? text.saved : null} />
			</div>
		</form>
	);
}

/** The draft of some delivery values (`fields`) as typed, and the patch of those that differ from `stored`. */
export function useDeliveryDraft(stored: DeliverySettings, fields: readonly Field[]) {
	const [draft, setDraft] = useState(() => toDraft(stored));
	return {
		fields,
		draft,
		setDraft,
		/** The values of `fields` that changed, or null when none did. */
		patch(): DeliverySettingsPatch | null {
			const changed = Object.entries(changedFields(stored, fromDraft(draft)));
			const patch = Object.fromEntries(changed.filter(([field]) => fields.includes(field as Field)));
			return Object.keys(patch).length > 0 ? patch : null;
		},
		/** Shows the values the hub answered once saved. */
		reset: (answer: DeliverySettings) => setDraft(toDraft(answer)),
	};
}

/** What `useDeliveryDraft()` answers. */
export type DeliveryDraft = ReturnType<typeof useDeliveryDraft>;

/** One row per value of a `DeliveryDraft`, editing it: inside a `.setting-rows` form whose Save sends its patch. */
export function DeliveryValueRows({ values }: { values: DeliveryDraft }) {
	const { fields, draft, setDraft } = values;

	function setValue(field: ScalarField, value: string | null): void {
		setDraft((current) => ({
			values: { ...current.values, [field]: value },
			delays:
				field === "maxAttempts" && isAttempts(value)
					? resizeDelays(current.delays, Number(value), FIRST_DELAY)
					: current.delays,
		}));
	}

	return fields.map((field) =>
		field === "retryDelaysSeconds" ? (
			<DelaysField
				key={field}
				delays={draft.delays}
				attempts={draft.values.maxAttempts}
				onChange={(delays) => setDraft((current) => ({ ...current, delays }))}
			/>
		) : (
			<NumberField key={field} field={field} value={draft.values[field]} onChange={(value) => setValue(field, value)} />
		),
	);
}

/** One value: a number within its bounds, its unit, "Keep forever" (or "Keep them all") where it applies. */
function NumberField({
	field,
	value,
	onChange,
}: {
	field: ScalarField;
	value: string | null;
	onChange: (value: string | null) => void;
}) {
	const { label, unit } = text.fields[field];
	return (
		<NumberSetting
			label={label}
			help={text.help[field]}
			unit={unit}
			bounds={DELIVERY_BOUNDS[field]}
			fallback={DEFAULT_DELIVERY_SETTINGS[field] ?? DELIVERY_BOUNDS[field].min}
			keepsAll={field === "deliveriesKept"}
			value={value}
			onChange={onChange}
		/>
	);
}

/** The retry delays, one after each failed attempt but the last, each in its own unit; as many as the attempts allow. */
function DelaysField({
	delays,
	attempts,
	onChange,
}: {
	delays: DelayRow[];
	attempts: string | null;
	onChange: (delays: DelayRow[]) => void;
}) {
	const id = useId();
	const list = useRef<HTMLOListElement>(null);
	const { min, max } = DELIVERY_BOUNDS.retryDelaysSeconds;
	const defaults = DEFAULT_DELIVERY_SETTINGS.retryDelaysSeconds;
	const restored = resizeDelays(
		defaults.map(toRow),
		isAttempts(attempts) ? Number(attempts) : delays.length + 1,
		FIRST_DELAY,
	);
	const isDefault = JSON.stringify(restored) === JSON.stringify(delays);
	const change = (index: number, row: Partial<DelayRow>) =>
		onChange(delays.map((current, at) => (at === index ? { ...current, ...row } : current)));

	return (
		<SettingRow
			id={id}
			group
			label={text.fields.retryDelaysSeconds.label}
			help={text.help.retryDelaysSeconds}
			bounds={text.delaysBounds(defaults.map(delayText).join(", "))}
			actions={
				isDefault ? null : (
					<RestoreButton
						label={text.fields.retryDelaysSeconds.label}
						onClick={() => onChange(restored)}
						focusTarget={() => list.current?.querySelector("input")}
					/>
				)
			}
		>
			{delays.length === 0 ? <p className="muted">{text.noDelays}</p> : null}
			<ol ref={list} className="delays">
				{delays.map((row, index) => {
					const unitSeconds = toSeconds(1, row.unit);
					return (
						// The rows have no identity of their own: a delay is the one after attempt `index + 1`.
						// biome-ignore lint/suspicious/noArrayIndexKey: see above.
						<li key={index} className="setting-number">
							<input
								type="number"
								inputMode="numeric"
								required
								min={Math.ceil(min / unitSeconds)}
								max={Math.floor(max / unitSeconds)}
								step={1}
								value={row.value}
								aria-label={text.delayLabel(index + 1)}
								onChange={(event) => change(index, { value: event.target.value })}
							/>
							<Select
								label={text.delayUnitLabel(index + 1)}
								hideLabel
								value={row.unit}
								options={delayUnits}
								onChange={(unit) => change(index, { unit: unit as DelayUnit })}
							/>
						</li>
					);
				})}
			</ol>
		</SettingRow>
	);
}
