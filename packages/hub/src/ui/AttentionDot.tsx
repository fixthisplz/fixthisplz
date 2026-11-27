import { messages } from "./messages.js";

/** The warning dot (spec §9) beside a link: a soft signal of `GET /status` is raised; read as "Needs attention". */
export function AttentionDot() {
	return (
		<>
			<span className="attention-dot" aria-hidden="true" />
			<span className="sr">{messages.nav.needsAttention}</span>
		</>
	);
}
