import { relations, sql } from "drizzle-orm";
import {
  index,
  integer,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

import { user } from "./auth";
// oxlint-disable-next-line import/no-cycle -- cross-schema FKs are lazy Drizzle callbacks
import { castingJob, event, organization, venue, video } from "./domain";

const timestamp = (name: string) =>
  integer(name, { mode: "timestamp_ms" })
    .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
    .notNull();

const nullableTimestamp = (name: string) =>
  integer(name, { mode: "timestamp_ms" });

export const leagueProgram = sqliteTable(
  "league_program",
  {
    cohortTargetUnits: integer("cohort_target_units").default(8).notNull(),
    createdAt: timestamp("created_at"),
    entryFeeCents: integer("entry_fee_cents").default(0).notNull(),
    flightWeeks: integer("flight_weeks").default(6).notNull(),
    format: text("format", {
      enum: ["singles", "doubles_fixed", "squad_ab", "mlp_draft"],
    }).notNull(),
    id: text("id").primaryKey(),
    isActive: integer("is_active", { mode: "boolean" }).default(true).notNull(),
    regionName: text("region_name").notNull(),
    season: text("season", {
      enum: ["spring", "summer", "fall", "winter"],
    }).notNull(),
    updatedAt: timestamp("updated_at"),
    year: integer("year").notNull(),
  },
  (table) => [
    index("league_program_active_idx").on(table.isActive),
    index("league_program_region_idx").on(table.regionName, table.year),
  ]
);

export const leagueProgramQueue = sqliteTable(
  "league_program_queue",
  {
    id: text("id").primaryKey(),
    joinedQueueAt: timestamp("joined_queue_at"),
    partnerUserId: text("partner_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    programId: text("program_id")
      .notNull()
      .references(() => leagueProgram.id, { onDelete: "cascade" }),
    skillRating: integer("skill_rating"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    index("league_program_queue_program_idx").on(
      table.programId,
      table.joinedQueueAt
    ),
    index("league_program_queue_user_idx").on(table.userId),
  ]
);

export const league = sqliteTable(
  "league",
  {
    bestOf: integer("best_of").default(1).notNull(),
    casterMode: text("caster_mode", {
      enum: ["none", "optional", "required"],
    })
      .default("optional")
      .notNull(),
    checkInMode: integer("check_in_mode", { mode: "boolean" })
      .default(true)
      .notNull(),
    checkInWindowMinutes: integer("check_in_window_minutes")
      .default(30)
      .notNull(),
    containerType: text("container_type", { enum: ["league", "ladder"] })
      .default("league")
      .notNull(),
    courtLabelsJson: text("court_labels_json"),
    createdAt: timestamp("created_at"),
    currentUnits: integer("current_units").default(0).notNull(),
    currentWeek: integer("current_week").default(0).notNull(),
    dayOfWeek: integer("day_of_week"),
    description: text("description"),
    divisionLabel: text("division_label"),
    entryFeeCents: integer("entry_fee_cents").default(0).notNull(),
    flightNumber: integer("flight_number"),
    format: text("format", {
      enum: ["singles", "doubles_fixed", "squad_ab", "mlp_draft", "ladder"],
    }).notNull(),
    hostUserId: text("host_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    id: text("id").primaryKey(),
    isVideoLeague: integer("is_video_league", { mode: "boolean" })
      .default(true)
      .notNull(),
    joinCode: text("join_code"),
    ladderRollingCap: integer("ladder_rolling_cap").default(20).notNull(),
    ladderStepFloor: integer("ladder_step_floor").default(10).notNull(),
    locationLabel: text("location_label").notNull(),
    matchWindowDays: integer("match_window_days").default(7).notNull(),
    matchupType: text("matchup_type", { enum: ["doubles", "singles", "team"] })
      .default("doubles")
      .notNull(),
    maxUnits: integer("max_units").notNull(),
    name: text("name").notNull(),
    operationMode: text("operation_mode", {
      enum: ["staffed", "autonomous"],
    })
      .default("staffed")
      .notNull(),
    organizationId: text("organization_id").references(() => organization.id, {
      onDelete: "set null",
    }),
    participationGraceSessions: integer("participation_grace_sessions")
      .default(3)
      .notNull(),
    participationMinPct: integer("participation_min_pct").default(50).notNull(),
    playoffEventId: text("playoff_event_id").references(() => event.id, {
      onDelete: "set null",
    }),
    playoffSeededAt: nullableTimestamp("playoff_seeded_at"),
    pointTarget: integer("point_target").default(11).notNull(),
    poolSize: integer("pool_size").default(4).notNull(),
    programId: text("program_id").references(() => leagueProgram.id, {
      onDelete: "set null",
    }),
    registrationMode: text("registration_mode", {
      enum: ["direct", "draft_live", "draft_async", "rolling_pool"],
    })
      .default("direct")
      .notNull(),
    roundDurationMinutes: integer("round_duration_minutes")
      .default(12)
      .notNull(),
    roundsPerNight: integer("rounds_per_night").default(3).notNull(),
    seasonEndAt: nullableTimestamp("season_end_at"),
    seasonStartAt: nullableTimestamp("season_start_at"),
    seasonWeeks: integer("season_weeks").notNull(),
    sessionFormat: text("session_format", {
      enum: ["social_rotate", "fixed_shuffle", "pool_play", "up_down_ladder"],
    }),
    skillMax: real("skill_max"),
    skillMin: real("skill_min"),
    standingsSort: text("standings_sort")
      .default("win_pct,avg_point_diff,sessions_played")
      .notNull(),
    startTime: text("start_time"),
    startTrigger: text("start_trigger", {
      enum: ["on_full", "scheduled", "manual"],
    })
      .default("on_full")
      .notNull(),
    startedAt: nullableTimestamp("started_at"),
    status: text("status", {
      enum: [
        "recruiting",
        "drafting",
        "active",
        "playoffs",
        "completed",
        "cancelled",
      ],
    })
      .default("recruiting")
      .notNull(),
    timeZone: text("time_zone"),
    updatedAt: timestamp("updated_at"),
    updatedByUserId: text("updated_by_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    venueId: text("venue_id").references(() => venue.id, {
      onDelete: "set null",
    }),
    visibility: text("visibility", { enum: ["public", "private", "hidden"] })
      .default("public")
      .notNull(),
    winBy: integer("win_by").default(2).notNull(),
    workflowInstanceId: text("workflow_instance_id"),
  },
  (table) => [
    index("league_host_status_idx").on(table.hostUserId, table.status),
    index("league_program_status_idx").on(table.programId, table.status),
    index("league_operation_status_idx").on(table.operationMode, table.status),
    index("league_playoff_event_idx").on(table.playoffEventId),
    uniqueIndex("league_join_code_idx").on(table.joinCode),
    index("league_organization_status_idx").on(
      table.organizationId,
      table.status
    ),
    index("league_container_status_idx").on(
      table.containerType,
      table.status,
      table.visibility
    ),
  ]
);

export const leagueDivision = sqliteTable(
  "league_division",
  {
    createdAt: timestamp("created_at"),
    id: text("id").primaryKey(),
    ladderStepFloor: integer("ladder_step_floor"),
    leagueId: text("league_id")
      .notNull()
      .references(() => league.id, { onDelete: "cascade" }),
    maxUnits: integer("max_units"),
    name: text("name").notNull(),
    skillMax: real("skill_max"),
    skillMin: real("skill_min"),
    sortOrder: integer("sort_order").default(0).notNull(),
    updatedAt: timestamp("updated_at"),
  },
  (table) => [
    index("league_division_league_idx").on(table.leagueId, table.sortOrder),
  ]
);

export const leagueTeam = sqliteTable(
  "league_team",
  {
    active: integer("active", { mode: "boolean" }).default(true).notNull(),
    captainUserId: text("captain_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at"),
    divisionId: text("division_id").references(() => leagueDivision.id, {
      onDelete: "set null",
    }),
    id: text("id").primaryKey(),
    leagueId: text("league_id")
      .notNull()
      .references(() => league.id, { onDelete: "cascade" }),
    matchesLost: integer("matches_lost").default(0).notNull(),
    matchesWon: integer("matches_won").default(0).notNull(),
    name: text("name").notNull(),
    pointsDiff: integer("points_diff").default(0).notNull(),
    skill: real("skill"),
    teamPoints: integer("team_points").default(0).notNull(),
    updatedAt: nullableTimestamp("updated_at"),
  },
  (table) => [
    index("league_team_league_idx").on(table.leagueId),
    index("league_team_league_active_idx").on(table.leagueId, table.active),
    index("league_team_division_idx").on(table.divisionId),
  ]
);

export const leagueRosterMember = sqliteTable(
  "league_roster_member",
  {
    active: integer("active", { mode: "boolean" }).default(true).notNull(),
    createdAt: nullableTimestamp("created_at"),
    displayName: text("display_name").notNull(),
    divisionId: text("division_id").references(() => leagueDivision.id, {
      onDelete: "set null",
    }),
    draftPickNumber: integer("draft_pick_number"),
    id: text("id").primaryKey(),
    leagueId: text("league_id")
      .notNull()
      .references(() => league.id, { onDelete: "cascade" }),
    paymentStatus: text("payment_status", {
      enum: ["pending", "paid", "free"],
    }).notNull(),
    rating: real("rating"),
    squadLine: text("squad_line", {
      enum: ["STARTER", "A_TEAM", "B_TEAM", "SUB"],
    })
      .default("STARTER")
      .notNull(),
    subForUserId: text("sub_for_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    teamId: text("team_id").references(() => leagueTeam.id, {
      onDelete: "set null",
    }),
    updatedAt: nullableTimestamp("updated_at"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    index("league_roster_member_league_idx").on(table.leagueId),
    index("league_roster_member_team_idx").on(table.teamId),
    index("league_roster_member_user_idx").on(table.userId),
    index("league_roster_member_league_active_idx").on(
      table.leagueId,
      table.active
    ),
    index("league_roster_member_league_user_idx").on(
      table.leagueId,
      table.userId
    ),
    index("league_roster_member_division_idx").on(table.divisionId),
  ]
);

export const leagueSession = sqliteTable(
  "league_session",
  {
    checkInOpensAt: nullableTimestamp("check_in_opens_at"),
    checkInToken: text("check_in_token"),
    checkInTokenExpiresAt: nullableTimestamp("check_in_token_expires_at"),
    checkedInCount: integer("checked_in_count").default(0).notNull(),
    courtLabelsJson: text("court_labels_json"),
    createdAt: timestamp("created_at"),
    currentRound: integer("current_round").default(0).notNull(),
    divisionId: text("division_id").references(() => leagueDivision.id, {
      onDelete: "set null",
    }),
    endedAt: nullableTimestamp("ended_at"),
    id: text("id").primaryKey(),
    leagueId: text("league_id")
      .notNull()
      .references(() => league.id, { onDelete: "cascade" }),
    planJson: text("plan_json"),
    roundCount: integer("round_count").default(0).notNull(),
    scheduledAt: integer("scheduled_at", { mode: "timestamp_ms" }).notNull(),
    sessionFormat: text("session_format", {
      enum: ["social_rotate", "fixed_shuffle", "pool_play", "up_down_ladder"],
    }),
    sessionNumber: integer("session_number").notNull(),
    startedAt: nullableTimestamp("started_at"),
    status: text("status", {
      enum: ["scheduled", "check_in", "active", "completed", "cancelled"],
    })
      .default("scheduled")
      .notNull(),
    title: text("title"),
    updatedAt: timestamp("updated_at"),
    weekNumber: integer("week_number").notNull(),
  },
  (table) => [
    uniqueIndex("league_session_league_number_idx").on(
      table.leagueId,
      table.sessionNumber
    ),
    uniqueIndex("league_session_check_in_token_idx").on(table.checkInToken),
    index("league_session_scheduled_idx").on(table.scheduledAt),
    index("league_session_division_status_idx").on(
      table.divisionId,
      table.status
    ),
  ]
);

export const leagueCheckIn = sqliteTable(
  "league_check_in",
  {
    availableFromRound: integer("available_from_round").default(0).notNull(),
    checkedInAt: nullableTimestamp("checked_in_at"),
    checkedInByUserId: text("checked_in_by_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at"),
    divisionId: text("division_id").references(() => leagueDivision.id, {
      onDelete: "set null",
    }),
    id: text("id").primaryKey(),
    late: integer("late", { mode: "boolean" }).default(false).notNull(),
    leagueId: text("league_id")
      .notNull()
      .references(() => league.id, { onDelete: "cascade" }),
    method: text("method", { enum: ["qr", "tap", "link", "self"] }).notNull(),
    sessionId: text("session_id")
      .notNull()
      .references(() => leagueSession.id, { onDelete: "cascade" }),
    skipJson: text("skip_json"),
    status: text("status", {
      enum: ["checked_in", "sitting_out", "withdrawn"],
    })
      .default("checked_in")
      .notNull(),
    teamId: text("team_id").references(() => leagueTeam.id, {
      onDelete: "set null",
    }),
    updatedAt: timestamp("updated_at"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    uniqueIndex("league_check_in_session_user_idx").on(
      table.sessionId,
      table.userId
    ),
    index("league_check_in_league_user_idx").on(table.leagueId, table.userId),
    index("league_check_in_session_status_idx").on(
      table.sessionId,
      table.status
    ),
  ]
);

export const leagueSessionMatchup = sqliteTable(
  "league_session_matchup",
  {
    bestOf: integer("best_of").default(1).notNull(),
    castingJobId: text("casting_job_id").references(() => castingJob.id, {
      onDelete: "set null",
    }),
    completedAt: nullableTimestamp("completed_at"),
    courtLabel: text("court_label"),
    createdAt: timestamp("created_at"),
    disputeReason: text("dispute_reason"),
    disputedByUserId: text("disputed_by_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    divisionId: text("division_id").references(() => leagueDivision.id, {
      onDelete: "set null",
    }),
    dueAt: nullableTimestamp("due_at"),
    gamesJson: text("games_json"),
    id: text("id").primaryKey(),
    leagueId: text("league_id")
      .notNull()
      .references(() => league.id, { onDelete: "cascade" }),
    matchupType: text("matchup_type", { enum: ["doubles", "singles", "team"] })
      .default("doubles")
      .notNull(),
    pointTarget: integer("point_target").default(11).notNull(),
    poolLabel: text("pool_label"),
    reminderSentAt: nullableTimestamp("reminder_sent_at"),
    reminderStage: integer("reminder_stage").default(0).notNull(),
    reportedAt: nullableTimestamp("reported_at"),
    reportedByUserId: text("reported_by_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    roundNumber: integer("round_number").notNull(),
    scheduledByUserId: text("scheduled_by_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    scheduledFor: nullableTimestamp("scheduled_for"),
    scoredByUserId: text("scored_by_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    sessionId: text("session_id")
      .notNull()
      .references(() => leagueSession.id, { onDelete: "cascade" }),
    sideALabel: text("side_a_label"),
    sideAScore: integer("side_a_score"),
    sideATeamId: text("side_a_team_id").references(() => leagueTeam.id, {
      onDelete: "set null",
    }),
    sideBLabel: text("side_b_label"),
    sideBScore: integer("side_b_score"),
    sideBTeamId: text("side_b_team_id").references(() => leagueTeam.id, {
      onDelete: "set null",
    }),
    startedAt: nullableTimestamp("started_at"),
    status: text("status", {
      enum: [
        "scheduled",
        "in_progress",
        "completed",
        "forfeit",
        "disputed",
        "void",
      ],
    })
      .default("scheduled")
      .notNull(),
    updatedAt: timestamp("updated_at"),
    videoAssetId: text("video_asset_id").references(() => video.id, {
      onDelete: "set null",
    }),
    winBy: integer("win_by").default(2).notNull(),
    winnerSide: text("winner_side", { enum: ["a", "b"] }),
  },
  (table) => [
    index("league_session_matchup_session_round_idx").on(
      table.sessionId,
      table.roundNumber,
      table.courtLabel
    ),
    index("league_session_matchup_league_status_idx").on(
      table.leagueId,
      table.status
    ),
    index("league_session_matchup_division_idx").on(
      table.divisionId,
      table.sessionId
    ),
    index("league_session_matchup_due_status_idx").on(
      table.dueAt,
      table.status
    ),
  ]
);

export const leagueSessionMatchupPlayer = sqliteTable(
  "league_session_matchup_player",
  {
    createdAt: timestamp("created_at"),
    id: text("id").primaryKey(),
    isSub: integer("is_sub", { mode: "boolean" }).default(false).notNull(),
    matchupId: text("matchup_id")
      .notNull()
      .references(() => leagueSessionMatchup.id, { onDelete: "cascade" }),
    side: text("side", { enum: ["a", "b"] }).notNull(),
    slot: integer("slot").default(0).notNull(),
    subForUserId: text("sub_for_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    teamId: text("team_id").references(() => leagueTeam.id, {
      onDelete: "set null",
    }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    index("league_session_matchup_player_matchup_idx").on(
      table.matchupId,
      table.side,
      table.slot
    ),
    index("league_session_matchup_player_user_idx").on(table.userId),
    index("league_session_matchup_player_team_idx").on(table.teamId),
  ]
);

export const leagueStanding = sqliteTable(
  "league_standing",
  {
    avgPointDiff: real("avg_point_diff").default(0).notNull(),
    divisionId: text("division_id").references(() => leagueDivision.id, {
      onDelete: "set null",
    }),
    eligible: integer("eligible", { mode: "boolean" }).default(true).notNull(),
    gamesLost: integer("games_lost").default(0).notNull(),
    gamesWon: integer("games_won").default(0).notNull(),
    id: text("id").primaryKey(),
    ladderStep: integer("ladder_step"),
    lastPlayedAt: nullableTimestamp("last_played_at"),
    leagueId: text("league_id")
      .notNull()
      .references(() => league.id, { onDelete: "cascade" }),
    matchesLost: integer("matches_lost").default(0).notNull(),
    matchesTied: integer("matches_tied").default(0).notNull(),
    matchesWon: integer("matches_won").default(0).notNull(),
    participationPct: real("participation_pct").default(0).notNull(),
    pointDiff: integer("point_diff").default(0).notNull(),
    pointsAgainst: integer("points_against").default(0).notNull(),
    pointsFor: integer("points_for").default(0).notNull(),
    previousStep: integer("previous_step"),
    rank: integer("rank").default(0).notNull(),
    sessionsEligible: integer("sessions_eligible").default(0).notNull(),
    sessionsPlayed: integer("sessions_played").default(0).notNull(),
    stepDelta: integer("step_delta"),
    subjectId: text("subject_id").notNull(),
    subjectType: text("subject_type", { enum: ["user", "team"] }).notNull(),
    updatedAt: timestamp("updated_at"),
    winPct: real("win_pct").default(0).notNull(),
  },
  (table) => [
    uniqueIndex("league_standing_subject_idx").on(
      table.leagueId,
      table.subjectType,
      table.subjectId
    ),
    index("league_standing_rank_idx").on(
      table.leagueId,
      table.divisionId,
      table.rank
    ),
  ]
);

export const leagueLadderStepHistory = sqliteTable(
  "league_ladder_step_history",
  {
    createdAt: timestamp("created_at"),
    createdByUserId: text("created_by_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    delta: integer("delta").notNull(),
    divisionId: text("division_id").references(() => leagueDivision.id, {
      onDelete: "set null",
    }),
    fromStep: integer("from_step").notNull(),
    id: text("id").primaryKey(),
    leagueId: text("league_id")
      .notNull()
      .references(() => league.id, { onDelete: "cascade" }),
    reason: text("reason").default("up_down_move").notNull(),
    sessionId: text("session_id").references(() => leagueSession.id, {
      onDelete: "set null",
    }),
    toStep: integer("to_step").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    uniqueIndex("league_ladder_step_session_user_idx").on(
      table.sessionId,
      table.userId
    ),
    index("league_ladder_step_league_user_idx").on(
      table.leagueId,
      table.userId,
      table.createdAt
    ),
  ]
);

export const leagueMatchup = sqliteTable(
  "league_matchup",
  {
    awayTeamId: text("away_team_id")
      .notNull()
      .references(() => leagueTeam.id, { onDelete: "cascade" }),
    casterUserId: text("caster_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    dueAt: timestamp("due_at"),
    homeTeamId: text("home_team_id")
      .notNull()
      .references(() => leagueTeam.id, { onDelete: "cascade" }),
    id: text("id").primaryKey(),
    leagueId: text("league_id")
      .notNull()
      .references(() => league.id, { onDelete: "cascade" }),
    scoreSummary: text("score_summary"),
    status: text("status", {
      enum: [
        "scheduled",
        "awaiting_video",
        "awaiting_caster",
        "completed",
        "forfeit",
      ],
    })
      .default("scheduled")
      .notNull(),
    videoAssetId: text("video_asset_id").references(() => video.id, {
      onDelete: "set null",
    }),
    videoPlaybackUrl: text("video_playback_url"),
    weekNumber: integer("week_number").notNull(),
    winnerTeamId: text("winner_team_id").references(() => leagueTeam.id, {
      onDelete: "set null",
    }),
  },
  (table) => [
    index("league_matchup_league_week_idx").on(
      table.leagueId,
      table.weekNumber
    ),
    index("league_matchup_due_at_idx").on(table.dueAt),
  ]
);

export const leagueMatchupSubgame = sqliteTable(
  "league_matchup_subgame",
  {
    id: text("id").primaryKey(),
    matchupId: text("matchup_id")
      .notNull()
      .references(() => leagueMatchup.id, { onDelete: "cascade" }),
    pointWeight: integer("point_weight").default(1).notNull(),
    scoreText: text("score_text"),
    slotType: text("slot_type", {
      enum: [
        "STANDARD",
        "A_TEAM_DOUBLES",
        "B_TEAM_DOUBLES",
        "MIXED_DOUBLES",
        "DREAMBREAKER",
      ],
    }).notNull(),
    videoAssetId: text("video_asset_id").references(() => video.id, {
      onDelete: "set null",
    }),
    winnerTeamId: text("winner_team_id").references(() => leagueTeam.id, {
      onDelete: "set null",
    }),
  },
  (table) => [index("league_matchup_subgame_matchup_idx").on(table.matchupId)]
);

export const leaguePayment = sqliteTable(
  "league_payment",
  {
    amountCents: integer("amount_cents").notNull(),
    applicationFeeCents: integer("application_fee_cents").default(0).notNull(),
    createdAt: timestamp("created_at"),
    currency: text("currency").default("usd").notNull(),
    expiresAt: nullableTimestamp("expires_at"),
    id: text("id").primaryKey(),
    leagueId: text("league_id")
      .notNull()
      .references(() => league.id, { onDelete: "cascade" }),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    paidAt: nullableTimestamp("paid_at"),
    refundedAt: nullableTimestamp("refunded_at"),
    rosterMemberId: text("roster_member_id")
      .notNull()
      .references(() => leagueRosterMember.id, { onDelete: "cascade" }),
    status: text("status", {
      enum: ["pending", "succeeded", "failed", "refunded", "expired"],
    })
      .default("pending")
      .notNull(),
    stripeCheckoutSessionId: text("stripe_checkout_session_id"),
    stripePaymentIntentId: text("stripe_payment_intent_id"),
    stripeRefundId: text("stripe_refund_id"),
    stripeTransferId: text("stripe_transfer_id"),
    updatedAt: timestamp("updated_at").$onUpdate(() => new Date()),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    uniqueIndex("league_payment_checkout_session_idx").on(
      table.stripeCheckoutSessionId
    ),
    uniqueIndex("league_payment_roster_member_idx").on(table.rosterMemberId),
    index("league_payment_league_status_idx").on(table.leagueId, table.status),
  ]
);

export const leaguePaymentRelations = relations(leaguePayment, ({ one }) => ({
  league: one(league, {
    fields: [leaguePayment.leagueId],
    references: [league.id],
  }),
  organization: one(organization, {
    fields: [leaguePayment.organizationId],
    references: [organization.id],
  }),
  rosterMember: one(leagueRosterMember, {
    fields: [leaguePayment.rosterMemberId],
    references: [leagueRosterMember.id],
  }),
  user: one(user, {
    fields: [leaguePayment.userId],
    references: [user.id],
  }),
}));

export const leaguePost = sqliteTable(
  "league_post",
  {
    authorUserId: text("author_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    bodyCopy: text("body_copy").notNull(),
    createdAt: timestamp("created_at"),
    id: text("id").primaryKey(),
    leagueId: text("league_id")
      .notNull()
      .references(() => league.id, { onDelete: "cascade" }),
    matchupId: text("matchup_id").references(() => leagueMatchup.id, {
      onDelete: "set null",
    }),
    postType: text("post_type", {
      enum: ["discussion", "announcement", "video_auto_post", "draft_recap"],
    }).notNull(),
    videoPlaybackUrl: text("video_playback_url"),
  },
  (table) => [
    index("league_post_league_created_idx").on(table.leagueId, table.createdAt),
  ]
);
