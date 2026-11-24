import type { HubErrorCode } from "../shared/errors.js";
import { ApiError } from "./api.js";

// Every text of the dashboard. English for now; French comes as a second object of the same `Messages` shape,
// picked from the profile, then the browser (spec §9).
const en = {
	/** The BCP 47 tag dates and numbers are formatted in. */
	locale: "en",
	brand: "FixThisPlz",
	skipToContent: "Skip to content",
	titleSuffix: "FixThisPlz",
	loading: "Loading…",
	retry: "Try again",
	nav: {
		label: "Main",
		triage: "Triage",
		inbox: "Inbox",
		board: "Board",
		settings: "Settings",
		profile: "Your profile",
		signOut: "Sign out",
	},
	theme: {
		light: "Light",
		dark: "Dark",
		toLight: "Switch to the light theme",
		toDark: "Switch to the dark theme",
	},
	publicArt: "Fix this, plz.",
	fields: {
		name: "Name",
		email: "E-mail",
		password: "Password",
		passwordHint: "At least 12 characters. A few unrelated words make a strong one.",
	},
	setup: {
		title: "Set up your hub",
		intro: "Create the first admin account. Others join later by invitation.",
		code: "Setup code",
		codeHint: "Printed once in the server log when the hub started.",
		submit: "Create the admin account",
		pending: "Creating the account…",
	},
	signIn: {
		title: "Sign in to your hub",
		submit: "Sign in",
		pending: "Signing in…",
		noAccount: "No account yet? Ask an admin of this hub for an invitation.",
	},
	profile: {
		title: "Profile",
		nameHeading: "Your name",
		nameIntro: "Shown to your team on reports and in the history.",
		saveName: "Save the name",
		nameSaved: "Name saved.",
		passwordHeading: "Password",
		passwordWarning: "Changing your password signs you out everywhere else: every other browser and device.",
		currentPassword: "Current password",
		newPassword: "New password",
		changePassword: "Change the password",
		passwordChanged: "Password changed. Your other sessions have ended.",
		sessionsHeading: "Where you are signed in",
		sessionsIntro: "End a session you do not recognise, or one on a device you no longer use.",
		device: "Device",
		signedInAt: "Signed in",
		lastActive: "Last active",
		thisBrowser: "This browser",
		revoke: "Sign out",
		revokeLabel: (device: string) => `Sign out the session on ${device}`,
		sessionEnded: "Session ended.",
		unknownBrowser: "Unknown browser",
		deviceOn: (browser: string, system: string) => `${browser} on ${system}`,
		saving: "Saving…",
	},
	errors: {
		hub_sign_in_failed: "Wrong e-mail or password.",
		hub_sign_in_locked:
			"Too many failed sign-ins for this account or from this network. Signing in is paused for 15 minutes.",
		hub_setup_code_invalid: "Wrong setup code. Copy it from the server log, where the hub printed it at start-up.",
		hub_setup_closed: "This hub already has its admin. Sign in, or ask them for an invitation.",
		hub_password_invalid: "The current password is wrong.",
		hub_invalid_request: "Some fields are not valid. Check them and try again.",
		hub_not_found: "This no longer exists. Reload the page.",
		hub_csrf_invalid: "Your session changed in another tab. Reload the page, then try again.",
		hub_origin_refused: "This request did not come from the hub's own pages. Reload the page, then try again.",
		hub_unauthenticated: "You are signed out. Reload the page to sign in again.",
		hub_internal_error: "The hub hit an unexpected error. Try again; if it keeps happening, check the hub's log.",
		unexpected: "Something went wrong. Check your connection and try again.",
	} satisfies Partial<Record<HubErrorCode, string>> & { unexpected: string },
	inbox: { title: "Inbox", empty: "Reports to triage will appear here." },
	board: { title: "Board", empty: "One column per status will appear here." },
	settings: { title: "Settings", empty: "Statuses, priorities and hub settings will appear here." },
	notFound: { title: "Page not found", body: "This page does not exist.", back: "Back to the inbox" },
};

export type Messages = typeof en;

/** The messages of the dashboard's language. */
export const messages: Messages = en;

/** The dashboard's text for a failed request: by its `hub_*` code, never the server's own wording. */
export function errorMessage(error: unknown): string {
	const { errors } = messages;
	if (error instanceof ApiError && Object.hasOwn(errors, error.code)) return errors[error.code as keyof typeof errors];
	return errors.unexpected;
}
