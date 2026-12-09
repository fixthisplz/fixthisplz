import { limits, normalizeMaskedParam } from "@fixthisplz/schema";
import { z } from "zod";
import { rightsSchema } from "./access.js";
import { projectColors } from "./project-colors.js";
import { widgetDisplaySchema } from "./widget-display.js";

/** A word of a masking setting, as `normalizeMaskedParam()` keeps it (trimmed, lowercased). */
const maskedParamSchema = z
	.string()
	.describe("A word: a query parameter whose name contains it is masked")
	.transform((name, context) => {
		const normalized = normalizeMaskedParam(name);
		if (normalized === null) {
			context.addIssue({
				code: "custom",
				message: `1 to ${limits.maskedParamLength} characters, without spaces or & = # ?`,
			});
			return z.NEVER;
		}
		return normalized;
	});

/**
 * A project's masking setting as a PATCH sends it: on or off, and at most `limits.maskedParams` words, each
 * normalised, the repeated ones dropped (first order kept).
 */
export const maskingSchema = z.object({
	enabled: z.boolean().describe("Off: nothing is masked, by the widget or the hub"),
	keys: z
		.array(maskedParamSchema)
		.max(limits.maskedParams)
		.transform((keys) => [...new Set(keys)]),
});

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
			/** The URL the widget's `settingsUrl` option takes: where it reads the masking setting. */
			settingsUrl: z.string(),
			/** The widget's build served by this hub (`/widget.js`), the version it was built with. */
			widgetUrl: z.string(),
			/** Until when the replaced key still works, or null when no replaced key does. */
			previousKeyExpiresAt: z.string().nullable(),
		})
		.nullable(),
	/** What the widget and the hub mask in the project's reports; null unless the caller can read its settings. */
	masking: z.object({ enabled: z.boolean(), keys: z.array(z.string()) }).nullable(),
	/** The widget's display and appearance as they apply, defaults included; null unless the caller can read its settings. */
	widgetDisplay: widgetDisplaySchema.nullable(),
});

export type Project = z.infer<typeof projectSchema>;
