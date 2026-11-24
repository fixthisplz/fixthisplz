import type { ReactNode } from "react";
import { messages } from "./messages.js";

/**
 * One screen of the main area: the document title, the top bar with its heading and actions, then the content.
 * `documentTitle` names a sub-page more precisely than the heading (a project's topic under its name).
 */
export function Screen({
	title,
	documentTitle = title,
	heading = title,
	actions,
	className = "screen",
	children,
}: {
	title: string;
	documentTitle?: string;
	/** What the `h1` shows when more than the title (a project's colour dot before its name). */
	heading?: ReactNode;
	/** Buttons at the end of the top bar ("New project"). */
	actions?: ReactNode;
	/** `screen`, or `screen flush` for a layout that draws its own margins (`SectionsLayout`). */
	className?: string;
	children: ReactNode;
}) {
	return (
		<>
			<title>{`${documentTitle} · ${messages.titleSuffix}`}</title>
			<div className="bar">
				<h1>{heading}</h1>
				{actions ? <div className="bar-actions">{actions}</div> : null}
			</div>
			<div className={className}>{children}</div>
		</>
	);
}
