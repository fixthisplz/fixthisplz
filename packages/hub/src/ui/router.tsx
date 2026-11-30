import { createBrowserRouter, Navigate } from "react-router";
import { API_DOCS_PATH } from "../shared/api-snippets.js";
import { EMAILED_LINK_PATHS } from "../shared/email-links.js";
import { Gate } from "./Gate.js";
import { ApiDocsPage } from "./pages/ApiDocsPage.js";
import { AuditSettingsPage } from "./pages/AuditSettingsPage.js";
import { BackupSettingsPage } from "./pages/BackupSettingsPage.js";
import { BoardPage } from "./pages/BoardPage.js";
import { EmailSettingsPage } from "./pages/EmailSettingsPage.js";
import { GeneralSettingsPage } from "./pages/GeneralSettingsPage.js";
import { InboxPage } from "./pages/InboxPage.js";
import { InvitationPage } from "./pages/InvitationPage.js";
import { JobsSettingsPage } from "./pages/JobsSettingsPage.js";
import { LinkRequestPage } from "./pages/LinkRequestPage.js";
import { NotFoundPage } from "./pages/NotFoundPage.js";
import { NotificationsPage } from "./pages/NotificationsPage.js";
import { PreferencesPage } from "./pages/PreferencesPage.js";
import { PrivacySettingsPage } from "./pages/PrivacySettingsPage.js";
import { ProfilePage } from "./pages/ProfilePage.js";
import { ProjectPage } from "./pages/ProjectPage.js";
import { ProjectsPage } from "./pages/ProjectsPage.js";
import { ReportsPage } from "./pages/ReportsPage.js";
import { ResetPasswordPage } from "./pages/ResetPasswordPage.js";
import { SecuritySettingsPage } from "./pages/SecuritySettingsPage.js";
import { SetupPage } from "./pages/SetupPage.js";
import { SignInLinkPage } from "./pages/SignInLinkPage.js";
import { SignInPage } from "./pages/SignInPage.js";
import { TeamPage } from "./pages/TeamPage.js";
import { WebhookSettingsPage } from "./pages/WebhookSettingsPage.js";
import { SettingsIndex } from "./SettingsScreen.js";
import { Shell } from "./Shell.js";
import { INVITATION_PATH, LINK_REQUEST_PATHS } from "./session.js";

/** Every route of the dashboard behind the routing guard: the public pages, then the app inside its shell. */
export const router = createBrowserRouter([
	{
		Component: Gate,
		children: [
			{ path: API_DOCS_PATH, Component: ApiDocsPage },
			{ path: "/setup", Component: SetupPage },
			{ path: "/sign-in", Component: SignInPage },
			{ path: `${INVITATION_PATH}:token`, Component: InvitationPage },
			{ path: LINK_REQUEST_PATHS.passwordReset, element: <LinkRequestPage kind="passwordReset" /> },
			{ path: LINK_REQUEST_PATHS.signInLink, element: <LinkRequestPage kind="signInLink" /> },
			{ path: `${EMAILED_LINK_PATHS.passwordReset}:token`, Component: ResetPasswordPage },
			{ path: `${EMAILED_LINK_PATHS.signInLink}:token`, Component: SignInLinkPage },
			{
				path: "/",
				Component: Shell,
				children: [
					{ index: true, element: <Navigate to="/inbox" replace /> },
					// The open report in the address, beside the list (one component, so the list keeps its state).
					{ path: "inbox/:reportId?", Component: InboxPage },
					// Every report, whatever its status: where a triaged one is found again.
					{ path: "reports/:reportId?", Component: ReportsPage },
					// The open report in the address, beside the board.
					{ path: "board/:reportId?", Component: BoardPage },
					// The bell's full page; `?unread=true` keeps the unread ones.
					{ path: "notifications", Component: NotificationsPage },
					{ path: "projects", Component: ProjectsPage },
					// A webhook's delivery log, inside the project's Notifications topic.
					{ path: "projects/:id/notifications/:webhookId", Component: ProjectPage },
					// One route per topic; without one, or with one the caller may not see, the page picks the first.
					{ path: "projects/:id/:topic?", Component: ProjectPage },
					// Settings opens on the first section the user sees, as in the mockup.
					{ path: "settings", Component: SettingsIndex },
					{ path: "settings/team", Component: TeamPage },
					{ path: "settings/general", Component: GeneralSettingsPage },
					{ path: "settings/email", Component: EmailSettingsPage },
					{ path: "settings/webhooks", Component: WebhookSettingsPage },
					{ path: "settings/jobs", Component: JobsSettingsPage },
					{ path: "settings/privacy", Component: PrivacySettingsPage },
					{ path: "settings/security", Component: SecuritySettingsPage },
					{ path: "settings/audit", Component: AuditSettingsPage },
					{ path: "settings/backups", Component: BackupSettingsPage },
					{ path: "settings/preferences", Component: PreferencesPage },
					// One route per topic; without one, or with an unknown one, the page opens the first (account).
					{ path: "profile/:topic?", Component: ProfilePage },
					{ path: "*", Component: NotFoundPage },
				],
			},
		],
	},
]);
