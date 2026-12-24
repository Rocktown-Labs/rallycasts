ALTER TABLE `league` ADD `organization_id` text REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE set null;
--> statement-breakpoint
ALTER TABLE `league` ADD `join_code` text;
--> statement-breakpoint
ALTER TABLE `league` ADD `container_type` text DEFAULT 'league' NOT NULL;
--> statement-breakpoint
ALTER TABLE `league` ADD `session_format` text;
--> statement-breakpoint
ALTER TABLE `league` ADD `description` text;
--> statement-breakpoint
ALTER TABLE `league` ADD `visibility` text DEFAULT 'public' NOT NULL;
--> statement-breakpoint
ALTER TABLE `league` ADD `division_label` text;
--> statement-breakpoint
ALTER TABLE `league` ADD `skill_min` real;
--> statement-breakpoint
ALTER TABLE `league` ADD `skill_max` real;
--> statement-breakpoint
ALTER TABLE `league` ADD `venue_id` text REFERENCES `venue`(`id`) ON UPDATE no action ON DELETE set null;
--> statement-breakpoint
ALTER TABLE `league` ADD `day_of_week` integer;
--> statement-breakpoint
ALTER TABLE `league` ADD `start_time` text;
--> statement-breakpoint
ALTER TABLE `league` ADD `season_start_at` integer;
--> statement-breakpoint
ALTER TABLE `league` ADD `season_end_at` integer;
--> statement-breakpoint
ALTER TABLE `league` ADD `check_in_mode` integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE `league` ADD `check_in_window_minutes` integer DEFAULT 30 NOT NULL;
--> statement-breakpoint
ALTER TABLE `league` ADD `participation_min_pct` integer DEFAULT 50 NOT NULL;
--> statement-breakpoint
ALTER TABLE `league` ADD `participation_grace_sessions` integer DEFAULT 3 NOT NULL;
--> statement-breakpoint
ALTER TABLE `league` ADD `ladder_step_floor` integer DEFAULT 10 NOT NULL;
--> statement-breakpoint
ALTER TABLE `league` ADD `ladder_rolling_cap` integer DEFAULT 20 NOT NULL;
--> statement-breakpoint
ALTER TABLE `league` ADD `standings_sort` text DEFAULT 'win_pct,avg_point_diff,sessions_played' NOT NULL;
--> statement-breakpoint
ALTER TABLE `league` ADD `playoff_event_id` text REFERENCES `event`(`id`) ON UPDATE no action ON DELETE set null;
--> statement-breakpoint
ALTER TABLE `league` ADD `playoff_seeded_at` integer;
--> statement-breakpoint
ALTER TABLE `league` ADD `updated_by_user_id` text REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null;
--> statement-breakpoint
ALTER TABLE `league` ADD `matchup_type` text DEFAULT 'doubles' NOT NULL;
--> statement-breakpoint
ALTER TABLE `league` ADD `rounds_per_night` integer DEFAULT 3 NOT NULL;
--> statement-breakpoint
ALTER TABLE `league` ADD `round_duration_minutes` integer DEFAULT 12 NOT NULL;
--> statement-breakpoint
ALTER TABLE `league` ADD `point_target` integer DEFAULT 11 NOT NULL;
--> statement-breakpoint
ALTER TABLE `league` ADD `win_by` integer DEFAULT 2 NOT NULL;
--> statement-breakpoint
ALTER TABLE `league` ADD `best_of` integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE `league` ADD `pool_size` integer DEFAULT 4 NOT NULL;
--> statement-breakpoint
ALTER TABLE `league` ADD `court_labels_json` text;
--> statement-breakpoint
UPDATE `league`
SET `container_type` = 'ladder'
WHERE `format` = 'ladder' AND `container_type` <> 'ladder';
--> statement-breakpoint
UPDATE `league`
SET `session_format` = CASE `format`
  WHEN 'ladder' THEN 'up_down_ladder'
  WHEN 'doubles_fixed' THEN 'fixed_shuffle'
  WHEN 'singles' THEN 'social_rotate'
  WHEN 'squad_ab' THEN 'pool_play'
  WHEN 'mlp_draft' THEN 'pool_play'
  ELSE `session_format`
END
WHERE `session_format` IS NULL;
--> statement-breakpoint
UPDATE `league`
SET `organization_id` = (
  SELECT m.`organization_id`
  FROM `organization_member` m
  WHERE m.`user_id` = `league`.`host_user_id`
    AND m.`role` IN ('owner', 'admin')
  LIMIT 1
)
WHERE `organization_id` IS NULL
  AND `host_user_id` IS NOT NULL
  AND (
    SELECT COUNT(DISTINCT m.`organization_id`)
    FROM `organization_member` m
    WHERE m.`user_id` = `league`.`host_user_id`
      AND m.`role` IN ('owner', 'admin')
  ) = 1;
--> statement-breakpoint
UPDATE `league`
SET `join_code` = lower(hex(randomblob(6)))
WHERE `organization_id` IS NOT NULL AND `join_code` IS NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `league_division` (
  `id` text PRIMARY KEY NOT NULL,
  `league_id` text NOT NULL,
  `name` text NOT NULL,
  `skill_min` real,
  `skill_max` real,
  `max_units` integer,
  `ladder_step_floor` integer,
  `sort_order` integer DEFAULT 0 NOT NULL,
  `created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
  `updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
  FOREIGN KEY (`league_id`) REFERENCES `league`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `league_division_league_idx` ON `league_division` (`league_id`,`sort_order`);
--> statement-breakpoint
ALTER TABLE `league_team` ADD `division_id` text REFERENCES `league_division`(`id`) ON UPDATE no action ON DELETE set null;
--> statement-breakpoint
ALTER TABLE `league_team` ADD `skill` real;
--> statement-breakpoint
ALTER TABLE `league_team` ADD `active` integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE `league_team` ADD `updated_at` integer;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `league_team_league_active_idx` ON `league_team` (`league_id`,`active`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `league_team_division_idx` ON `league_team` (`division_id`);
--> statement-breakpoint
ALTER TABLE `league_roster_member` ADD `division_id` text REFERENCES `league_division`(`id`) ON UPDATE no action ON DELETE set null;
--> statement-breakpoint
ALTER TABLE `league_roster_member` ADD `rating` real;
--> statement-breakpoint
ALTER TABLE `league_roster_member` ADD `active` integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE `league_roster_member` ADD `sub_for_user_id` text REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null;
--> statement-breakpoint
ALTER TABLE `league_roster_member` ADD `created_at` integer;
--> statement-breakpoint
ALTER TABLE `league_roster_member` ADD `updated_at` integer;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `league_roster_member_league_active_idx` ON `league_roster_member` (`league_id`,`active`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `league_roster_member_league_user_idx` ON `league_roster_member` (`league_id`,`user_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `league_roster_member_division_idx` ON `league_roster_member` (`division_id`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `league_session` (
  `id` text PRIMARY KEY NOT NULL,
  `league_id` text NOT NULL,
  `division_id` text,
  `session_number` integer NOT NULL,
  `week_number` integer NOT NULL,
  `title` text,
  `scheduled_at` integer NOT NULL,
  `status` text DEFAULT 'scheduled' NOT NULL,
  `session_format` text,
  `court_labels_json` text,
  `plan_json` text,
  `round_count` integer DEFAULT 0 NOT NULL,
  `current_round` integer DEFAULT 0 NOT NULL,
  `checked_in_count` integer DEFAULT 0 NOT NULL,
  `check_in_token` text,
  `check_in_token_expires_at` integer,
  `check_in_opens_at` integer,
  `started_at` integer,
  `ended_at` integer,
  `created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
  `updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
  FOREIGN KEY (`league_id`) REFERENCES `league`(`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`division_id`) REFERENCES `league_division`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `league_session_league_number_idx` ON `league_session` (`league_id`,`session_number`);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `league_session_check_in_token_idx` ON `league_session` (`check_in_token`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `league_session_scheduled_idx` ON `league_session` (`scheduled_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `league_session_division_status_idx` ON `league_session` (`division_id`,`status`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `league_check_in` (
  `id` text PRIMARY KEY NOT NULL,
  `league_id` text NOT NULL,
  `session_id` text NOT NULL,
  `user_id` text NOT NULL,
  `team_id` text,
  `division_id` text,
  `status` text DEFAULT 'checked_in' NOT NULL,
  `method` text NOT NULL,
  `late` integer DEFAULT 0 NOT NULL,
  `available_from_round` integer DEFAULT 0 NOT NULL,
  `checked_in_at` integer,
  `checked_in_by_user_id` text,
  `created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
  `updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
  FOREIGN KEY (`league_id`) REFERENCES `league`(`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`session_id`) REFERENCES `league_session`(`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`team_id`) REFERENCES `league_team`(`id`) ON UPDATE no action ON DELETE set null,
  FOREIGN KEY (`division_id`) REFERENCES `league_division`(`id`) ON UPDATE no action ON DELETE set null,
  FOREIGN KEY (`checked_in_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `league_check_in_session_user_idx` ON `league_check_in` (`session_id`,`user_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `league_check_in_league_user_idx` ON `league_check_in` (`league_id`,`user_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `league_check_in_session_status_idx` ON `league_check_in` (`session_id`,`status`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `league_session_matchup` (
  `id` text PRIMARY KEY NOT NULL,
  `league_id` text NOT NULL,
  `session_id` text NOT NULL,
  `division_id` text,
  `round_number` integer NOT NULL,
  `court_label` text,
  `pool_label` text,
  `matchup_type` text DEFAULT 'doubles' NOT NULL,
  `side_a_label` text,
  `side_b_label` text,
  `side_a_team_id` text,
  `side_b_team_id` text,
  `side_a_score` integer,
  `side_b_score` integer,
  `games_json` text,
  `winner_side` text,
  `status` text DEFAULT 'scheduled' NOT NULL,
  `point_target` integer DEFAULT 11 NOT NULL,
  `win_by` integer DEFAULT 2 NOT NULL,
  `best_of` integer DEFAULT 1 NOT NULL,
  `scored_by_user_id` text,
  `started_at` integer,
  `completed_at` integer,
  `created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
  `updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
  FOREIGN KEY (`league_id`) REFERENCES `league`(`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`session_id`) REFERENCES `league_session`(`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`division_id`) REFERENCES `league_division`(`id`) ON UPDATE no action ON DELETE set null,
  FOREIGN KEY (`side_a_team_id`) REFERENCES `league_team`(`id`) ON UPDATE no action ON DELETE set null,
  FOREIGN KEY (`side_b_team_id`) REFERENCES `league_team`(`id`) ON UPDATE no action ON DELETE set null,
  FOREIGN KEY (`scored_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `league_session_matchup_session_round_idx` ON `league_session_matchup` (`session_id`,`round_number`,`court_label`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `league_session_matchup_league_status_idx` ON `league_session_matchup` (`league_id`,`status`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `league_session_matchup_division_idx` ON `league_session_matchup` (`division_id`,`session_id`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `league_session_matchup_player` (
  `id` text PRIMARY KEY NOT NULL,
  `matchup_id` text NOT NULL,
  `side` text NOT NULL,
  `slot` integer DEFAULT 0 NOT NULL,
  `user_id` text NOT NULL,
  `team_id` text,
  `is_sub` integer DEFAULT 0 NOT NULL,
  `sub_for_user_id` text,
  `created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
  FOREIGN KEY (`matchup_id`) REFERENCES `league_session_matchup`(`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`team_id`) REFERENCES `league_team`(`id`) ON UPDATE no action ON DELETE set null,
  FOREIGN KEY (`sub_for_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `league_session_matchup_player_matchup_idx` ON `league_session_matchup_player` (`matchup_id`,`side`,`slot`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `league_session_matchup_player_user_idx` ON `league_session_matchup_player` (`user_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `league_session_matchup_player_team_idx` ON `league_session_matchup_player` (`team_id`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `league_standing` (
  `id` text PRIMARY KEY NOT NULL,
  `league_id` text NOT NULL,
  `division_id` text,
  `subject_type` text NOT NULL,
  `subject_id` text NOT NULL,
  `rank` integer DEFAULT 0 NOT NULL,
  `sessions_played` integer DEFAULT 0 NOT NULL,
  `sessions_eligible` integer DEFAULT 0 NOT NULL,
  `participation_pct` real DEFAULT 0 NOT NULL,
  `matches_won` integer DEFAULT 0 NOT NULL,
  `matches_lost` integer DEFAULT 0 NOT NULL,
  `matches_tied` integer DEFAULT 0 NOT NULL,
  `points_for` integer DEFAULT 0 NOT NULL,
  `points_against` integer DEFAULT 0 NOT NULL,
  `point_diff` integer DEFAULT 0 NOT NULL,
  `win_pct` real DEFAULT 0 NOT NULL,
  `avg_point_diff` real DEFAULT 0 NOT NULL,
  `games_won` integer DEFAULT 0 NOT NULL,
  `games_lost` integer DEFAULT 0 NOT NULL,
  `ladder_step` integer,
  `previous_step` integer,
  `step_delta` integer,
  `last_played_at` integer,
  `eligible` integer DEFAULT 1 NOT NULL,
  `updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
  FOREIGN KEY (`league_id`) REFERENCES `league`(`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`division_id`) REFERENCES `league_division`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `league_standing_subject_idx` ON `league_standing` (`league_id`,`subject_type`,`subject_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `league_standing_rank_idx` ON `league_standing` (`league_id`,`division_id`,`rank`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `league_ladder_step_history` (
  `id` text PRIMARY KEY NOT NULL,
  `league_id` text NOT NULL,
  `session_id` text,
  `division_id` text,
  `user_id` text NOT NULL,
  `from_step` integer NOT NULL,
  `to_step` integer NOT NULL,
  `delta` integer NOT NULL,
  `reason` text DEFAULT 'up_down_move' NOT NULL,
  `created_by_user_id` text,
  `created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
  FOREIGN KEY (`league_id`) REFERENCES `league`(`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`session_id`) REFERENCES `league_session`(`id`) ON UPDATE no action ON DELETE set null,
  FOREIGN KEY (`division_id`) REFERENCES `league_division`(`id`) ON UPDATE no action ON DELETE set null,
  FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`created_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `league_ladder_step_session_user_idx` ON `league_ladder_step_history` (`session_id`,`user_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `league_ladder_step_league_user_idx` ON `league_ladder_step_history` (`league_id`,`user_id`,`created_at`);
--> statement-breakpoint
ALTER TABLE `event_match` ADD `side_one_label` text;
--> statement-breakpoint
ALTER TABLE `event_match` ADD `side_two_label` text;
--> statement-breakpoint
ALTER TABLE `event_match` ADD `side_one_team_id` text REFERENCES `league_team`(`id`) ON UPDATE no action ON DELETE set null;
--> statement-breakpoint
ALTER TABLE `event_match` ADD `side_two_team_id` text REFERENCES `league_team`(`id`) ON UPDATE no action ON DELETE set null;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `league_join_code_idx` ON `league` (`join_code`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `league_organization_status_idx` ON `league` (`organization_id`,`status`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `league_container_status_idx` ON `league` (`container_type`,`status`,`visibility`);
