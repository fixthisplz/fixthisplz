import { useId, useRef } from "react";
import { flushSync } from "react-dom";
import type { SettingBounds } from "../shared/settings-values.js";
import { Checkbox } from "./Checkbox.js";
import { messages } from "./messages.js";
import { SettingRow, settingDescription } from "./SettingRow.js";
import { boundsText } from "./settings-form.js";

const text = messages.deliverySettings;

/**
 * Puts a value back to its default. The button goes once the value is the default, so the focus moves to `focusTarget`
 * (the value restored) rather than falling back to the page.
 */
export function RestoreButton({
	label,
	onClick,
	focusTarget,
}: {
	/** The value's label, for the button's name. */
	label: string;
	onClick: () => void;
	focusTarget: () => HTMLElement | null | undefined;
}) {
	const restore = () => {
		flushSync(onClick);
		focusTarget()?.focus();
	};
	return (
		<button type="button" className="btn" aria-label={text.restoreLabel(label)} onClick={restore}>
			{text.restore}
		</button>
	);
}

/** What `null` means for a value: kept forever, every one kept (a count), kept as long as its report, or no limit. */
export type ForeverKind = "forever" | "all" | "report" | "noLimit";

const FOREVER: Record<ForeverKind, { label: string; name: (field: string) => string; bounds: string }> = {
	forever: { label: text.keepForever, name: text.keepForeverOf, bounds: text.orKeepForever },
	all: { label: text.keepAll, name: text.keepAllOf, bounds: text.orKeepAll },
	report: { label: text.keepAsReport, name: text.keepAsReportOf, bounds: text.orKeepAsReport },
	noLimit: { label: text.noLimit, name: text.noLimitOf, bounds: text.orNoLimit },
};

/**
 * One adjustable number of Settings (spec §9) as a `SettingRow`: the field within its bounds and its unit, the bounds
 * and default shown compactly, "Keep forever" (`forever`: "Keep them all", "As long as the report") where the bounds
 * allow `null`, and Restore the default while it differs. `value` is the text typed, `null` to keep forever;
 * `defaultValue` may be `null` too, and unchecking "Keep forever" then starts from the lowest bound. `onRestore` replaces
 * Restore's `onChange` with the default (a value saved at once); `disabled` shows the value read-only, without actions.
 */
export function NumberSetting({
	label,
	help,
	unit,
	bounds,
	defaultValue,
	forever = "forever",
	value,
	onChange,
	onRestore,
	disabled = false,
}: {
	label: string;
	help: string;
	unit: string;
	bounds: SettingBounds;
	/** The default; a number is also what "Keep forever" unchecked comes back to. */
	defaultValue: number | null;
	forever?: ForeverKind;
	value: string | null;
	onChange: (value: string | null) => void;
	onRestore?: () => void;
	disabled?: boolean;
}) {
	const id = useId();
	const input = useRef<HTMLInputElement>(null);
	const checkbox = useRef<HTMLInputElement>(null);
	const keep = FOREVER[forever];
	const restored = defaultValue === null ? null : String(defaultValue);
	const shownBounds =
		defaultValue === null
			? boundsText({ min: bounds.min, max: bounds.max }, keep.label.toLowerCase(), unit)
			: boundsText(bounds, defaultValue, unit, keep.bounds);

	return (
		<SettingRow
			id={id}
			label={label}
			help={help}
			bounds={shownBounds}
			actions={
				<>
					{bounds.orForever ? (
						<Checkbox
							ref={checkbox}
							label={keep.label}
							name={keep.name(label)}
							checked={value === null}
							disabled={disabled}
							onChange={(kept) => onChange(kept ? null : String(defaultValue ?? bounds.min))}
						/>
					) : null}
					{value === restored || disabled ? null : (
						<RestoreButton
							label={label}
							onClick={onRestore ?? (() => onChange(restored))}
							focusTarget={() => (restored === null ? checkbox.current : input.current)}
						/>
					)}
				</>
			}
		>
			<span className="setting-number">
				<input
					ref={input}
					id={id}
					type="number"
					inputMode="numeric"
					required
					min={bounds.min}
					max={bounds.max}
					step={1}
					value={value ?? ""}
					disabled={disabled || value === null}
					aria-describedby={settingDescription(id)}
					onChange={(event) => onChange(event.target.value)}
				/>
				{unit ? <span className="muted">{unit}</span> : null}
			</span>
		</SettingRow>
	);
}
