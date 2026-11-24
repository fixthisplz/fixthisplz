import { messages } from "../messages.js";
import { Screen } from "../Screen.js";

export function BoardPage() {
	return (
		<Screen title={messages.board.title}>
			<p className="muted">{messages.board.empty}</p>
		</Screen>
	);
}
