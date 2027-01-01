-- DOWN:
-- DROP INDEX IF EXISTS `deliveries_sub_idx`;
-- DROP INDEX IF EXISTS `subs_form_created_idx`;
-- DROP INDEX IF EXISTS `subs_form_ip_idx`;
-- DROP INDEX IF EXISTS `subs_form_score_idx`;
-- DROP INDEX IF EXISTS `sess_user_idx`;
-- DROP INDEX IF EXISTS `forms_slug_uq`;
-- DROP INDEX IF EXISTS `forms_user_idx`;
-- DROP INDEX IF EXISTS `users_email_uq`;
-- DROP TABLE IF EXISTS `notification_deliveries`;
-- DROP TABLE IF EXISTS `submissions`;
-- DROP TABLE IF EXISTS `sessions`;
-- DROP TABLE IF EXISTS `forms`;
-- DROP TABLE IF EXISTS `users`;
-- END-DOWN
CREATE TABLE `forms` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`slug` text NOT NULL,
	`fields_json` text NOT NULL,
	`config_json` text NOT NULL,
	`quota_used` integer DEFAULT 0 NOT NULL,
	`quota_period` text DEFAULT '' NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `forms_slug_uq` ON `forms` (`slug`);--> statement-breakpoint
CREATE INDEX `forms_user_idx` ON `forms` (`user_id`);--> statement-breakpoint
CREATE TABLE `notification_deliveries` (
	`id` text PRIMARY KEY NOT NULL,
	`submission_id` text NOT NULL,
	`form_id` text NOT NULL,
	`provider` text NOT NULL,
	`status` text NOT NULL,
	`attempts` integer DEFAULT 1 NOT NULL,
	`error_text` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`submission_id`) REFERENCES `submissions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`form_id`) REFERENCES `forms`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `deliveries_sub_idx` ON `notification_deliveries` (`submission_id`);--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `sess_user_idx` ON `sessions` (`user_id`);--> statement-breakpoint
CREATE TABLE `submissions` (
	`id` text PRIMARY KEY NOT NULL,
	`form_id` text NOT NULL,
	`data_json` text NOT NULL,
	`ip_hash` text NOT NULL,
	`spam_score` integer DEFAULT 0 NOT NULL,
	`spam_flags` text DEFAULT '[]' NOT NULL,
	`created_at` integer NOT NULL,
	`notified_at` integer,
	FOREIGN KEY (`form_id`) REFERENCES `forms`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `subs_form_created_idx` ON `submissions` (`form_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `subs_form_ip_idx` ON `submissions` (`form_id`,`ip_hash`,`created_at`);--> statement-breakpoint
CREATE INDEX `subs_form_score_idx` ON `submissions` (`form_id`,`spam_score`);--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`password_hash` text NOT NULL,
	`plan_tier` text DEFAULT 'free' NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_email_uq` ON `users` (`email`);