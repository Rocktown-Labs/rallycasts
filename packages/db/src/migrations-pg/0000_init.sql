CREATE EXTENSION IF NOT EXISTS vector;
--> statement-breakpoint
CREATE TABLE "account" (
	"access_token" text,
	"access_token_expires_at" timestamp with time zone,
	"account_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"id_token" text,
	"password" text,
	"provider_id" text NOT NULL,
	"refresh_token" text,
	"refresh_token_expires_at" timestamp with time zone,
	"scope" text,
	"updated_at" timestamp with time zone NOT NULL,
	"user_id" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "apikey" (
	"config_id" text DEFAULT 'default' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"expires_at" timestamp with time zone,
	"id" text PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"last_refill_at" timestamp with time zone,
	"last_request" timestamp with time zone,
	"metadata" text,
	"name" text,
	"permissions" text,
	"prefix" text,
	"rate_limit_enabled" boolean DEFAULT true NOT NULL,
	"rate_limit_max" integer,
	"rate_limit_time_window" integer,
	"reference_id" text NOT NULL,
	"refill_amount" integer,
	"refill_interval" integer,
	"remaining" integer,
	"request_count" integer,
	"start" text,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "passkey" (
	"aaguid" text,
	"backed_up" boolean NOT NULL,
	"counter" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"credential_id" text NOT NULL,
	"device_type" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"name" text,
	"public_key" text NOT NULL,
	"transports" text,
	"user_id" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "session" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"ip_address" text,
	"token" text NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"user_agent" text,
	"user_id" text NOT NULL,
	CONSTRAINT "session_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "user" (
	"ban_expires" timestamp with time zone,
	"ban_reason" text,
	"banned" boolean DEFAULT false,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"display_username" text,
	"email" text NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"image" text,
	"name" text NOT NULL,
	"role" text DEFAULT 'user',
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"username" text,
	CONSTRAINT "user_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "verification" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"identifier" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"value" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ad_campaign" (
	"advertiser_id" text NOT NULL,
	"city" text,
	"cpm_cents" integer DEFAULT 500 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by_user_id" text,
	"daily_budget_cents" integer DEFAULT 1000 NOT NULL,
	"ends_at" timestamp with time zone,
	"event_id" text NOT NULL,
	"funded_cents" integer DEFAULT 0 NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"placements" text DEFAULT 'both' NOT NULL,
	"rejection_reason" text,
	"reviewed_at" timestamp with time zone,
	"reviewed_by_user_id" text,
	"skill_level" text,
	"spent_cents" integer DEFAULT 0 NOT NULL,
	"starts_at" timestamp with time zone,
	"state" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"total_budget_cents" integer DEFAULT 5000 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"venue_id" text,
	"video_cpm_cents" integer DEFAULT 1500 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ad_creative" (
	"body" text,
	"campaign_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"cta_path" text,
	"id" text PRIMARY KEY NOT NULL,
	"image_url" text,
	"kind" text DEFAULT 'display' NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"title" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"video_id" text
);
--> statement-breakpoint
CREATE TABLE "ad_daily_stat" (
	"campaign_id" text NOT NULL,
	"clicks" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"day" text NOT NULL,
	"impressions" integer DEFAULT 0 NOT NULL,
	"placement" text DEFAULT 'display' NOT NULL,
	"spent_cents" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ad_payment" (
	"amount_cents" integer NOT NULL,
	"campaign_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"currency" text DEFAULT 'usd' NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"stripe_checkout_session_id" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "advertiser" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "caster_availability" (
	"caster_user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"latitude" double precision,
	"longitude" double precision,
	"starts_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'available' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "caster_profile" (
	"base_latitude" double precision,
	"base_longitude" double precision,
	"bio" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"display_name" text,
	"hourly_rate_cents" integer DEFAULT 0 NOT NULL,
	"service_radius_miles" integer DEFAULT 25 NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"stripe_connect_account_id" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE "casting_job" (
	"application_fee_cents" integer DEFAULT 0 NOT NULL,
	"caster_user_id" text,
	"challenge_id" text,
	"charged_cents" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"currency" text DEFAULT 'usd' NOT NULL,
	"ends_at" timestamp with time zone,
	"id" text PRIMARY KEY NOT NULL,
	"notes" text,
	"paid_at" timestamp with time zone,
	"paid_out_at" timestamp with time zone,
	"payment_status" text DEFAULT 'unpaid' NOT NULL,
	"price_cents" integer DEFAULT 0 NOT NULL,
	"refunded_at" timestamp with time zone,
	"requested_hours" double precision NOT NULL,
	"requester_user_id" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'requested' NOT NULL,
	"stripe_payment_intent_id" text,
	"stripe_transfer_id" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"venue_id" text
);
--> statement-breakpoint
CREATE TABLE "casting_job_offer" (
	"caster_user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"distance_miles" double precision,
	"expires_at" timestamp with time zone,
	"id" text PRIMARY KEY NOT NULL,
	"job_id" text NOT NULL,
	"responded_at" timestamp with time zone,
	"status" text DEFAULT 'pending' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "challenge" (
	"caster_fee_cents" integer DEFAULT 0 NOT NULL,
	"caster_tip_cents" integer DEFAULT 0 NOT NULL,
	"caster_user_id" text,
	"casting_split_mode" text,
	"challenged_user_id" text,
	"challenger_user_id" text NOT NULL,
	"court_label" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"is_casted" boolean DEFAULT false,
	"match_mode" text,
	"message" text,
	"partner_user_id" text,
	"payment_status" text DEFAULT 'not_required' NOT NULL,
	"result" text,
	"scheduled_at" timestamp with time zone,
	"status" text DEFAULT 'issued' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"venue_id" text,
	"venue_label" text,
	"video_url" text
);
--> statement-breakpoint
CREATE TABLE "conversation" (
	"casting_job_id" text,
	"challenge_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"type" text DEFAULT 'direct' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "conversation_participant" (
	"conversation_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_read_at" timestamp with time zone,
	"user_id" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "creator_follow" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"creator_user_id" text NOT NULL,
	"follower_user_id" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "event" (
	"bracket_type" text DEFAULT 'single_elimination' NOT NULL,
	"branding_json" text,
	"capacity" integer,
	"check_in_minutes" integer DEFAULT 30 NOT NULL,
	"court_labels_json" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"currency" text DEFAULT 'usd' NOT NULL,
	"description" text,
	"ends_at" timestamp with time zone,
	"entry_fee_cents" integer DEFAULT 0 NOT NULL,
	"event_type" text DEFAULT 'open_play' NOT NULL,
	"host_label" text,
	"host_type" text DEFAULT 'organizer' NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"organization_id" text,
	"organizer_user_id" text NOT NULL,
	"refund_policy" text DEFAULT 'Full refund before registration closes; automatic refund if cancelled.' NOT NULL,
	"registration_deadline" timestamp with time zone,
	"starts_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"venue_id" text
);
--> statement-breakpoint
CREATE TABLE "event_match" (
	"court_label" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"event_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"player_one_score" integer,
	"player_one_user_id" text,
	"player_two_score" integer,
	"player_two_user_id" text,
	"round" integer NOT NULL,
	"scheduled_at" timestamp with time zone,
	"status" text DEFAULT 'scheduled' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"winner_user_id" text
);
--> statement-breakpoint
CREATE TABLE "event_payment" (
	"amount_cents" integer NOT NULL,
	"application_fee_cents" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"currency" text DEFAULT 'usd' NOT NULL,
	"event_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"registration_id" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"stripe_checkout_session_id" text,
	"stripe_payment_intent_id" text,
	"stripe_refund_id" text,
	"stripe_transfer_id" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "event_registration" (
	"checked_in_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"event_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"paid_amount_cents" integer DEFAULT 0 NOT NULL,
	"payment_status" text DEFAULT 'not_required' NOT NULL,
	"seed" integer,
	"status" text DEFAULT 'registered' NOT NULL,
	"stripe_checkout_session_id" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "event_score_submission" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"event_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"match_id" text NOT NULL,
	"note" text,
	"player_one_score" integer NOT NULL,
	"player_two_score" integer NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"submitted_by_user_id" text NOT NULL,
	"winner_user_id" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "friend_request" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"from_user_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"message" text,
	"responded_at" timestamp with time zone,
	"status" text DEFAULT 'pending' NOT NULL,
	"to_user_id" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "friendship" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"requester_user_id" text NOT NULL,
	"user_id" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "live_stream" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"description" text,
	"ended_at" timestamp with time zone,
	"event_id" text,
	"id" text PRIMARY KEY NOT NULL,
	"latency_mode" text DEFAULT 'low' NOT NULL,
	"mux_live_stream_id" text NOT NULL,
	"mux_playback_id" text,
	"mux_stream_key" text NOT NULL,
	"owner_user_id" text NOT NULL,
	"recording_asset_id" text,
	"recording_video_id" text,
	"started_at" timestamp with time zone,
	"status" text DEFAULT 'idle' NOT NULL,
	"title" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"visibility" text DEFAULT 'public' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "message" (
	"body" text NOT NULL,
	"conversation_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"edited_at" timestamp with time zone,
	"id" text PRIMARY KEY NOT NULL,
	"sender_user_id" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notification" (
	"actor_user_id" text,
	"body" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"entity_id" text,
	"entity_type" text NOT NULL,
	"href" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"read_at" timestamp with time zone,
	"title" text NOT NULL,
	"type" text NOT NULL,
	"user_id" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "organization" (
	"bio" text,
	"city" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by_user_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"is_official" boolean DEFAULT false NOT NULL,
	"logo_url" text,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"state" text,
	"stripe_account_id" text,
	"stripe_onboarding_status" text DEFAULT 'not_started' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "organization_member" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"organization_id" text NOT NULL,
	"role" text DEFAULT 'editor' NOT NULL,
	"user_id" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "post" (
	"content" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "post_comment" (
	"content" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"post_id" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "post_like" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"post_id" text NOT NULL,
	"user_id" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "profile_like" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"profile_user_id" text NOT NULL,
	"user_id" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "push_receipt" (
	"checked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"error_code" text,
	"id" text PRIMARY KEY NOT NULL,
	"push_token_id" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"ticket_id" text NOT NULL,
	"user_id" text
);
--> statement-breakpoint
CREATE TABLE "push_token" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"device_id" text,
	"disabled_at" timestamp with time zone,
	"id" text PRIMARY KEY NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"platform" text DEFAULT 'unknown' NOT NULL,
	"token" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "search_document" (
	"content" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"embedding" vector(768),
	"embedding_model" text,
	"embedding_status" text DEFAULT 'pending' NOT NULL,
	"entity_id" text NOT NULL,
	"entity_type" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"metadata_json" text,
	"title" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "share" (
	"channel" text DEFAULT 'copy_link' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"entity_id" text NOT NULL,
	"entity_type" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"recipient_user_id" text,
	"user_id" text
);
--> statement-breakpoint
CREATE TABLE "user_profile" (
	"account_tier" text DEFAULT 'free' NOT NULL,
	"age" integer,
	"bio" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"home_city" text,
	"home_country" text DEFAULT 'US',
	"home_court_name" text,
	"home_latitude" double precision,
	"home_longitude" double precision,
	"home_state" text,
	"is_caster" boolean DEFAULT false NOT NULL,
	"is_organizer" boolean DEFAULT false NOT NULL,
	"is_player" boolean DEFAULT true NOT NULL,
	"onboarding_status" text DEFAULT 'pending' NOT NULL,
	"platform_role" text DEFAULT 'user' NOT NULL,
	"radar_address_id" text,
	"radar_place_id" text,
	"skill_level" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_subscription" (
	"cancel_at_period_end" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"current_period_end" timestamp with time zone,
	"id" text PRIMARY KEY NOT NULL,
	"interval" text NOT NULL,
	"price_id" text NOT NULL,
	"status" text NOT NULL,
	"stripe_customer_id" text NOT NULL,
	"stripe_subscription_id" text NOT NULL,
	"trial_ends_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "venue" (
	"address_line_1" text,
	"address_line_2" text,
	"city" text,
	"country" text DEFAULT 'US',
	"court_count" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by_user_id" text,
	"description" text,
	"discovery_version" integer,
	"google_place_id" text,
	"id" text PRIMARY KEY NOT NULL,
	"latitude" double precision NOT NULL,
	"longitude" double precision NOT NULL,
	"name" text NOT NULL,
	"photo_url" text,
	"postal_code" text,
	"radar_place_id" text,
	"rating" double precision,
	"state" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_ratings_total" integer,
	"venue_type" text DEFAULT 'park' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "venue_visit" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"duration_minutes" integer,
	"entered_at" timestamp with time zone DEFAULT now() NOT NULL,
	"exited_at" timestamp with time zone,
	"id" text PRIMARY KEY NOT NULL,
	"radar_event_id" text,
	"user_id" text NOT NULL,
	"venue_id" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "video" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"description" text,
	"duration_seconds" integer,
	"edit_recipe" text,
	"id" text PRIMARY KEY NOT NULL,
	"latitude" double precision,
	"longitude" double precision,
	"media_type" text DEFAULT 'video' NOT NULL,
	"mux_asset_id" text,
	"mux_playback_id" text,
	"mux_playback_policy" text,
	"mux_status" text,
	"mux_upload_id" text,
	"organization_id" text,
	"owner_user_id" text NOT NULL,
	"published_at" timestamp with time zone,
	"r2_key" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"tagged_user_ids" text,
	"thumbnail_time_seconds" double precision,
	"thumbnail_url" text,
	"title" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"venue_id" text,
	"view_count" integer DEFAULT 0 NOT NULL,
	"visibility" text DEFAULT 'public' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "video_comment" (
	"content" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"is_pinned" boolean DEFAULT false NOT NULL,
	"pinned_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" text NOT NULL,
	"video_id" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "video_like" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" text NOT NULL,
	"video_id" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "video_view" (
	"completed" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text,
	"video_id" text NOT NULL,
	"watched_seconds" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "webhook_event" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"event_type" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"payload_json" text NOT NULL,
	"processed_at" timestamp with time zone,
	"provider" text NOT NULL,
	"provider_event_id" text NOT NULL,
	"status" text DEFAULT 'received' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "league" (
	"caster_mode" text DEFAULT 'optional' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"current_units" integer DEFAULT 0 NOT NULL,
	"current_week" integer DEFAULT 0 NOT NULL,
	"entry_fee_cents" integer DEFAULT 0 NOT NULL,
	"flight_number" integer,
	"format" text NOT NULL,
	"host_user_id" text,
	"id" text PRIMARY KEY NOT NULL,
	"is_video_league" boolean DEFAULT true NOT NULL,
	"location_label" text NOT NULL,
	"match_window_days" integer DEFAULT 7 NOT NULL,
	"max_units" integer NOT NULL,
	"name" text NOT NULL,
	"program_id" text,
	"registration_mode" text DEFAULT 'direct' NOT NULL,
	"season_weeks" integer NOT NULL,
	"start_trigger" text DEFAULT 'on_full' NOT NULL,
	"started_at" timestamp with time zone,
	"status" text DEFAULT 'recruiting' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"workflow_instance_id" text
);
--> statement-breakpoint
CREATE TABLE "league_matchup" (
	"away_team_id" text NOT NULL,
	"caster_user_id" text,
	"due_at" timestamp with time zone DEFAULT now() NOT NULL,
	"home_team_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"league_id" text NOT NULL,
	"score_summary" text,
	"status" text DEFAULT 'scheduled' NOT NULL,
	"video_asset_id" text,
	"video_playback_url" text,
	"week_number" integer NOT NULL,
	"winner_team_id" text
);
--> statement-breakpoint
CREATE TABLE "league_matchup_subgame" (
	"id" text PRIMARY KEY NOT NULL,
	"matchup_id" text NOT NULL,
	"point_weight" integer DEFAULT 1 NOT NULL,
	"score_text" text,
	"slot_type" text NOT NULL,
	"video_asset_id" text,
	"winner_team_id" text
);
--> statement-breakpoint
CREATE TABLE "league_post" (
	"author_user_id" text,
	"body_copy" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"league_id" text NOT NULL,
	"matchup_id" text,
	"post_type" text NOT NULL,
	"video_playback_url" text
);
--> statement-breakpoint
CREATE TABLE "league_program" (
	"cohort_target_units" integer DEFAULT 8 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"entry_fee_cents" integer DEFAULT 0 NOT NULL,
	"flight_weeks" integer DEFAULT 6 NOT NULL,
	"format" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"region_name" text NOT NULL,
	"season" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"year" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "league_program_queue" (
	"id" text PRIMARY KEY NOT NULL,
	"joined_queue_at" timestamp with time zone DEFAULT now() NOT NULL,
	"partner_user_id" text,
	"program_id" text NOT NULL,
	"skill_rating" integer,
	"user_id" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "league_roster_member" (
	"display_name" text NOT NULL,
	"draft_pick_number" integer,
	"id" text PRIMARY KEY NOT NULL,
	"league_id" text NOT NULL,
	"payment_status" text NOT NULL,
	"squad_line" text DEFAULT 'STARTER' NOT NULL,
	"team_id" text,
	"user_id" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "league_team" (
	"captain_user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"league_id" text NOT NULL,
	"matches_lost" integer DEFAULT 0 NOT NULL,
	"matches_won" integer DEFAULT 0 NOT NULL,
	"name" text NOT NULL,
	"points_diff" integer DEFAULT 0 NOT NULL,
	"team_points" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "account" ADD CONSTRAINT "account_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "apikey" ADD CONSTRAINT "apikey_reference_id_user_id_fk" FOREIGN KEY ("reference_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "passkey" ADD CONSTRAINT "passkey_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session" ADD CONSTRAINT "session_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ad_campaign" ADD CONSTRAINT "ad_campaign_advertiser_id_advertiser_id_fk" FOREIGN KEY ("advertiser_id") REFERENCES "public"."advertiser"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ad_campaign" ADD CONSTRAINT "ad_campaign_created_by_user_id_user_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ad_campaign" ADD CONSTRAINT "ad_campaign_event_id_event_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."event"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ad_campaign" ADD CONSTRAINT "ad_campaign_reviewed_by_user_id_user_id_fk" FOREIGN KEY ("reviewed_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ad_campaign" ADD CONSTRAINT "ad_campaign_venue_id_venue_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venue"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ad_creative" ADD CONSTRAINT "ad_creative_campaign_id_ad_campaign_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."ad_campaign"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ad_creative" ADD CONSTRAINT "ad_creative_video_id_video_id_fk" FOREIGN KEY ("video_id") REFERENCES "public"."video"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ad_daily_stat" ADD CONSTRAINT "ad_daily_stat_campaign_id_ad_campaign_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."ad_campaign"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ad_payment" ADD CONSTRAINT "ad_payment_campaign_id_ad_campaign_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."ad_campaign"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ad_payment" ADD CONSTRAINT "ad_payment_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "advertiser" ADD CONSTRAINT "advertiser_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "caster_availability" ADD CONSTRAINT "caster_availability_caster_user_id_caster_profile_user_id_fk" FOREIGN KEY ("caster_user_id") REFERENCES "public"."caster_profile"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "caster_profile" ADD CONSTRAINT "caster_profile_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "casting_job" ADD CONSTRAINT "casting_job_caster_user_id_caster_profile_user_id_fk" FOREIGN KEY ("caster_user_id") REFERENCES "public"."caster_profile"("user_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "casting_job" ADD CONSTRAINT "casting_job_challenge_id_challenge_id_fk" FOREIGN KEY ("challenge_id") REFERENCES "public"."challenge"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "casting_job" ADD CONSTRAINT "casting_job_requester_user_id_user_id_fk" FOREIGN KEY ("requester_user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "casting_job" ADD CONSTRAINT "casting_job_venue_id_venue_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venue"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "casting_job_offer" ADD CONSTRAINT "casting_job_offer_caster_user_id_caster_profile_user_id_fk" FOREIGN KEY ("caster_user_id") REFERENCES "public"."caster_profile"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "casting_job_offer" ADD CONSTRAINT "casting_job_offer_job_id_casting_job_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."casting_job"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "challenge" ADD CONSTRAINT "challenge_caster_user_id_user_id_fk" FOREIGN KEY ("caster_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "challenge" ADD CONSTRAINT "challenge_challenged_user_id_user_id_fk" FOREIGN KEY ("challenged_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "challenge" ADD CONSTRAINT "challenge_challenger_user_id_user_id_fk" FOREIGN KEY ("challenger_user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "challenge" ADD CONSTRAINT "challenge_partner_user_id_user_id_fk" FOREIGN KEY ("partner_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "challenge" ADD CONSTRAINT "challenge_venue_id_venue_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venue"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation" ADD CONSTRAINT "conversation_casting_job_id_casting_job_id_fk" FOREIGN KEY ("casting_job_id") REFERENCES "public"."casting_job"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation" ADD CONSTRAINT "conversation_challenge_id_challenge_id_fk" FOREIGN KEY ("challenge_id") REFERENCES "public"."challenge"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_participant" ADD CONSTRAINT "conversation_participant_conversation_id_conversation_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversation"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_participant" ADD CONSTRAINT "conversation_participant_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creator_follow" ADD CONSTRAINT "creator_follow_creator_user_id_user_id_fk" FOREIGN KEY ("creator_user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creator_follow" ADD CONSTRAINT "creator_follow_follower_user_id_user_id_fk" FOREIGN KEY ("follower_user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event" ADD CONSTRAINT "event_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event" ADD CONSTRAINT "event_organizer_user_id_user_id_fk" FOREIGN KEY ("organizer_user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event" ADD CONSTRAINT "event_venue_id_venue_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venue"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_match" ADD CONSTRAINT "event_match_event_id_event_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."event"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_match" ADD CONSTRAINT "event_match_player_one_user_id_user_id_fk" FOREIGN KEY ("player_one_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_match" ADD CONSTRAINT "event_match_player_two_user_id_user_id_fk" FOREIGN KEY ("player_two_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_match" ADD CONSTRAINT "event_match_winner_user_id_user_id_fk" FOREIGN KEY ("winner_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_payment" ADD CONSTRAINT "event_payment_event_id_event_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."event"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_payment" ADD CONSTRAINT "event_payment_registration_id_event_registration_id_fk" FOREIGN KEY ("registration_id") REFERENCES "public"."event_registration"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_payment" ADD CONSTRAINT "event_payment_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_registration" ADD CONSTRAINT "event_registration_event_id_event_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."event"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_registration" ADD CONSTRAINT "event_registration_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_score_submission" ADD CONSTRAINT "event_score_submission_event_id_event_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."event"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_score_submission" ADD CONSTRAINT "event_score_submission_match_id_event_match_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."event_match"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_score_submission" ADD CONSTRAINT "event_score_submission_submitted_by_user_id_user_id_fk" FOREIGN KEY ("submitted_by_user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_score_submission" ADD CONSTRAINT "event_score_submission_winner_user_id_user_id_fk" FOREIGN KEY ("winner_user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "friend_request" ADD CONSTRAINT "friend_request_from_user_id_user_id_fk" FOREIGN KEY ("from_user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "friend_request" ADD CONSTRAINT "friend_request_to_user_id_user_id_fk" FOREIGN KEY ("to_user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "friendship" ADD CONSTRAINT "friendship_requester_user_id_user_id_fk" FOREIGN KEY ("requester_user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "friendship" ADD CONSTRAINT "friendship_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "live_stream" ADD CONSTRAINT "live_stream_event_id_event_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."event"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "live_stream" ADD CONSTRAINT "live_stream_owner_user_id_user_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "live_stream" ADD CONSTRAINT "live_stream_recording_video_id_video_id_fk" FOREIGN KEY ("recording_video_id") REFERENCES "public"."video"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message" ADD CONSTRAINT "message_conversation_id_conversation_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversation"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message" ADD CONSTRAINT "message_sender_user_id_user_id_fk" FOREIGN KEY ("sender_user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification" ADD CONSTRAINT "notification_actor_user_id_user_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification" ADD CONSTRAINT "notification_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organization" ADD CONSTRAINT "organization_created_by_user_id_user_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organization_member" ADD CONSTRAINT "organization_member_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organization_member" ADD CONSTRAINT "organization_member_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "post" ADD CONSTRAINT "post_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "post" ADD CONSTRAINT "post_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "post_comment" ADD CONSTRAINT "post_comment_post_id_post_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."post"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "post_comment" ADD CONSTRAINT "post_comment_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "post_like" ADD CONSTRAINT "post_like_post_id_post_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."post"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "post_like" ADD CONSTRAINT "post_like_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "profile_like" ADD CONSTRAINT "profile_like_profile_user_id_user_id_fk" FOREIGN KEY ("profile_user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "profile_like" ADD CONSTRAINT "profile_like_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "push_receipt" ADD CONSTRAINT "push_receipt_push_token_id_push_token_id_fk" FOREIGN KEY ("push_token_id") REFERENCES "public"."push_token"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "push_receipt" ADD CONSTRAINT "push_receipt_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "push_token" ADD CONSTRAINT "push_token_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "share" ADD CONSTRAINT "share_recipient_user_id_user_id_fk" FOREIGN KEY ("recipient_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "share" ADD CONSTRAINT "share_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_profile" ADD CONSTRAINT "user_profile_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_subscription" ADD CONSTRAINT "user_subscription_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue" ADD CONSTRAINT "venue_created_by_user_id_user_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_visit" ADD CONSTRAINT "venue_visit_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_visit" ADD CONSTRAINT "venue_visit_venue_id_venue_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venue"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "video" ADD CONSTRAINT "video_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "video" ADD CONSTRAINT "video_owner_user_id_user_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "video" ADD CONSTRAINT "video_venue_id_venue_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venue"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "video_comment" ADD CONSTRAINT "video_comment_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "video_comment" ADD CONSTRAINT "video_comment_video_id_video_id_fk" FOREIGN KEY ("video_id") REFERENCES "public"."video"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "video_like" ADD CONSTRAINT "video_like_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "video_like" ADD CONSTRAINT "video_like_video_id_video_id_fk" FOREIGN KEY ("video_id") REFERENCES "public"."video"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "video_view" ADD CONSTRAINT "video_view_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "video_view" ADD CONSTRAINT "video_view_video_id_video_id_fk" FOREIGN KEY ("video_id") REFERENCES "public"."video"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "league" ADD CONSTRAINT "league_host_user_id_user_id_fk" FOREIGN KEY ("host_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "league" ADD CONSTRAINT "league_program_id_league_program_id_fk" FOREIGN KEY ("program_id") REFERENCES "public"."league_program"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "league_matchup" ADD CONSTRAINT "league_matchup_away_team_id_league_team_id_fk" FOREIGN KEY ("away_team_id") REFERENCES "public"."league_team"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "league_matchup" ADD CONSTRAINT "league_matchup_caster_user_id_user_id_fk" FOREIGN KEY ("caster_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "league_matchup" ADD CONSTRAINT "league_matchup_home_team_id_league_team_id_fk" FOREIGN KEY ("home_team_id") REFERENCES "public"."league_team"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "league_matchup" ADD CONSTRAINT "league_matchup_league_id_league_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."league"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "league_matchup" ADD CONSTRAINT "league_matchup_video_asset_id_video_id_fk" FOREIGN KEY ("video_asset_id") REFERENCES "public"."video"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "league_matchup" ADD CONSTRAINT "league_matchup_winner_team_id_league_team_id_fk" FOREIGN KEY ("winner_team_id") REFERENCES "public"."league_team"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "league_matchup_subgame" ADD CONSTRAINT "league_matchup_subgame_matchup_id_league_matchup_id_fk" FOREIGN KEY ("matchup_id") REFERENCES "public"."league_matchup"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "league_matchup_subgame" ADD CONSTRAINT "league_matchup_subgame_video_asset_id_video_id_fk" FOREIGN KEY ("video_asset_id") REFERENCES "public"."video"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "league_matchup_subgame" ADD CONSTRAINT "league_matchup_subgame_winner_team_id_league_team_id_fk" FOREIGN KEY ("winner_team_id") REFERENCES "public"."league_team"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "league_post" ADD CONSTRAINT "league_post_author_user_id_user_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "league_post" ADD CONSTRAINT "league_post_league_id_league_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."league"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "league_post" ADD CONSTRAINT "league_post_matchup_id_league_matchup_id_fk" FOREIGN KEY ("matchup_id") REFERENCES "public"."league_matchup"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "league_program_queue" ADD CONSTRAINT "league_program_queue_partner_user_id_user_id_fk" FOREIGN KEY ("partner_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "league_program_queue" ADD CONSTRAINT "league_program_queue_program_id_league_program_id_fk" FOREIGN KEY ("program_id") REFERENCES "public"."league_program"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "league_program_queue" ADD CONSTRAINT "league_program_queue_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "league_roster_member" ADD CONSTRAINT "league_roster_member_league_id_league_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."league"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "league_roster_member" ADD CONSTRAINT "league_roster_member_team_id_league_team_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."league_team"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "league_roster_member" ADD CONSTRAINT "league_roster_member_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "league_team" ADD CONSTRAINT "league_team_captain_user_id_user_id_fk" FOREIGN KEY ("captain_user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "league_team" ADD CONSTRAINT "league_team_league_id_league_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."league"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "account_userId_idx" ON "account" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "apikey_config_id_idx" ON "apikey" USING btree ("config_id");--> statement-breakpoint
CREATE INDEX "apikey_reference_id_idx" ON "apikey" USING btree ("reference_id");--> statement-breakpoint
CREATE UNIQUE INDEX "passkey_credential_id_unique" ON "passkey" USING btree ("credential_id");--> statement-breakpoint
CREATE INDEX "passkey_user_id_idx" ON "passkey" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "session_userId_idx" ON "session" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "user_username_unique" ON "user" USING btree ("username");--> statement-breakpoint
CREATE INDEX "verification_identifier_idx" ON "verification" USING btree ("identifier");--> statement-breakpoint
CREATE INDEX "ad_campaign_advertiser_idx" ON "ad_campaign" USING btree ("advertiser_id");--> statement-breakpoint
CREATE INDEX "ad_campaign_event_idx" ON "ad_campaign" USING btree ("event_id");--> statement-breakpoint
CREATE INDEX "ad_campaign_status_idx" ON "ad_campaign" USING btree ("status");--> statement-breakpoint
CREATE INDEX "ad_creative_campaign_idx" ON "ad_creative" USING btree ("campaign_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ad_daily_stat_campaign_day_placement_idx" ON "ad_daily_stat" USING btree ("campaign_id","day","placement");--> statement-breakpoint
CREATE INDEX "ad_daily_stat_day_idx" ON "ad_daily_stat" USING btree ("day");--> statement-breakpoint
CREATE INDEX "ad_payment_campaign_idx" ON "ad_payment" USING btree ("campaign_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ad_payment_checkout_idx" ON "ad_payment" USING btree ("stripe_checkout_session_id");--> statement-breakpoint
CREATE UNIQUE INDEX "advertiser_organization_idx" ON "advertiser" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "caster_availability_caster_idx" ON "caster_availability" USING btree ("caster_user_id");--> statement-breakpoint
CREATE INDEX "caster_availability_window_idx" ON "caster_availability" USING btree ("starts_at","ends_at");--> statement-breakpoint
CREATE INDEX "caster_profile_status_idx" ON "caster_profile" USING btree ("status");--> statement-breakpoint
CREATE INDEX "caster_profile_location_idx" ON "caster_profile" USING btree ("base_latitude","base_longitude");--> statement-breakpoint
CREATE INDEX "casting_job_requester_idx" ON "casting_job" USING btree ("requester_user_id");--> statement-breakpoint
CREATE INDEX "casting_job_caster_idx" ON "casting_job" USING btree ("caster_user_id");--> statement-breakpoint
CREATE INDEX "casting_job_status_idx" ON "casting_job" USING btree ("status");--> statement-breakpoint
CREATE INDEX "casting_job_window_idx" ON "casting_job" USING btree ("starts_at","ends_at");--> statement-breakpoint
CREATE UNIQUE INDEX "casting_job_offer_job_caster_idx" ON "casting_job_offer" USING btree ("job_id","caster_user_id");--> statement-breakpoint
CREATE INDEX "casting_job_offer_status_idx" ON "casting_job_offer" USING btree ("status");--> statement-breakpoint
CREATE INDEX "challenge_challenger_idx" ON "challenge" USING btree ("challenger_user_id");--> statement-breakpoint
CREATE INDEX "challenge_challenged_idx" ON "challenge" USING btree ("challenged_user_id");--> statement-breakpoint
CREATE INDEX "challenge_status_idx" ON "challenge" USING btree ("status");--> statement-breakpoint
CREATE INDEX "challenge_partner_idx" ON "challenge" USING btree ("partner_user_id");--> statement-breakpoint
CREATE INDEX "challenge_caster_idx" ON "challenge" USING btree ("caster_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "conversation_participant_pk" ON "conversation_participant" USING btree ("conversation_id","user_id");--> statement-breakpoint
CREATE INDEX "conversation_participant_user_idx" ON "conversation_participant" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "creator_follow_pair_idx" ON "creator_follow" USING btree ("follower_user_id","creator_user_id");--> statement-breakpoint
CREATE INDEX "creator_follow_creator_idx" ON "creator_follow" USING btree ("creator_user_id");--> statement-breakpoint
CREATE INDEX "creator_follow_follower_idx" ON "creator_follow" USING btree ("follower_user_id");--> statement-breakpoint
CREATE INDEX "event_starts_at_idx" ON "event" USING btree ("starts_at");--> statement-breakpoint
CREATE INDEX "event_venue_idx" ON "event" USING btree ("venue_id");--> statement-breakpoint
CREATE INDEX "event_organizer_idx" ON "event" USING btree ("organizer_user_id");--> statement-breakpoint
CREATE INDEX "event_organization_idx" ON "event" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "event_match_event_round_idx" ON "event_match" USING btree ("event_id","round");--> statement-breakpoint
CREATE INDEX "event_match_player_one_idx" ON "event_match" USING btree ("player_one_user_id");--> statement-breakpoint
CREATE INDEX "event_match_player_two_idx" ON "event_match" USING btree ("player_two_user_id");--> statement-breakpoint
CREATE INDEX "event_match_winner_idx" ON "event_match" USING btree ("winner_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "event_payment_checkout_idx" ON "event_payment" USING btree ("stripe_checkout_session_id");--> statement-breakpoint
CREATE INDEX "event_payment_event_idx" ON "event_payment" USING btree ("event_id");--> statement-breakpoint
CREATE UNIQUE INDEX "event_payment_registration_idx" ON "event_payment" USING btree ("registration_id");--> statement-breakpoint
CREATE UNIQUE INDEX "event_registration_event_user_idx" ON "event_registration" USING btree ("event_id","user_id");--> statement-breakpoint
CREATE INDEX "event_registration_event_status_idx" ON "event_registration" USING btree ("event_id","status");--> statement-breakpoint
CREATE INDEX "event_registration_user_idx" ON "event_registration" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "event_registration_checkout_idx" ON "event_registration" USING btree ("stripe_checkout_session_id");--> statement-breakpoint
CREATE INDEX "event_score_submission_match_status_idx" ON "event_score_submission" USING btree ("match_id","status");--> statement-breakpoint
CREATE INDEX "event_score_submission_event_idx" ON "event_score_submission" USING btree ("event_id");--> statement-breakpoint
CREATE INDEX "event_score_submission_submitted_by_idx" ON "event_score_submission" USING btree ("submitted_by_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "friend_request_pair_pending_idx" ON "friend_request" USING btree ("from_user_id","to_user_id","status");--> statement-breakpoint
CREATE INDEX "friend_request_to_status_idx" ON "friend_request" USING btree ("to_user_id","status");--> statement-breakpoint
CREATE INDEX "friend_request_from_status_idx" ON "friend_request" USING btree ("from_user_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "friendship_pair_idx" ON "friendship" USING btree ("user_id","requester_user_id");--> statement-breakpoint
CREATE INDEX "friendship_user_idx" ON "friendship" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "friendship_requester_idx" ON "friendship" USING btree ("requester_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "live_stream_mux_id_idx" ON "live_stream" USING btree ("mux_live_stream_id");--> statement-breakpoint
CREATE INDEX "live_stream_owner_idx" ON "live_stream" USING btree ("owner_user_id");--> statement-breakpoint
CREATE INDEX "live_stream_status_idx" ON "live_stream" USING btree ("status");--> statement-breakpoint
CREATE INDEX "live_stream_event_idx" ON "live_stream" USING btree ("event_id");--> statement-breakpoint
CREATE INDEX "message_conversation_created_idx" ON "message" USING btree ("conversation_id","created_at");--> statement-breakpoint
CREATE INDEX "message_sender_idx" ON "message" USING btree ("sender_user_id");--> statement-breakpoint
CREATE INDEX "notification_user_read_created_idx" ON "notification" USING btree ("user_id","read_at","created_at");--> statement-breakpoint
CREATE INDEX "notification_entity_idx" ON "notification" USING btree ("entity_type","entity_id");--> statement-breakpoint
CREATE UNIQUE INDEX "organization_slug_idx" ON "organization" USING btree ("slug");--> statement-breakpoint
CREATE UNIQUE INDEX "organization_stripe_account_idx" ON "organization" USING btree ("stripe_account_id");--> statement-breakpoint
CREATE INDEX "organization_location_idx" ON "organization" USING btree ("city","state");--> statement-breakpoint
CREATE UNIQUE INDEX "organization_member_org_user_idx" ON "organization_member" USING btree ("organization_id","user_id");--> statement-breakpoint
CREATE INDEX "organization_member_user_idx" ON "organization_member" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "post_user_idx" ON "post" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "post_created_idx" ON "post" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "post_organization_idx" ON "post" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "post_comment_post_idx" ON "post_comment" USING btree ("post_id");--> statement-breakpoint
CREATE INDEX "post_comment_user_idx" ON "post_comment" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "post_like_user_post_idx" ON "post_like" USING btree ("post_id","user_id");--> statement-breakpoint
CREATE INDEX "post_like_post_idx" ON "post_like" USING btree ("post_id");--> statement-breakpoint
CREATE UNIQUE INDEX "profile_like_pair_idx" ON "profile_like" USING btree ("user_id","profile_user_id");--> statement-breakpoint
CREATE INDEX "profile_like_profile_idx" ON "profile_like" USING btree ("profile_user_id");--> statement-breakpoint
CREATE INDEX "profile_like_user_idx" ON "profile_like" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "push_receipt_status_idx" ON "push_receipt" USING btree ("status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "push_receipt_ticket_idx" ON "push_receipt" USING btree ("ticket_id");--> statement-breakpoint
CREATE UNIQUE INDEX "push_token_token_idx" ON "push_token" USING btree ("token");--> statement-breakpoint
CREATE INDEX "push_token_user_idx" ON "push_token" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "search_document_entity_idx" ON "search_document" USING btree ("entity_type","entity_id");--> statement-breakpoint
CREATE INDEX "search_document_status_idx" ON "search_document" USING btree ("embedding_status");--> statement-breakpoint
CREATE INDEX "search_document_title_idx" ON "search_document" USING btree ("title");--> statement-breakpoint
CREATE INDEX "search_document_embedding_idx" ON "search_document" USING hnsw ("embedding" vector_cosine_ops);--> statement-breakpoint
CREATE INDEX "share_entity_idx" ON "share" USING btree ("entity_type","entity_id");--> statement-breakpoint
CREATE INDEX "share_user_idx" ON "share" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "user_profile_account_tier_idx" ON "user_profile" USING btree ("account_tier");--> statement-breakpoint
CREATE INDEX "user_profile_home_location_idx" ON "user_profile" USING btree ("home_latitude","home_longitude");--> statement-breakpoint
CREATE INDEX "user_subscription_user_idx" ON "user_subscription" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "user_subscription_user_id_unique" ON "user_subscription" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "user_subscription_subscription_idx" ON "user_subscription" USING btree ("stripe_subscription_id");--> statement-breakpoint
CREATE INDEX "venue_location_idx" ON "venue" USING btree ("latitude","longitude");--> statement-breakpoint
CREATE INDEX "venue_city_state_idx" ON "venue" USING btree ("city","state");--> statement-breakpoint
CREATE UNIQUE INDEX "venue_google_place_id_idx" ON "venue" USING btree ("google_place_id");--> statement-breakpoint
CREATE UNIQUE INDEX "venue_radar_place_id_idx" ON "venue" USING btree ("radar_place_id");--> statement-breakpoint
CREATE INDEX "venue_visit_venue_idx" ON "venue_visit" USING btree ("venue_id");--> statement-breakpoint
CREATE INDEX "venue_visit_user_idx" ON "venue_visit" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "venue_visit_entered_idx" ON "venue_visit" USING btree ("entered_at");--> statement-breakpoint
CREATE UNIQUE INDEX "venue_visit_radar_event_idx" ON "venue_visit" USING btree ("radar_event_id");--> statement-breakpoint
CREATE INDEX "video_owner_status_idx" ON "video" USING btree ("owner_user_id","status");--> statement-breakpoint
CREATE INDEX "video_venue_idx" ON "video" USING btree ("venue_id");--> statement-breakpoint
CREATE INDEX "video_organization_idx" ON "video" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "video_mux_asset_id_idx" ON "video" USING btree ("mux_asset_id");--> statement-breakpoint
CREATE INDEX "video_comment_video_idx" ON "video_comment" USING btree ("video_id");--> statement-breakpoint
CREATE INDEX "video_comment_user_idx" ON "video_comment" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "video_like_user_video_idx" ON "video_like" USING btree ("video_id","user_id");--> statement-breakpoint
CREATE INDEX "video_like_video_idx" ON "video_like" USING btree ("video_id");--> statement-breakpoint
CREATE INDEX "video_like_user_idx" ON "video_like" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "video_view_video_created_idx" ON "video_view" USING btree ("video_id","created_at");--> statement-breakpoint
CREATE INDEX "video_view_created_idx" ON "video_view" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "video_view_user_idx" ON "video_view" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "webhook_event_provider_event_idx" ON "webhook_event" USING btree ("provider","provider_event_id");--> statement-breakpoint
CREATE INDEX "webhook_event_provider_status_idx" ON "webhook_event" USING btree ("provider","status");--> statement-breakpoint
CREATE INDEX "league_host_status_idx" ON "league" USING btree ("host_user_id","status");--> statement-breakpoint
CREATE INDEX "league_program_status_idx" ON "league" USING btree ("program_id","status");--> statement-breakpoint
CREATE INDEX "league_matchup_league_week_idx" ON "league_matchup" USING btree ("league_id","week_number");--> statement-breakpoint
CREATE INDEX "league_matchup_due_at_idx" ON "league_matchup" USING btree ("due_at");--> statement-breakpoint
CREATE INDEX "league_matchup_subgame_matchup_idx" ON "league_matchup_subgame" USING btree ("matchup_id");--> statement-breakpoint
CREATE INDEX "league_post_league_created_idx" ON "league_post" USING btree ("league_id","created_at");--> statement-breakpoint
CREATE INDEX "league_program_active_idx" ON "league_program" USING btree ("is_active");--> statement-breakpoint
CREATE INDEX "league_program_region_idx" ON "league_program" USING btree ("region_name","year");--> statement-breakpoint
CREATE INDEX "league_program_queue_program_idx" ON "league_program_queue" USING btree ("program_id","joined_queue_at");--> statement-breakpoint
CREATE INDEX "league_program_queue_user_idx" ON "league_program_queue" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "league_roster_member_league_idx" ON "league_roster_member" USING btree ("league_id");--> statement-breakpoint
CREATE INDEX "league_roster_member_team_idx" ON "league_roster_member" USING btree ("team_id");--> statement-breakpoint
CREATE INDEX "league_roster_member_user_idx" ON "league_roster_member" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "league_team_league_idx" ON "league_team" USING btree ("league_id");