import type { ReactNode } from "react";
import { messages } from "./messages.js";

/** One screen of the main area: the document title, the top bar with its heading, then the content. */
export function Screen({ title, children }: { title: string; children: ReactNode }) {
	return (
		<>
			<title>{`${title} · ${messages.titleSuffix}`}</title>
			<div className="bar">
				<h1>{title}</h1>
			</div>
			<div className="screen">{children}</div>
		</>
	);
}
