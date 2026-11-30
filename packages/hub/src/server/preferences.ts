import { eq } from "drizzle-orm";
import { DEFAULT_PREFERENCES, type Preferences, type PreferencesPatch } from "../shared/account.js";
import { type Language, pickLanguage } from "../shared/languages.js";
import type { HubDatabase } from "./db/database.js";
import { userPreferences } from "./db/schema/index.js";
import { readGeneralSettings } from "./settings.js";

/** A person's dashboard options: their stored values, or `DEFAULT_PREFERENCES` when they never changed one. */
export function readPreferences(db: HubDatabase, userId: string): Preferences {
	const row = db
		.select({
			closeReportOnClickOutside: userPreferences.closeReportOnClickOutside,
			showTips: userPreferences.showTips,
		})
		.from(userPreferences)
		.where(eq(userPreferences.userId, userId))
		.get();
	return row ?? DEFAULT_PREFERENCES;
}

/** Stores the options sent (the others kept, defaults for a first change) and answers every option. */
export function changePreferences(db: HubDatabase, userId: string, patch: PreferencesPatch): Preferences {
	db.insert(userPreferences)
		.values({ ...DEFAULT_PREFERENCES, ...patch, userId })
		.onConflictDoUpdate({ target: userPreferences.userId, set: patch })
		.run();
	return readPreferences(db, userId);
}

/** The language a person chose (Profile → Account), or null for automatic. */
export function readLanguageChoice(db: HubDatabase, userId: string): Language | null {
	const row = db
		.select({ language: userPreferences.language })
		.from(userPreferences)
		.where(eq(userPreferences.userId, userId))
		.get();
	return row?.language ?? null;
}

/** Stores a person's language, null for automatic; their other options are kept. */
export function changeLanguage(db: Pick<HubDatabase, "insert">, userId: string, language: Language | null): void {
	db.insert(userPreferences)
		.values({ ...DEFAULT_PREFERENCES, userId, language })
		.onConflictDoUpdate({ target: userPreferences.userId, set: { language } })
		.run();
}

/**
 * The language to answer someone in (spec §9): their choice, else their browser's (`Accept-Language`, none for an
 * e-mail), else the hub's default. Without a person (signed out), the browser's, then the hub's default.
 */
export function languageFor(db: HubDatabase, userId: string | undefined, acceptLanguage: string | undefined): Language {
	return pickLanguage({
		chosen: userId === undefined ? null : readLanguageChoice(db, userId),
		acceptLanguage,
		hubDefault: readGeneralSettings(db).defaultLanguage,
	});
}
