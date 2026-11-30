import { z } from "zod";
import { LANGUAGES } from "./languages.js";

/** The hub's two roles (spec §6.3). */
export const roleSchema = z.enum(["admin", "member"]);

/** A language of the dashboard and the e-mails (spec §9). */
export const languageSchema = z.enum(LANGUAGES);

/**
 * The signed-in user with their language (`language` resolved, `languageChoice` null for automatic), the CSRF token
 * to send in `X-CSRF-Token` on every write, the hub's name for the rail and how often the bell asks for its unread
 * count (spec §9, §10.2), one's two-factor (§6.2) and whether tips are shown (§9).
 */
export const meSchema = z.object({
	user: z.object({
		id: z.string(),
		name: z.string(),
		email: z.string(),
		role: roleSchema,
		language: languageSchema,
		languageChoice: languageSchema.nullable(),
	}),
	csrfToken: z.string().nullable().describe("The session's token for writes (`X-CSRF-Token`); null with an API key"),
	hub: z.object({ name: z.string(), notificationRefreshSeconds: z.number().int() }),
	twoFactor: z
		.object({ enabled: z.boolean(), required: z.boolean() })
		.describe("`required`: the hub requires two-factor of admins and this one has none; only its setup is open"),
	tips: z.object({ enabled: z.boolean() }).describe("Whether tips are shown: the hub's setting and one's own"),
});

export type Me = z.infer<typeof meSchema>;

/** What a right password or sign-in link answers: `Me`, or `{ twoFactor: true }` when the account's code comes next. */
export const signInAnswerSchema = z.union([
	meSchema,
	z.object({ twoFactor: z.literal(true).describe("Send the code to `POST /sign-in/two-factor` next") }),
]);

export type SignInAnswer = z.infer<typeof signInAnswerSchema>;

/** One of the user's sign-in sessions, as the profile lists them; never its token. */
export const sessionInfoSchema = z.object({
	id: z.string(),
	createdAt: z.iso.datetime(),
	lastActiveAt: z.iso.datetime(),
	userAgent: z.string().nullable(),
	/** The session of the browser asking. */
	current: z.boolean(),
});

export type SessionInfo = z.infer<typeof sessionInfoSchema>;

/** One person's dashboard options (spec §9), each with its stored value or its default. */
export const preferencesSchema = z.object({
	/** Whether a click outside the open report closes it; otherwise its ✕ button or Escape does. */
	closeReportOnClickOutside: z.boolean(),
	/** Whether the good-practice tips are shown (spec §9); the hub can also hide them for everyone. */
	showTips: z.boolean(),
});

export type Preferences = z.infer<typeof preferencesSchema>;

/** A change of some of one's options: at least one, the others kept. */
export const preferencesPatchSchema = preferencesSchema
	.partial()
	.strict()
	.refine((patch) => Object.keys(patch).length > 0, { message: "Change at least one option" });

export type PreferencesPatch = z.infer<typeof preferencesPatchSchema>;

/** The options of someone who never changed one; the same as the `user_preferences` columns' defaults. */
export const DEFAULT_PREFERENCES: Preferences = { closeReportOnClickOutside: false, showTips: true };
