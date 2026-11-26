// Without Zod, so the dashboard can import these without bundling it.

/** The two e-mailed links of spec §6.2. */
export type LinkKind = "passwordReset" | "signInLink";

/**
 * Where each e-mailed link leads: the dashboard's page at `<FIXTHISPLZ_URL><path><token>`, which uses the token only
 * when its button is clicked, so a mail scanner opening the link does not use it up.
 */
export const EMAILED_LINK_PATHS: Record<LinkKind, string> = {
	passwordReset: "/reset-password/",
	signInLink: "/sign-in/link/",
};
