import { like, sql } from "drizzle-orm";
import { type DeliverySettingsPatch, deliverySettingsSchema, type GeneralSettingsPatch } from "../shared/settings.js";
import {
	DEFAULT_DELIVERY_SETTINGS,
	DEFAULT_GENERAL_SETTINGS,
	type DeliverySettings,
	type GeneralSettings,
} from "../shared/settings-values.js";
import type { HubDatabase } from "./db/database.js";
import { settings } from "./db/schema/index.js";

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

/** The values of spec §10.4, each stored or default; the worker reads them before each run. */
export function readDeliverySettings(db: HubDatabase): DeliverySettings {
	return readSection(db, "delivery", DEFAULT_DELIVERY_SETTINGS);
}

/**
 * Merges the change into the current values and stores it when the whole stays valid; otherwise writes nothing and
 * answers what is wrong, naming the field.
 */
export function changeDeliverySettings(
	db: HubDatabase,
	patch: DeliverySettingsPatch,
): DeliverySettings | { invalid: string } {
	const checked = deliverySettingsSchema.safeParse({ ...readDeliverySettings(db), ...patch });
	if (!checked.success) {
		return { invalid: checked.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ") };
	}
	writeSection(db, "delivery", patch);
	return checked.data;
}
