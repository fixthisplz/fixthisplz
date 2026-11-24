import { z } from "zod";

/** The three areas of a member's rights on a project (spec §6.3). */
export const accessAreas = ["reports", "settings", "notifications"] as const;

export type AccessArea = (typeof accessAreas)[number];

/** A member's levels in one area; `write` includes `read`. */
export const accessLevels = ["none", "read", "write"] as const;

export const accessLevelSchema = z.enum(accessLevels);

export type AccessLevel = z.infer<typeof accessLevelSchema>;

/** A member's rights on one project, or on every project. */
export const rightsSchema = z.object({
	reports: accessLevelSchema,
	settings: accessLevelSchema,
	notifications: accessLevelSchema,
});

export type Rights = z.infer<typeof rightsSchema>;

/**
 * What a member may see and change (spec §6.3): one set of rights on every project, also those created later, or
 * one set per chosen project. An empty selection is refused, so it can never be read as "every project".
 */
export const memberAccessSchema = z.discriminatedUnion("scope", [
	z.object({ scope: z.literal("all"), rights: rightsSchema }),
	z.object({
		scope: z.literal("projects"),
		projects: z
			.array(z.object({ projectId: z.number().int().positive(), rights: rightsSchema }))
			.min(1)
			.refine((projects) => new Set(projects.map((project) => project.projectId)).size === projects.length, {
				message: "Each project at most once",
			}),
	}),
]);

export type MemberAccess = z.infer<typeof memberAccessSchema>;
