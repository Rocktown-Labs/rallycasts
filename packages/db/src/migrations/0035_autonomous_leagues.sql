-- 0035: autonomous (hands-off) league support. Strictly additive.

-- league: operating mode + optional IANA time zone for weekly windows
ALTER TABLE `league` ADD `operation_mode` text DEFAULT 'staffed' NOT NULL;
--> statement-breakpoint
ALTER TABLE `league` ADD `time_zone` text;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `league_operation_status_idx`
  ON `league` (`operation_mode`, `status`);
--> statement-breakpoint
-- user_profile: explicit email notification opt-out (confirmed missing in schema)
ALTER TABLE `user_profile` ADD `email_notifications_enabled` integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
-- league_session_matchup: self-serve scheduling, deadlines, video, reminders
ALTER TABLE `league_session_matchup` ADD `due_at` integer;
--> statement-breakpoint
ALTER TABLE `league_session_matchup` ADD `scheduled_for` integer;
--> statement-breakpoint
ALTER TABLE `league_session_matchup` ADD `scheduled_by_user_id` text
  REFERENCES `user`(`id`) ON DELETE set null;
--> statement-breakpoint
ALTER TABLE `league_session_matchup` ADD `video_asset_id` text
  REFERENCES `video`(`id`) ON DELETE set null;
--> statement-breakpoint
ALTER TABLE `league_session_matchup` ADD `casting_job_id` text
  REFERENCES `casting_job`(`id`) ON DELETE set null;
--> statement-breakpoint
ALTER TABLE `league_session_matchup` ADD `reported_by_user_id` text
  REFERENCES `user`(`id`) ON DELETE set null;
--> statement-breakpoint
ALTER TABLE `league_session_matchup` ADD `reported_at` integer;
--> statement-breakpoint
ALTER TABLE `league_session_matchup` ADD `disputed_by_user_id` text
  REFERENCES `user`(`id`) ON DELETE set null;
--> statement-breakpoint
ALTER TABLE `league_session_matchup` ADD `dispute_reason` text;
--> statement-breakpoint
ALTER TABLE `league_session_matchup` ADD `reminder_stage` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `league_session_matchup` ADD `reminder_sent_at` integer;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `league_session_matchup_due_status_idx`
  ON `league_session_matchup` (`due_at`, `status`);
--> statement-breakpoint
-- league_payment: mirrors event_payment (event_id there is NOT NULL, so it can't be reused)
CREATE TABLE IF NOT EXISTS `league_payment` (
  `id` text PRIMARY KEY NOT NULL,
  `league_id` text NOT NULL REFERENCES `league`(`id`) ON DELETE cascade,
  `roster_member_id` text NOT NULL REFERENCES `league_roster_member`(`id`) ON DELETE cascade,
  `user_id` text NOT NULL REFERENCES `user`(`id`) ON DELETE cascade,
  `organization_id` text NOT NULL REFERENCES `organization`(`id`) ON DELETE cascade,
  `amount_cents` integer NOT NULL,
  `application_fee_cents` integer DEFAULT 0 NOT NULL,
  `currency` text DEFAULT 'usd' NOT NULL,
  `status` text DEFAULT 'pending' NOT NULL,
  `stripe_checkout_session_id` text,
  `stripe_payment_intent_id` text,
  `stripe_refund_id` text,
  `stripe_transfer_id` text,
  `expires_at` integer,
  `paid_at` integer,
  `refunded_at` integer,
  `created_at` integer NOT NULL,
  `updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `league_payment_checkout_session_idx`
  ON `league_payment` (`stripe_checkout_session_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `league_payment_roster_member_idx`
  ON `league_payment` (`roster_member_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `league_payment_league_status_idx`
  ON `league_payment` (`league_id`, `status`);
