import { type ReactNode, useId } from "react";

/** A section of a pane, named by its `h3`. */
export function Section({ title, children }: { title: string; children: ReactNode }) {
	const id = useId();
	return (
		<section aria-labelledby={id}>
			<h3 id={id}>{title}</h3>
			{children}
		</section>
	);
}
