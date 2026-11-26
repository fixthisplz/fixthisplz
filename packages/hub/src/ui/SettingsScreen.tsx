import type { ReactNode } from "react";
import { Navigate } from "react-router";
import { messages } from "./messages.js";
import { Screen } from "./Screen.js";
import { SectionsLayout } from "./SectionsLayout.js";
import { useMe } from "./session.js";

// The mockup's settings: the hub-wide ones for admins (notifications, retention and e-mail join as their steps land),
// then each person's own. Each project's statuses and priorities are a topic of its own page.
const sections = [
	{ to: "/settings/team", label: messages.team.title, adminOnly: true },
	{ to: "/settings/preferences", label: messages.preferences.title, adminOnly: false },
];

/** The settings sections the signed-in user sees, in order. */
function useSections() {
	const isAdmin = useMe().user.role === "admin";
	return sections.filter(({ adminOnly }) => isAdmin || !adminOnly);
}

/**
 * The Settings screen of the mockup, for every signed-in user (admins also get the hub-wide sections): `h1`
 * "Settings", its sections nav, then the pane of one section.
 */
export function SettingsScreen({ pageTitle, children }: { pageTitle: string; children: ReactNode }) {
	const { settings } = messages;
	return (
		<Screen title={settings.title} documentTitle={`${pageTitle} · ${settings.title}`} className="screen flush">
			<SectionsLayout label={settings.sections} links={useSections()}>
				{children}
			</SectionsLayout>
		</Screen>
	);
}

/** `/settings`: the first section the user sees, as in the mockup (Team for an admin, Preferences for a member). */
export function SettingsIndex() {
	const [first] = useSections();
	return <Navigate to={first?.to ?? "/"} replace />;
}
