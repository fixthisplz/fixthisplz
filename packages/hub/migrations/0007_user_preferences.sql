CREATE TABLE `user_preferences` (
	`user_id` text PRIMARY KEY NOT NULL,
	`close_report_on_click_outside` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
