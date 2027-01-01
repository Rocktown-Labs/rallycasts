-- 0038: casting orders (wave 1). Order code, meet-up code, record/live mode,
-- tip, presence check and raw video. Strictly additive.

ALTER TABLE `casting_job` ADD `code` text;--> statement-breakpoint
ALTER TABLE `casting_job` ADD `meetup_code` text;--> statement-breakpoint
ALTER TABLE `casting_job` ADD `met_at` integer;--> statement-breakpoint
ALTER TABLE `casting_job` ADD `mode` text DEFAULT 'record' NOT NULL;--> statement-breakpoint
ALTER TABLE `casting_job` ADD `presence_deadline_at` integer;--> statement-breakpoint
ALTER TABLE `casting_job` ADD `raw_video_id` text;--> statement-breakpoint
ALTER TABLE `casting_job` ADD `tip_cents` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `casting_job_code_idx` ON `casting_job` (`code`);