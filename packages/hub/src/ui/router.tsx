import { createBrowserRouter, Navigate } from "react-router";
import { Gate } from "./Gate.js";
import { BoardPage } from "./pages/BoardPage.js";
import { InboxPage } from "./pages/InboxPage.js";
import { NotFoundPage } from "./pages/NotFoundPage.js";
import { ProfilePage } from "./pages/ProfilePage.js";
import { SettingsPage } from "./pages/SettingsPage.js";
import { SetupPage } from "./pages/SetupPage.js";
import { SignInPage } from "./pages/SignInPage.js";
import { Shell } from "./Shell.js";

/** Every route of the dashboard behind the routing guard: the public pages, then the app inside its shell. */
export const router = createBrowserRouter([
	{
		Component: Gate,
		children: [
			{ path: "/setup", Component: SetupPage },
			{ path: "/sign-in", Component: SignInPage },
			{
				path: "/",
				Component: Shell,
				children: [
					{ index: true, element: <Navigate to="/inbox" replace /> },
					{ path: "inbox", Component: InboxPage },
					{ path: "board", Component: BoardPage },
					{ path: "settings", Component: SettingsPage },
					{ path: "profile", Component: ProfilePage },
					{ path: "*", Component: NotFoundPage },
				],
			},
		],
	},
]);
