ALTER TABLE `league_check_in` ADD `skip_json` text;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `league_playoff_event_idx` ON `league` (`playoff_event_id`);