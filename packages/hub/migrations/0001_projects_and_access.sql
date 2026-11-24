CREATE TABLE `invitations` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`email` text NOT NULL,
	`role` text NOT NULL,
	`access_json` text,
	`token_hash` text NOT NULL,
	`invited_by` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`expires_at` integer NOT NULL,
	`accepted_at` integer,
	`cancelled_at` integer,
	FOREIGN KEY (`invited_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "invitations_role_check" CHECK("invitations"."role" in ('admin', 'member')),
	CONSTRAINT "invitations_access_check" CHECK(("invitations"."role" = 'member') = ("invitations"."access_json" is not null))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `invitations_token_hash_unique` ON `invitations` (`token_hash`);--> statement-breakpoint
CREATE UNIQUE INDEX `invitations_open_email_unique` ON `invitations` (`email`) WHERE "invitations"."accepted_at" is null and "invitations"."cancelled_at" is null;--> statement-breakpoint
CREATE TABLE `member_access` (
	`user_id` text NOT NULL,
	`project_id` integer,
	`reports` text NOT NULL,
	`settings` text NOT NULL,
	`notifications` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "member_access_levels_check" CHECK("member_access"."reports" in ('none', 'read', 'write') and "member_access"."settings" in ('none', 'read', 'write') and "member_access"."notifications" in ('none', 'read', 'write'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `member_access_every_project_unique` ON `member_access` (`user_id`) WHERE "member_access"."project_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX `member_access_project_unique` ON `member_access` (`user_id`,`project_id`) WHERE "member_access"."project_id" is not null;--> statement-breakpoint
CREATE INDEX `member_access_project_idx` ON `member_access` (`project_id`);--> statement-breakpoint
CREATE TABLE `project_origins` (
	`project_id` integer NOT NULL,
	`origin` text NOT NULL,
	PRIMARY KEY(`project_id`, `origin`),
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `projects` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`color` text NOT NULL,
	`public_key` text NOT NULL,
	`previous_public_key` text,
	`previous_key_expires_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`archived_at` integer,
	CONSTRAINT "projects_previous_key_check" CHECK(("projects"."previous_public_key" is null) = ("projects"."previous_key_expires_at" is null))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `projects_public_key_unique` ON `projects` (`public_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `projects_previous_public_key_unique` ON `projects` (`previous_public_key`);