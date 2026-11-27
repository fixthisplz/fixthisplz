import { z } from "zod";

/** The kinds of backup (spec §12): the daily maintenance's, Back up now's, the copy made before a migration. */
export const backupKinds = ["daily", "manual", "before-migration"] as const;
export type BackupKind = (typeof backupKinds)[number];

/** One file of `backups/`. */
export const backupFileSchema = z.object({
	name: z.string(),
	kind: z.enum(backupKinds),
	at: z.iso.datetime().describe("When the file was written"),
	sizeBytes: z.number().int(),
});
export type BackupFile = z.infer<typeof backupFileSchema>;

/** The last backup run, as the audit recorded it (`backup.created` or `backup.failed`). */
export const lastBackupSchema = z.object({
	at: z.iso.datetime(),
	result: z.enum(["created", "failed"]),
	name: z.string().nullable(),
	error: z.string().nullable().describe("Why it failed, never a path"),
});
export type LastBackup = z.infer<typeof lastBackupSchema>;

/** Where the backups stand: the last run, the next daily one (null while it is off), the free disk space. */
export const backupStatusSchema = z.object({
	last: lastBackupSchema.nullable(),
	nextAt: z.iso.datetime().nullable(),
	freeBytes: z.number().int(),
	lowDisk: z.boolean().describe("Under the low disk space warning of Settings → Backups"),
});
export type BackupStatus = z.infer<typeof backupStatusSchema>;

/** `GET /backups`: the files, newest first, and where the backups stand. */
export const backupListSchema = backupStatusSchema.extend({ backups: z.array(backupFileSchema) });
export type BackupList = z.infer<typeof backupListSchema>;
