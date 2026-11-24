import type { ReactNode } from "react";
import { messages } from "./messages.js";

/** The mockup's sign-in layout for the public pages: the brand's capture corners on the left, the form on the right. */
export function PublicScreen({ title, children }: { title: string; children: ReactNode }) {
	return (
		<div className="public">
			<title>{`${title} · ${messages.titleSuffix}`}</title>
			<div className="art">
				<svg viewBox="0 0 400 300" aria-hidden="true">
					<path
						d="M10 60 V10 H60 M340 10 H390 V60 M390 240 V290 H340 M60 290 H10 V240"
						fill="none"
						stroke="#b696ff"
						strokeWidth="10"
						strokeLinecap="round"
						strokeLinejoin="round"
					/>
				</svg>
				<p aria-hidden="true">{messages.publicArt}</p>
			</div>
			<main className="form-side">
				<h1>{title}</h1>
				{children}
			</main>
		</div>
	);
}
