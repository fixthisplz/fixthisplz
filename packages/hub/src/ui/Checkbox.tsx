import { type Ref, useId } from "react";

/**
 * A checkbox drawn by the dashboard (styles.css) around the real input, which keeps the keyboard (Space), the label
 * and the screen readers' checked state; the hint is its description; `name`, starting with the label, replaces it
 * for screen readers when the label alone is ambiguous. Controlled: `onChange` gets the new state; `ref` is the input's.
 */
export function Checkbox({
	label,
	name,
	hint,
	checked,
	disabled,
	onChange,
	ref,
}: {
	label: string;
	name?: string;
	hint?: string;
	checked: boolean;
	disabled?: boolean;
	onChange: (checked: boolean) => void;
	ref?: Ref<HTMLInputElement>;
}) {
	const id = useId();
	return (
		<div className="checkbox">
			<input
				ref={ref}
				id={id}
				type="checkbox"
				checked={checked}
				disabled={disabled}
				aria-label={name}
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
