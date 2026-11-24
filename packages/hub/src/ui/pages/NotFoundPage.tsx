import { Link } from "react-router";
import { messages } from "../messages.js";
import { Screen } from "../Screen.js";

export function NotFoundPage() {
	return (
		<Screen title={messages.notFound.title}>
			<p>{messages.notFound.body}</p>
			<p>
				<Link to="/inbox">{messages.notFound.back}</Link>
			</p>
		</Screen>
	);
}
