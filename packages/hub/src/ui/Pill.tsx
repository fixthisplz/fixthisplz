import type { ReactNode } from "react";

/**
 * A chosen item as a pill. With `onRemove`, a × button removes it: named by `removeLabel`, shown on hover and focus,
 * always on touch screens and narrow ones; without, the pill is read-only. Put pills in a `<ul className="pills">`;
 * each renders its `<li>`.
 */
export function Pill({
	children,
	removeLabel,
	onRemove,
}: { children: ReactNode } & (
	| { removeLabel: string; onRemove: () => void }
	| { removeLabel?: undefined; onRemove?: undefined }
)) {
	return (
		<li className="pill">
			{children}
			{onRemove ? (
				<button type="button" aria-label={removeLabel} onClick={onRemove}>
					<span aria-hidden="true">×</span>
				</button>
			) : null}
		</li>
	);
}
