import { messages } from "../messages.js";
import { Screen } from "../Screen.js";

export function SettingsPage() {
	return (
		<Screen title={messages.settings.title}>
			<p className="muted">{messages.settings.empty}</p>
		</Screen>
	);
}
