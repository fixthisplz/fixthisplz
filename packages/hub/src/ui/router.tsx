import { createBrowserRouter, Navigate } from "react-router";
import { Gate } from "./Gate.js";
import { BoardPage } from "./pages/BoardPage.js";
import { InboxPage } from "./pages/InboxPage.js";
import { InvitationPage } from "./pages/InvitationPage.js";
import { NotFoundPage } from "./pages/NotFoundPage.js";
import { PreferencesPage } from "./pages/PreferencesPage.js";
import { ProfilePage } from "./pages/ProfilePage.js";
import { ProjectPage } from "./pages/ProjectPage.js";
import { ProjectsPage } from "./pages/ProjectsPage.js";
import { ReportsPage } from "./pages/ReportsPage.js";
import { SetupPage } from "./pages/SetupPage.js";
import { SignInPage } from "./pages/SignInPage.js";
import { TeamPage } from "./pages/TeamPage.js";
import { SettingsIndex } from "./SettingsScreen.js";
import { Shell } from "./Shell.js";
import { INVITATION_PATH } from "./session.js";

/** Every route of the dashboard behind the routing guard: the public pages, then the app inside its shell. */
export const router = createBrowserRouter([
	{
		Component: Gate,
		children: [
			{ path: "/setup", Component: SetupPage },
			{ path: "/sign-in", Component: SignInPage },
			{ path: `${INVITATION_PATH}:token`, Component: InvitationPage },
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
					{ path: "projects", Component: ProjectsPage },
					// One route per topic; without one, or with one the caller may not see, the page picks the first.
					{ path: "projects/:id/:topic?", Component: ProjectPage },
					// Settings opens on the first section the user sees, as in the mockup.
					{ path: "settings", Component: SettingsIndex },
					{ path: "settings/team", Component: TeamPage },
					{ path: "settings/preferences", Component: PreferencesPage },
					// One route per topic; without one, or with an unknown one, the page opens the first (account).
					{ path: "profile/:topic?", Component: ProfilePage },
					{ path: "*", Component: NotFoundPage },
				],
			},
		],
	},
]);
