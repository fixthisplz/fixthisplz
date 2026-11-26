CREATE TABLE `notification_prefs` (
	`user_id` text NOT NULL,
	`project_id` integer,
	`on_new` integer,
	`on_assigned` integer DEFAULT true NOT NULL,
	`on_mentioned` integer DEFAULT true NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `notification_prefs_hub_unique` ON `notification_prefs` (`user_id`) WHERE "notification_prefs"."project_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX `notification_prefs_project_unique` ON `notification_prefs` (`user_id`,`project_id`) WHERE "notification_prefs"."project_id" is not null;--> statement-breakpoint
CREATE INDEX `notification_prefs_project_idx` ON `notification_prefs` (`project_id`);