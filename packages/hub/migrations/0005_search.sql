-- Full-text search on reports (spec §9): an external-content FTS5 index of the description and the page, kept in step by triggers.
CREATE VIRTUAL TABLE `reports_fts` USING fts5(`description`, `page_url`, content='reports', content_rowid='id', tokenize='unicode61 remove_diacritics 2');
--> statement-breakpoint
CREATE TRIGGER `reports_fts_insert` AFTER INSERT ON `reports` BEGIN
	INSERT INTO `reports_fts` (rowid, `description`, `page_url`) VALUES (new.`id`, new.`description`, new.`page_url`);
END;
--> statement-breakpoint
CREATE TRIGGER `reports_fts_delete` AFTER DELETE ON `reports` BEGIN
	INSERT INTO `reports_fts` (`reports_fts`, rowid, `description`, `page_url`) VALUES ('delete', old.`id`, old.`description`, old.`page_url`);
END;
--> statement-breakpoint
CREATE TRIGGER `reports_fts_update` AFTER UPDATE OF `description`, `page_url` ON `reports` BEGIN
	INSERT INTO `reports_fts` (`reports_fts`, rowid, `description`, `page_url`) VALUES ('delete', old.`id`, old.`description`, old.`page_url`);
	INSERT INTO `reports_fts` (rowid, `description`, `page_url`) VALUES (new.`id`, new.`description`, new.`page_url`);
END;
--> statement-breakpoint
INSERT INTO `reports_fts` (`reports_fts`) VALUES ('rebuild');
