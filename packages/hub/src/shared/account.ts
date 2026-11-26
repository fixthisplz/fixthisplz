import { z } from "zod";

/** The hub's two roles (spec §6.3). */
export const roleSchema = z.enum(["admin", "member"]);

/**
 * The signed-in user, the CSRF token to send in `X-CSRF-Token` on every write, the hub's name for the rail and how
 * often the bell asks for its unread count (spec §9, §10.2).
 */
export const meSchema = z.object({
	user: z.object({ id: z.string(), name: z.string(), email: z.string(), role: roleSchema }),
	csrfToken: z.string(),
	hub: z.object({ name: z.string(), notificationRefreshSeconds: z.number().int() }),
});

export type Me = z.infer<typeof meSchema>;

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
});

export type Preferences = z.infer<typeof preferencesSchema>;

/** A change of some of one's options: at least one, the others kept. */
export const preferencesPatchSchema = preferencesSchema
	.partial()
	.strict()
	.refine((patch) => Object.keys(patch).length > 0, { message: "Change at least one option" });

export type PreferencesPatch = z.infer<typeof preferencesPatchSchema>;

/** The options of someone who never changed one; the same as the `user_preferences` columns' defaults. */
export const DEFAULT_PREFERENCES: Preferences = { closeReportOnClickOutside: false };
