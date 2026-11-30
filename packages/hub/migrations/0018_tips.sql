CREATE TABLE `dismissed_tips` (
	`user_id` text NOT NULL,
	`tip` text NOT NULL,
	`dismissed_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	PRIMARY KEY(`user_id`, `tip`),
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `user_preferences` ADD `show_tips` integer DEFAULT true NOT NULL;