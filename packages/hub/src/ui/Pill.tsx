import type { ReactNode } from "react";

/**
 * A chosen item as a pill with a × button that removes it: named by `removeLabel`, shown on hover and focus, always on
 * touch screens and narrow ones. Put pills in a `<ul className="pills">`; each renders its `<li>`.
 */
export function Pill({
	children,
	removeLabel,
	onRemove,
}: {
	children: ReactNode;
	removeLabel: string;
	onRemove: () => void;
}) {
	return (
		<li className="pill">
			{children}
			<button type="button" aria-label={removeLabel} onClick={onRemove}>
				<span aria-hidden="true">×</span>
			</button>
		</li>
	);
}
