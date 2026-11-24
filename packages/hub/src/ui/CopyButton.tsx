import { useState } from "react";
import { messages } from "./messages.js";

type Outcome = "copied" | "failed" | null;

/** Copies `text` to the clipboard and says so in a polite live region; `label` names what it copies for screen readers. */
export function CopyButton({ text, label }: { text: string; label: string }) {
	const [outcome, setOutcome] = useState<Outcome>(null);

	function copy(): void {
		// The clipboard exists only in a secure context (https or localhost); elsewhere the text stays selectable.
		Promise.resolve()
			.then(() => navigator.clipboard.writeText(text))
			.then(
				() => setOutcome("copied"),
				() => setOutcome("failed"),
			);
	}

	return (
		<span className="copy">
			<button type="button" className="btn" aria-label={label} onClick={copy}>
				{messages.copy.copy}
			</button>
			<span role="status" className="hint">
				{outcome ? messages.copy[outcome] : null}
			</span>
		</span>
	);
}
