import { z } from "zod";
import { rightsSchema } from "./access.js";
import { projectColors } from "./project-colors.js";

/** A project as the management API answers it, with the caller's own rights on it. */
export const projectSchema = z.object({
	id: z.number().int(),
	name: z.string(),
	color: z.enum(projectColors),
	createdAt: z.string(),
	/** Set while the project is archived: it receives no report and stays readable (spec §8). */
	archivedAt: z.string().nullable(),
	/** What the caller may do on it, as `can()` decides. */
	rights: rightsSchema,
	/** The widget's key and endpoint; null unless the caller can read the project's settings (spec §6.3). */
	key: z
		.object({
			publicKey: z.string(),
			/** The URL the widget's `endpoint` option takes. */
			endpoint: z.string(),
			/** Until when the replaced key still works, or null when no replaced key does. */
			previousKeyExpiresAt: z.string().nullable(),
		})
		.nullable(),
});

export type Project = z.infer<typeof projectSchema>;
