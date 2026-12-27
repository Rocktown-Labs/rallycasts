-- 0037: Phase 3 video moat + Venue TV Display Mode. Strictly additive.

-- live_stream: bind streams to org / league / court / match
ALTER TABLE `live_stream` ADD `organization_id` text REFERENCES `organization`(`id`) ON DELETE set null;
--> statement-breakpoint
ALTER TABLE `live_stream` ADD `league_id` text REFERENCES `league`(`id`) ON DELETE set null;
--> statement-breakpoint
ALTER TABLE `live_stream` ADD `court_label` text;
--> statement-breakpoint
ALTER TABLE `live_stream` ADD `event_match_id` text REFERENCES `event_match`(`id`) ON DELETE set null;
--> statement-breakpoint
ALTER TABLE `live_stream` ADD `league_matchup_id` text REFERENCES `league_session_matchup`(`id`) ON DELETE set null;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `live_stream_organization_idx` ON `live_stream` (`organization_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `live_stream_league_idx` ON `live_stream` (`league_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `live_stream_event_match_idx` ON `live_stream` (`event_match_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `live_stream_league_matchup_idx` ON `live_stream` (`league_matchup_id`);
--> statement-breakpoint

-- video: bind VOD replays, uploads, and clips to org / event / league / session / court / match / source
ALTER TABLE `video` ADD `live_stream_id` text REFERENCES `live_stream`(`id`) ON DELETE set null;
--> statement-breakpoint
ALTER TABLE `video` ADD `event_id` text REFERENCES `event`(`id`) ON DELETE set null;
--> statement-breakpoint
ALTER TABLE `video` ADD `league_id` text REFERENCES `league`(`id`) ON DELETE set null;
--> statement-breakpoint
ALTER TABLE `video` ADD `league_session_id` text REFERENCES `league_session`(`id`) ON DELETE set null;
--> statement-breakpoint
ALTER TABLE `video` ADD `event_match_id` text REFERENCES `event_match`(`id`) ON DELETE set null;
--> statement-breakpoint
ALTER TABLE `video` ADD `league_matchup_id` text REFERENCES `league_session_matchup`(`id`) ON DELETE set null;
--> statement-breakpoint
ALTER TABLE `video` ADD `court_label` text;
--> statement-breakpoint
ALTER TABLE `video` ADD `source_video_id` text REFERENCES `video`(`id`) ON DELETE set null;
--> statement-breakpoint
ALTER TABLE `video` ADD `clip_start_seconds` real;
--> statement-breakpoint
ALTER TABLE `video` ADD `clip_end_seconds` real;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `video_live_stream_idx` ON `video` (`live_stream_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `video_event_idx` ON `video` (`event_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `video_league_idx` ON `video` (`league_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `video_league_session_idx` ON `video` (`league_session_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `video_event_match_idx` ON `video` (`event_match_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `video_league_matchup_idx` ON `video` (`league_matchup_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `video_source_video_idx` ON `video` (`source_video_id`);
--> statement-breakpoint

-- casting_job: bind caster dispatch to org / event / league / court / match
ALTER TABLE `casting_job` ADD `organization_id` text REFERENCES `organization`(`id`) ON DELETE set null;
--> statement-breakpoint
ALTER TABLE `casting_job` ADD `event_id` text REFERENCES `event`(`id`) ON DELETE set null;
--> statement-breakpoint
ALTER TABLE `casting_job` ADD `league_id` text REFERENCES `league`(`id`) ON DELETE set null;
--> statement-breakpoint
ALTER TABLE `casting_job` ADD `event_match_id` text REFERENCES `event_match`(`id`) ON DELETE set null;
--> statement-breakpoint
ALTER TABLE `casting_job` ADD `league_matchup_id` text REFERENCES `league_session_matchup`(`id`) ON DELETE set null;
--> statement-breakpoint
ALTER TABLE `casting_job` ADD `court_label` text;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `casting_job_organization_idx` ON `casting_job` (`organization_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `casting_job_event_idx` ON `casting_job` (`event_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `casting_job_league_idx` ON `casting_job` (`league_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `casting_job_event_match_idx` ON `casting_job` (`event_match_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `casting_job_league_matchup_idx` ON `casting_job` (`league_matchup_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `casting_job_open_idx` ON `casting_job` (`status`, `caster_user_id`);
--> statement-breakpoint

-- venue_tv_display: one configurable TV display per event or league
CREATE TABLE IF NOT EXISTS `venue_tv_display` (
  `id` text PRIMARY KEY NOT NULL,
  `organization_id` text REFERENCES `organization`(`id`) ON DELETE set null,
  `event_id` text REFERENCES `event`(`id`) ON DELETE cascade,
  `league_id` text REFERENCES `league`(`id`) ON DELETE cascade,
  `token_hash` text NOT NULL,
  `token_hint` text NOT NULL,
  `mode` text DEFAULT 'combo' NOT NULL,
  `config_json` text,
  `timer_duration_seconds` integer DEFAULT 600 NOT NULL,
  `timer_started_at` integer,
  `timer_remaining_seconds` integer DEFAULT 600 NOT NULL,
  `active` integer DEFAULT 1 NOT NULL,
  `created_by_user_id` text REFERENCES `user`(`id`) ON DELETE set null,
  `created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
  `updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `venue_tv_display_token_hash_idx` ON `venue_tv_display` (`token_hash`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `venue_tv_display_event_idx` ON `venue_tv_display` (`event_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `venue_tv_display_league_idx` ON `venue_tv_display` (`league_id`);
