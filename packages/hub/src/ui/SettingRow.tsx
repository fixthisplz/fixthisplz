import type { ReactNode } from "react";

/** The ids of a setting row's help and bounds, for its field's `aria-describedby`. */
export function settingDescription(id: string): string {
	return `${id}-help ${id}-bounds`;
}

/**
 * One adjustable value (spec §9): its label and one-line help on the left, the field and its actions on the right in
 * a wide pane, stacked in a narrow one; the bounds and default, when it has some, under the field. The field takes `id` and
 * `aria-describedby={settingDescription(id)}`; `group` names a row holding several fields (no single `label`).
 */
export function SettingRow({
	id,
	label,
	help,
	bounds,
	group = false,
	actions,
	children,
}: {
	id: string;
	label: string;
	help?: string;
	bounds?: string;
	group?: boolean;
	actions?: ReactNode;
	children: ReactNode;
}) {
	const text = (
		<div className="setting-text">
			{group ? (
				<span id={`${id}-label`} className="setting-name">
					{label}
				</span>
			) : (
				<label htmlFor={id} className="setting-name">
					{label}
				</label>
			)}
			<span id={`${id}-help`} className="hint setting-help">
				{help}
			</span>
		</div>
	);
	const field = (
		<div className="setting-field">
			<div className="setting-actions">
				{children}
				{actions}
			</div>
			{bounds ? (
				<span id={`${id}-bounds`} className="hint setting-bounds">
					{bounds}
				</span>
			) : null}
		</div>
	);
	if (!group) {
		return (
			<div className="setting-row">
				{text}
				{field}
			</div>
		);
	}
	return (
		// biome-ignore lint/a11y/useSemanticElements: a fieldset's legend cannot be a cell of the row's grid.
		<div className="setting-row" role="group" aria-labelledby={`${id}-label`} aria-describedby={settingDescription(id)}>
			{text}
			{field}
		</div>
	);
}
