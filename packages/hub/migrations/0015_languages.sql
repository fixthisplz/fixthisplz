-- Written by hand: drizzle-kit rebuilt the table and copied a "language" column the old table does not have. A new
-- column takes a check of its own, so ALTER TABLE is enough; NULL (automatic) for everyone until they choose.
ALTER TABLE `user_preferences` ADD `language` text CONSTRAINT "user_preferences_language_check" CHECK("language" in ('en', 'fr'));
