import type { Preferences } from "../../shared/account.js";
import { Checkbox } from "../Checkbox.js";
import { FormAlert } from "../FormAlert.js";
import { messages } from "../messages.js";
import { useChangePreferences, usePreferencesQuery } from "../preferences.js";
import { SettingsScreen } from "../SettingsScreen.js";

const text = messages.preferences;

// One entry per option, in the order shown; keyboard shortcuts and the like join here.
const options: { key: keyof Preferences; label: string; hint: string }[] = [
	{ key: "closeReportOnClickOutside", label: text.closeOnClickOutside, hint: text.closeOnClickOutsideHint },
];

/** Spec §9: Settings → Preferences, each person's own options, each saved as soon as it changes. */
export function PreferencesPage() {
	const preferences = usePreferencesQuery();
	const change = useChangePreferences();
	return (
		<SettingsScreen pageTitle={text.title}>
			<div className="pane-head">
				<h2>{text.title}</h2>
			</div>
			<p className="pane-intro">{text.intro}</p>
			{/* Never the defaults in place of the stored options: the page would misstate the person's choices. */}
			{preferences.isPending ? <p className="muted">{messages.loading}</p> : null}
			<FormAlert error={preferences.error ?? change.error} />
			{preferences.data ? (
				<ul className="stack preferences">
					{options.map(({ key, label, hint }) => (
						<li key={key}>
							<Checkbox
								label={label}
								hint={hint}
								checked={preferences.data[key]}
								onChange={(checked) => change.mutate({ [key]: checked })}
							/>
						</li>
					))}
				</ul>
			) : null}
		</SettingsScreen>
	);
}
