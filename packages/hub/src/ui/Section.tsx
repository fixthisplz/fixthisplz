import { type ReactNode, useId } from "react";
import { useFocusOnMount } from "./focus-handoff.js";

/** A section of a pane, named by its `h3`; with `focusOnMount`, the heading takes the focus as it comes on the page. */
export function Section({
	title,
	focusOnMount = false,
	children,
}: {
	title: string;
	focusOnMount?: boolean;
	children: ReactNode;
}) {
	const id = useId();
	const heading = useFocusOnMount<HTMLHeadingElement>(focusOnMount);
	return (
		<section aria-labelledby={id}>
			<h3 id={id} ref={heading} tabIndex={focusOnMount ? -1 : undefined}>
				{title}
			</h3>
			{children}
		</section>
	);
}
