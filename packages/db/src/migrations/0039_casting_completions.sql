CREATE TABLE `video_suggested_clip` (
	`clip_video_id` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`end_seconds` real NOT NULL,
	`id` text PRIMARY KEY NOT NULL,
	`label` text NOT NULL,
	`score` real DEFAULT 0 NOT NULL,
	`source` text DEFAULT 'heuristic' NOT NULL,
	`start_seconds` real NOT NULL,
	`status` text DEFAULT 'suggested' NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`video_id` text NOT NULL,
	FOREIGN KEY (`clip_video_id`) REFERENCES `video`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`video_id`) REFERENCES `video`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `video_suggested_clip_video_idx` ON `video_suggested_clip` (`video_id`);--> statement-breakpoint
ALTER TABLE `casting_job` ADD `cancellation_fee_cents` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `casting_job` ADD `cancelled_by` text;--> statement-breakpoint
ALTER TABLE `casting_job` ADD `dispatched_at` integer;--> statement-breakpoint
ALTER TABLE `casting_job` ADD `en_route_at` integer;--> statement-breakpoint
ALTER TABLE `casting_job` ADD `extension_charged_cents` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `casting_job` ADD `extension_payment_intent_id` text;--> statement-breakpoint
ALTER TABLE `casting_job` ADD `extension_requested_at` integer;--> statement-breakpoint
ALTER TABLE `casting_job` ADD `extension_requested_hours` real;--> statement-breakpoint
ALTER TABLE `casting_job` ADD `hold_for_arrival` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `casting_job` ADD `refunded_cents` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `casting_job` ADD `reminder_sent_at` integer;--> statement-breakpoint
ALTER TABLE `video` ADD `clip_suggestions_status` text;