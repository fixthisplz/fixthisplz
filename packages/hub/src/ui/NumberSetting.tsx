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

/**
 * One adjustable number of Settings (spec §9) as a `SettingRow`: the field within its bounds and its unit, the bounds
 * and default shown compactly, "Keep forever" (`keepsAll`: "Keep them all") where the bounds allow `null`, and Restore
 * the default while it differs. `value` is the text typed, `null` to keep forever.
 */
export function NumberSetting({
	label,
	help,
	unit,
	bounds,
	fallback,
	keepsAll = false,
	value,
	onChange,
}: {
	label: string;
	help: string;
	unit: string;
	bounds: SettingBounds;
	/** The default, and what "Keep forever" unchecked comes back to. */
	fallback: number;
	keepsAll?: boolean;
	value: string | null;
	onChange: (value: string | null) => void;
}) {
	const id = useId();
	const input = useRef<HTMLInputElement>(null);

	return (
		<SettingRow
			id={id}
			label={label}
			help={help}
			bounds={boundsText(bounds, fallback, unit, keepsAll ? text.orKeepAll : text.orKeepForever)}
			actions={
				<>
					{bounds.orForever ? (
						<Checkbox
							label={keepsAll ? text.keepAll : text.keepForever}
							name={keepsAll ? text.keepAllOf(label) : text.keepForeverOf(label)}
							checked={value === null}
							onChange={(forever) => onChange(forever ? null : String(fallback))}
						/>
					) : null}
					{value === String(fallback) ? null : (
						<RestoreButton label={label} onClick={() => onChange(String(fallback))} focusTarget={() => input.current} />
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
					disabled={value === null}
					aria-describedby={settingDescription(id)}
					onChange={(event) => onChange(event.target.value)}
				/>
				{unit ? <span className="muted">{unit}</span> : null}
			</span>
		</SettingRow>
	);
}
