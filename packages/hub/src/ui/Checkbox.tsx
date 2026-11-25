import { useId } from "react";

/**
 * A checkbox drawn by the dashboard (styles.css) around the real input, which keeps the keyboard (Space), the label
 * and the screen readers' checked state; the hint is its description. Controlled: `onChange` gets the new state.
 */
export function Checkbox({
	label,
	hint,
	checked,
	disabled,
	onChange,
}: {
	label: string;
	hint?: string;
	checked: boolean;
	disabled?: boolean;
	onChange: (checked: boolean) => void;
}) {
	const id = useId();
	return (
		<div className="checkbox">
			<input
				id={id}
				type="checkbox"
				checked={checked}
				disabled={disabled}
				aria-describedby={hint ? `${id}-hint` : undefined}
				onChange={(event) => onChange(event.currentTarget.checked)}
			/>
			<span>
				<label htmlFor={id}>{label}</label>
				{hint ? (
					<span id={`${id}-hint`} className="hint">
						{hint}
					</span>
				) : null}
			</span>
		</div>
	);
}
