import { z } from "zod";
import { lastBackupSchema } from "./backups.js";

/** `GET /status`: the soft signals of spec §12, which never fail readiness (admin). */
export const hubStatusSchema = z.object({
	version: z.string(),
	disk: z.object({ freeBytes: z.number().int(), low: z.boolean() }),
	jobs: z.object({
		dead: z.number().int(),
		oldestDueSeconds: z.number().int().nullable().describe("How long the oldest job due has waited; null: none"),
	}),
	backup: z.object({ last: lastBackupSchema.nullable(), nextAt: z.iso.datetime().nullable() }),
	rotation: z.object({ inProgress: z.boolean() }),
});
export type HubStatus = z.infer<typeof hubStatusSchema>;

/** Whether Settings shows its warning dot: the free space is low, or the last backup failed. */
export const needsAttention = (status: HubStatus): boolean =>
	status.disk.low || status.backup.last?.result === "failed";
