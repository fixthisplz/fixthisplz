import { z } from "zod";

/** The hub's two roles (spec §6.3). */
export const roleSchema = z.enum(["admin", "member"]);

/** The signed-in user and the CSRF token to send in `X-CSRF-Token` on every write (spec §9). */
export const meSchema = z.object({
	user: z.object({ id: z.string(), name: z.string(), email: z.string(), role: roleSchema }),
	csrfToken: z.string(),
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
