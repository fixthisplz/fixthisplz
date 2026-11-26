import { Link } from "react-router";
import { messages } from "./messages.js";

const text = messages.reports.views;

/**
 * The List and Board links of the reports' top bar, the current one `aria-current`: both keep the address's query
 * (`search`), so switching view keeps the filters.
 */
export function ViewSwitch({ current, search }: { current: "list" | "board"; search: string }) {
	return (
		<nav className="view-switch" aria-label={text.label}>
			<Link className="view-link" to={`/reports${search}`} aria-current={current === "list" ? "page" : undefined}>
				{text.list}
			</Link>
			<Link className="view-link" to={`/board${search}`} aria-current={current === "board" ? "page" : undefined}>
				{text.board}
			</Link>
		</nav>
	);
}
