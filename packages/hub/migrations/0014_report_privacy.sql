ALTER TABLE `reports` ADD `screenshot_removed_at` integer;--> statement-breakpoint
ALTER TABLE `reports` ADD `reporter_email_removed_at` integer;--> statement-breakpoint
ALTER TABLE `reports` ADD `anonymised_at` integer;--> statement-breakpoint
-- FTS5 keeps deleted terms in its index until merged; its own option (the database's secure_delete does not reach it) removes them at once (spec §11).
INSERT INTO `reports_fts` (`reports_fts`, `rank`) VALUES ('secure-delete', 1);