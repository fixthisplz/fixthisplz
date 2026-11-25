import type { ReactNode } from "react";
import { messages } from "./messages.js";
import { Screen } from "./Screen.js";
import { SectionsLayout } from "./SectionsLayout.js";

// The mockup's hub-wide settings, for admins; notifications, retention and e-mail join as their steps land.
const sections = [
	{ to: "/settings/team", label: messages.team.title },
	{ to: "/settings/tracker", label: messages.tracker.title },
];

/** The Settings screen of the mockup: `h1` "Settings", its sections nav, then the pane of one section. */
export function SettingsScreen({ pageTitle, children }: { pageTitle: string; children: ReactNode }) {
	const { settings } = messages;
	return (
		<Screen title={settings.title} documentTitle={`${pageTitle} · ${settings.title}`} className="screen flush">
			<SectionsLayout label={settings.sections} links={sections}>
				{children}
			</SectionsLayout>
		</Screen>
	);
}
