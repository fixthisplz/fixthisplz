import { messages } from "../messages.js";
import { Screen } from "../Screen.js";

export function InboxPage() {
	return (
		<Screen title={messages.inbox.title}>
			<p className="muted">{messages.inbox.empty}</p>
		</Screen>
	);
}
