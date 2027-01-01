-- DOWN:
-- DROP INDEX IF EXISTS `rate_hits_window_idx`;
-- DROP TABLE IF EXISTS `rate_limit_hits`;
-- END-DOWN
CREATE TABLE `rate_limit_hits` (
	`id` text PRIMARY KEY NOT NULL,
	`form_id` text NOT NULL,
	`ip_hash` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`form_id`) REFERENCES `forms`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `rate_hits_window_idx` ON `rate_limit_hits` (`form_id`,`ip_hash`,`created_at`);