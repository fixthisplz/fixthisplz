import { like, sql } from "drizzle-orm";
import type { z } from "zod";
import {
	type BackupSettingsPatch,
	backupSettingsSchema,
	type DeliverySettingsPatch,
	deliverySettingsSchema,
	type GeneralSettingsPatch,
	type PasswordSettingsPatch,
	type PrivacySettingsPatch,
	passwordSettingsSchema,
	privacySettingsSchema,
	type SecuritySettingsPatch,
	securitySettingsSchema,
} from "../shared/settings.js";
import {
	type BackupSettings,
	DEFAULT_BACKUP_SETTINGS,
	DEFAULT_DELIVERY_SETTINGS,
	DEFAULT_GENERAL_SETTINGS,
	DEFAULT_PASSWORD_SETTINGS,
	DEFAULT_PRIVACY_SETTINGS,
	DEFAULT_SECURITY_SETTINGS,
	type DeliverySettings,
	type GeneralSettings,
	type PasswordSettings,
	type PrivacySettings,
	type SecuritySettings,
} from "../shared/settings-values.js";
import type { HubDatabase } from "./db/database.js";
import { settings } from "./db/schema/index.js";
import type { EmailHub } from "./notify/email-templates.js";

// One `settings` row per value an admin changed, keyed `<section>.<name>`; without a row, the default (spec §5.1).
function readSection<T extends object>(db: HubDatabase, section: string, defaults: T): T {
	const rows = db
		.select()
		.from(settings)
		.where(like(settings.key, `${section}.%`))
		.all();
	const stored = Object.fromEntries(rows.map((row) => [row.key.slice(section.length + 1), row.value]));
	const known = Object.keys(defaults).filter((name) => name in stored);
	return { ...defaults, ...Object.fromEntries(known.map((name) => [name, stored[name]])) };
}

function writeSection(db: HubDatabase, section: string, patch: object): void {
	db.transaction((tx) => {
		for (const [name, raw] of Object.entries(patch)) {
			const key = `${section}.${name}`;
			// Drizzle would write `null` (keep forever) as SQL NULL; the column holds its JSON text instead.
			const value = sql`${JSON.stringify(raw)}`;
			tx.insert(settings).values({ key, value }).onConflictDoUpdate({ target: settings.key, set: { value } }).run();
		}
	});
}

/** Settings → General, each value stored or default. */
export function readGeneralSettings(db: HubDatabase): GeneralSettings {
	return readSection(db, "general", DEFAULT_GENERAL_SETTINGS);
}

/** Stores the general settings sent (already validated) and answers them all. */
export function changeGeneralSettings(db: HubDatabase, patch: GeneralSettingsPatch): GeneralSettings {
	writeSection(db, "general", patch);
	return readGeneralSettings(db);
}

/** The hub's name, for the rail, e-mail subjects and webhook payloads. */
export function hubName(db: HubDatabase): string {
	return readGeneralSettings(db).hubName;
}

/** What e-mails and chat webhooks name (the hub's name and URL), in a language: the hub's default unless given. */
export function emailHub(db: HubDatabase, url: string, language = readGeneralSettings(db).defaultLanguage): EmailHub {
	return { name: hubName(db), url, language };
}

/** The values of spec §10.4, each stored or default; the worker reads them before each run. */
export function readDeliverySettings(db: HubDatabase): DeliverySettings {
	return readSection(db, "delivery", DEFAULT_DELIVERY_SETTINGS);
}

/**
 * Merges the change into a section's current values and stores it when the whole stays valid against `schema`;
 * otherwise writes nothing and answers what is wrong, naming the field.
 */
export function changeSection<T extends object>(
	db: HubDatabase,
	section: string,
	schema: z.ZodType<T>,
	current: T,
	patch: Partial<T>,
): T | { invalid: string } {
	const checked = schema.safeParse({ ...current, ...patch });
	if (!checked.success) {
		return { invalid: checked.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ") };
	}
	writeSection(db, section, patch);
	return checked.data;
}

/** Stores a change of the delivery values when the whole stays valid (one retry delay fewer than the attempts). */
export function changeDeliverySettings(
	db: HubDatabase,
	patch: DeliverySettingsPatch,
): DeliverySettings | { invalid: string } {
	return changeSection(db, "delivery", deliverySettingsSchema, readDeliverySettings(db), patch);
}

/** Settings → Privacy (spec §10.6), each value stored or default. */
export function readPrivacySettings(db: HubDatabase): PrivacySettings {
	return readSection(db, "privacy", DEFAULT_PRIVACY_SETTINGS);
}

/** Stores a change of the retention values, each within its bounds. */
export function changePrivacySettings(
	db: HubDatabase,
	patch: PrivacySettingsPatch,
): PrivacySettings | { invalid: string } {
	return changeSection(db, "privacy", privacySettingsSchema, readPrivacySettings(db), patch);
}

/** Settings → Backups (spec §10.6), each value stored or default. */
export function readBackupSettings(db: HubDatabase): BackupSettings {
	return readSection(db, "backup", DEFAULT_BACKUP_SETTINGS);
}

/** Stores a change of the backup values, each within its bounds. */
export function changeBackupSettings(
	db: HubDatabase,
	patch: BackupSettingsPatch,
): BackupSettings | { invalid: string } {
	return changeSection(db, "backup", backupSettingsSchema, readBackupSettings(db), patch);
}

/** The breached-password check (keys `passwords.*`), each value stored or default; read where a password is chosen. */
export function readPasswordSettings(db: HubDatabase): PasswordSettings {
	return readSection(db, "passwords", DEFAULT_PASSWORD_SETTINGS);
}

/** Stores a change of the check, its timeout within its bounds. */
export function changePasswordSettings(
	db: HubDatabase,
	patch: PasswordSettingsPatch,
): PasswordSettings | { invalid: string } {
	return changeSection(db, "passwords", passwordSettingsSchema, readPasswordSettings(db), patch);
}

/**
 * Settings → Security (keys `security.*`), each value stored or default; read on every keyed request. Only the names
 * of `DEFAULT_SECURITY_SETTINGS` are read, so the key check stored in the same group is never answered.
 */
export function readSecuritySettings(db: HubDatabase): SecuritySettings {
	return readSection(db, "security", DEFAULT_SECURITY_SETTINGS);
}

/** Stores a change of the security values, each within its bounds; the strict patch never names the key check. */
export function changeSecuritySettings(
	db: HubDatabase,
	patch: SecuritySettingsPatch,
): SecuritySettings | { invalid: string } {
	return changeSection(db, "security", securitySettingsSchema, readSecuritySettings(db), patch);
}
