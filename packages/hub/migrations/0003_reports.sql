CREATE TABLE `priorities` (
	`key` text PRIMARY KEY NOT NULL,
	`label` text,
	`color` text NOT NULL,
	`position` integer NOT NULL,
	`is_default` integer NOT NULL,
	CONSTRAINT "priorities_color_check" CHECK("priorities"."color" in ('purple', 'orange', 'green', 'red', 'grey'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `priorities_default_unique` ON `priorities` (`is_default`) WHERE "priorities"."is_default";--> statement-breakpoint
CREATE TABLE `report_activity` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`report_id` integer NOT NULL,
	`at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`user_id` text,
	`kind` text NOT NULL,
	`from_value` text,
	`to_value` text,
	`body` text,
	FOREIGN KEY (`report_id`) REFERENCES `reports`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "report_activity_kind_check" CHECK("report_activity"."kind" in ('created', 'status', 'priority', 'assignee', 'note'))
);
--> statement-breakpoint
CREATE INDEX `report_activity_report_idx` ON `report_activity` (`report_id`,`at`);--> statement-breakpoint
CREATE INDEX `report_activity_user_idx` ON `report_activity` (`user_id`);--> statement-breakpoint
CREATE TABLE `reports` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` integer NOT NULL,
	`number` integer NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`description` text NOT NULL,
	`page_url` text NOT NULL,
	`context_json` text NOT NULL,
	`has_screenshot` integer DEFAULT false NOT NULL,
	`reporter_email_enc` text,
	`reporter_email_hash` text,
	`status` text DEFAULT 'new' NOT NULL,
	`priority` text NOT NULL,
	`assignee_id` text,
	`seen_at` integer,
	`status_changed_at` integer,
	`done_at` integer,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`status`) REFERENCES `statuses`(`key`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`priority`) REFERENCES `priorities`(`key`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`assignee_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "reports_number_check" CHECK("reports"."number" > 0),
	CONSTRAINT "reports_reporter_email_check" CHECK(("reports"."reporter_email_enc" is null) = ("reports"."reporter_email_hash" is null))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `reports_project_number_unique` ON `reports` (`project_id`,`number`);--> statement-breakpoint
CREATE INDEX `reports_project_status_created_idx` ON `reports` (`project_id`,`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `reports_project_created_idx` ON `reports` (`project_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `reports_status_created_idx` ON `reports` (`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `reports_created_idx` ON `reports` (`created_at`);--> statement-breakpoint
CREATE INDEX `reports_priority_idx` ON `reports` (`priority`);--> statement-breakpoint
CREATE INDEX `reports_assignee_idx` ON `reports` (`assignee_id`);--> statement-breakpoint
CREATE INDEX `reports_reporter_email_hash_idx` ON `reports` (`reporter_email_hash`);--> statement-breakpoint
CREATE TABLE `statuses` (
	`key` text PRIMARY KEY NOT NULL,
	`label` text,
	`color` text NOT NULL,
	`position` integer NOT NULL,
	`is_done` integer NOT NULL,
	`is_locked` integer NOT NULL,
	CONSTRAINT "statuses_color_check" CHECK("statuses"."color" in ('purple', 'orange', 'green', 'red', 'grey')),
	CONSTRAINT "statuses_locked_check" CHECK(not ("statuses"."is_locked" and "statuses"."is_done"))
);
--> statement-breakpoint
-- Added by hand: the plugin's statuses and priorities (spec §5.2); a NULL label shows the dashboard's name for the key.
INSERT INTO `statuses` (`key`, `label`, `color`, `position`, `is_done`, `is_locked`) VALUES
	('new', NULL, 'purple', 0, 0, 1),
	('seen', NULL, 'grey', 1, 0, 1),
	('confirmed', NULL, 'orange', 2, 0, 0),
	('in_progress', NULL, 'purple', 3, 0, 0),
	('fixed', NULL, 'green', 4, 1, 0),
	('wont_fix', NULL, 'grey', 5, 1, 0),
	('duplicate', NULL, 'grey', 6, 1, 0);
--> statement-breakpoint
INSERT INTO `priorities` (`key`, `label`, `color`, `position`, `is_default`) VALUES
	('low', NULL, 'grey', 0, 0),
	('normal', NULL, 'grey', 1, 1),
	('high', NULL, 'orange', 2, 0),
	('critical', NULL, 'red', 3, 0);
