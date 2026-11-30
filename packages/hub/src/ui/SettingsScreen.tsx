import type { ReactNode } from "react";
import { Navigate } from "react-router";
import { messages } from "./messages.js";
import { Screen } from "./Screen.js";
import { SectionsLayout } from "./SectionsLayout.js";
import { useMe } from "./session.js";
import { useNeedsAttention } from "./status-queries.js";

// Spec §9: the hub-wide sections for admins, each one subject with one Save, then each person's own. Each project's
// statuses and priorities are a topic of its own page.
const sections = [
	{ to: "/settings/team", label: messages.team.title, adminOnly: true },
	{ to: "/settings/general", label: messages.generalSettings.title, adminOnly: true },
	{ to: "/settings/email", label: messages.settings.email.title, adminOnly: true },
	{ to: "/settings/webhooks", label: messages.settings.webhooks.title, adminOnly: true },
	{ to: "/settings/jobs", label: messages.settings.jobs.title, adminOnly: true },
	{ to: "/settings/privacy", label: messages.privacySettings.title, adminOnly: true },
	{ to: "/settings/security", label: messages.securitySettings.title, adminOnly: true },
	{ to: "/settings/audit", label: messages.audit.title, adminOnly: true },
	{ to: "/settings/backups", label: messages.backupSettings.title, adminOnly: true },
	{ to: "/settings/preferences", label: messages.preferences.title, adminOnly: false },
];

/** The settings sections the signed-in user sees, in order; Backups with the warning dot while it applies. */
function useSections() {
	const isAdmin = useMe().user.role === "admin";
	const attention = useNeedsAttention();
	return sections
		.filter(({ adminOnly }) => isAdmin || !adminOnly)
		.map((section) => ({ ...section, attention: attention && section.to === "/settings/backups" }));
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

/**
 * A hub-wide section for admins (a member is sent to Preferences): the Settings screen with the section's `h2`, its
 * intro, then its content.
 */
export function AdminSettingsPane({ title, intro, children }: { title: string; intro: string; children: ReactNode }) {
	if (useMe().user.role !== "admin") return <Navigate to="/settings/preferences" replace />;
	return (
		<SettingsScreen pageTitle={title}>
			<div className="pane-head">
				<h2>{title}</h2>
			</div>
			<p className="pane-intro">{intro}</p>
			{children}
		</SettingsScreen>
	);
}

/** `/settings`: the first section the user sees, as in the mockup (Team for an admin, Preferences for a member). */
export function SettingsIndex() {
	const [first] = useSections();
	return <Navigate to={first?.to ?? "/"} replace />;
}
