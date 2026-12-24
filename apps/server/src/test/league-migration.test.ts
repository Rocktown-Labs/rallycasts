import { applyD1Migrations } from "cloudflare:test";
import type { D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, inject, it } from "vitest";

const migrations = inject("d1Migrations") as D1Migration[];
const migration0034 = migrations.find((migration) =>
  migration.name.startsWith("0034_")
);

if (!migration0034) {
  throw new Error("0034 migration was not loaded by the test pool");
}

const lexicographicTimestamp = 1_750_000_000_000;

const clearDatabase = async () => {
  const result = await env.DB.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'"
  ).all<{ name: string }>();

  let remaining = result.results.map((row) => row.name);
  while (remaining.length > 0) {
    const blocked: string[] = [];
    for (const name of remaining) {
      try {
        // oxlint-disable-next-line eslint/no-await-in-loop -- FK-safe drop order is discovered at runtime
        await env.DB.prepare(
          `DROP TABLE IF EXISTS "${name.replaceAll('"', '""')}"`
        ).run();
      } catch {
        blocked.push(name);
      }
    }
    if (blocked.length === remaining.length) {
      throw new Error(`Could not drop tables: ${blocked.join(", ")}`);
    }
    remaining = blocked;
  }
};

const listTableNames = async () => {
  const result = await env.DB.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table'"
  ).all<{ name: string }>();
  return result.results.map((row) => row.name);
};

const listIndexNames = async () => {
  const result = await env.DB.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'index'"
  ).all<{ name: string }>();
  return result.results.map((row) => row.name);
};

const listColumnNames = async (table: string) => {
  const result = await env.DB.prepare(`PRAGMA table_info("${table}")`).all<{
    name: string;
  }>();
  return result.results.map((row) => row.name);
};

const countRows = async (table: string) => {
  const row = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM "${table}"`
  ).first<{ n: number }>();
  return row?.n ?? 0;
};

const NEW_TABLES = [
  "league_division",
  "league_session",
  "league_check_in",
  "league_session_matchup",
  "league_session_matchup_player",
  "league_standing",
  "league_ladder_step_history",
];

const NEW_INDEXES = [
  "league_division_league_idx",
  "league_team_league_active_idx",
  "league_team_division_idx",
  "league_roster_member_league_active_idx",
  "league_roster_member_league_user_idx",
  "league_roster_member_division_idx",
  "league_session_league_number_idx",
  "league_session_check_in_token_idx",
  "league_session_scheduled_idx",
  "league_session_division_status_idx",
  "league_check_in_session_user_idx",
  "league_check_in_league_user_idx",
  "league_check_in_session_status_idx",
  "league_session_matchup_session_round_idx",
  "league_session_matchup_league_status_idx",
  "league_session_matchup_division_idx",
  "league_session_matchup_player_matchup_idx",
  "league_session_matchup_player_user_idx",
  "league_session_matchup_player_team_idx",
  "league_standing_subject_idx",
  "league_standing_rank_idx",
  "league_ladder_step_session_user_idx",
  "league_ladder_step_league_user_idx",
  "league_join_code_idx",
  "league_organization_status_idx",
  "league_container_status_idx",
];

const NEW_LEAGUE_COLUMNS = [
  "organization_id",
  "join_code",
  "container_type",
  "session_format",
  "description",
  "visibility",
  "division_label",
  "skill_min",
  "skill_max",
  "venue_id",
  "day_of_week",
  "start_time",
  "season_start_at",
  "season_end_at",
  "check_in_mode",
  "check_in_window_minutes",
  "participation_min_pct",
  "participation_grace_sessions",
  "ladder_step_floor",
  "ladder_rolling_cap",
  "standings_sort",
  "playoff_event_id",
  "playoff_seeded_at",
  "updated_by_user_id",
  "matchup_type",
  "rounds_per_night",
  "round_duration_minutes",
  "point_target",
  "win_by",
  "best_of",
  "pool_size",
  "court_labels_json",
];

const MIGRATIONS_BEFORE_0034 = migrations.filter(
  (migration) => !migration.name.startsWith("0034_")
);

const seedLegacyFixture = async () => {
  const statements: D1PreparedStatement[] = [];

  // Users: single-org owner, multi-org owner/admin, zero-org, editor-only.
  const users = [
    ["u_single", "Single Org"],
    ["u_multi", "Multi Org"],
    ["u_zero", "Zero Org"],
    ["u_editor", "Editor Only"],
  ];
  for (const [id, name] of users) {
    statements.push(
      env.DB.prepare(
        "INSERT INTO user (id, name, email) VALUES (?, ?, ?)"
      ).bind(id, name, `${id}@example.com`)
    );
  }

  const organizations = [
    ["org_one", "Org One", "org-one", "u_single"],
    ["org_two", "Org Two", "org-two", "u_multi"],
  ];
  for (const [id, name, slug, createdBy] of organizations) {
    statements.push(
      env.DB.prepare(
        "INSERT INTO organization (id, name, slug, created_by_user_id) VALUES (?, ?, ?, ?)"
      ).bind(id, name, slug, createdBy)
    );
  }

  const memberships = [
    ["org_one", "u_single", "owner"],
    ["org_one", "u_multi", "admin"],
    ["org_two", "u_multi", "owner"],
    ["org_one", "u_editor", "editor"],
  ];
  for (const [organizationId, userId, role] of memberships) {
    statements.push(
      env.DB.prepare(
        "INSERT INTO organization_member (organization_id, user_id, role) VALUES (?, ?, ?)"
      ).bind(organizationId, userId, role)
    );
  }

  const leagues = [
    {
      currentWeek: 3,
      format: "ladder",
      host: "u_single",
      id: "l_ladder",
      location: "Ladder Court",
      maxUnits: 16,
      name: "Legacy Ladder",
      seasonWeeks: 8,
      status: "active",
    },
    {
      currentWeek: 1,
      format: "doubles_fixed",
      host: "u_single",
      id: "l_doubles",
      location: "Court B",
      maxUnits: 12,
      name: "Legacy Doubles",
      seasonWeeks: 6,
      status: "recruiting",
    },
    {
      currentWeek: 0,
      format: "singles",
      host: "u_single",
      id: "l_singles",
      location: "Court C",
      maxUnits: 8,
      name: "Legacy Singles",
      seasonWeeks: 4,
      status: "drafting",
    },
    {
      currentWeek: 2,
      format: "squad_ab",
      host: "u_single",
      id: "l_squad",
      location: "Court D",
      maxUnits: 20,
      name: "Legacy Squad",
      seasonWeeks: 6,
      status: "active",
    },
    {
      currentWeek: 0,
      format: "mlp_draft",
      host: "u_single",
      id: "l_mlp",
      location: "Court E",
      maxUnits: 24,
      name: "Legacy MLP",
      seasonWeeks: 5,
      status: "active",
    },
    {
      currentWeek: 1,
      format: "doubles_fixed",
      host: "u_multi",
      id: "l_multi",
      location: "Court F",
      maxUnits: 12,
      name: "Multi Org Host",
      seasonWeeks: 6,
      status: "active",
    },
    {
      currentWeek: 4,
      format: "ladder",
      host: "u_zero",
      id: "l_zero",
      location: "Court G",
      maxUnits: 10,
      name: "Zero Org Host",
      seasonWeeks: 6,
      status: "active",
    },
    {
      currentWeek: 0,
      format: "singles",
      host: "u_editor",
      id: "l_editor",
      location: "Court H",
      maxUnits: 8,
      name: "Editor Only Host",
      seasonWeeks: 4,
      status: "recruiting",
    },
    {
      currentWeek: 0,
      format: "doubles_fixed",
      host: null,
      id: "l_orphan",
      location: "Court I",
      maxUnits: 8,
      name: "Orphan Host",
      seasonWeeks: 4,
      status: "cancelled",
    },
  ];

  for (const row of leagues) {
    statements.push(
      env.DB.prepare(
        `INSERT INTO league
          (id, name, format, status, location_label, max_units, season_weeks, current_week, host_user_id, entry_fee_cents, match_window_days)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        row.id,
        row.name,
        row.format,
        row.status,
        row.location,
        row.maxUnits,
        row.seasonWeeks,
        row.currentWeek,
        row.host,
        2500,
        7
      )
    );
  }

  statements.push(
    env.DB.prepare(
      `INSERT INTO league_team
        (id, league_id, captain_user_id, name, matches_won, matches_lost, team_points, points_diff, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      "team_a",
      "l_ladder",
      "u_single",
      "Team A",
      3,
      1,
      7,
      12,
      lexicographicTimestamp
    ),
    env.DB.prepare(
      `INSERT INTO league_team
        (id, league_id, captain_user_id, name, matches_won, matches_lost, team_points, points_diff, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      "team_b",
      "l_ladder",
      "u_zero",
      "Team B",
      2,
      2,
      5,
      -4,
      lexicographicTimestamp
    ),
    env.DB.prepare(
      `INSERT INTO league_roster_member
        (id, league_id, user_id, display_name, payment_status, team_id, draft_pick_number)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      "roster_a",
      "l_ladder",
      "u_single",
      "Single Org",
      "paid",
      "team_a",
      1
    ),
    env.DB.prepare(
      `INSERT INTO league_roster_member
        (id, league_id, user_id, display_name, payment_status, squad_line)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).bind("roster_b", "l_ladder", "u_zero", "Zero Org", "free", "SUB"),
    env.DB.prepare(
      `INSERT INTO league_matchup
        (id, league_id, week_number, home_team_id, away_team_id, due_at, status, score_summary)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      "matchup_1",
      "l_ladder",
      2,
      "team_a",
      "team_b",
      lexicographicTimestamp,
      "scheduled",
      "21-15"
    )
  );

  await env.DB.batch(statements);
};

describe("0034_league_operations migration", () => {
  it("applies cleanly to a fresh database", async () => {
    await clearDatabase();
    await applyD1Migrations(env.DB, migrations);

    const tables = await listTableNames();
    for (const table of NEW_TABLES) {
      expect(tables).toContain(table);
    }

    const indexes = await listIndexNames();
    for (const index of NEW_INDEXES) {
      expect(indexes).toContain(index);
    }

    const leagueColumns = await listColumnNames("league");
    for (const column of NEW_LEAGUE_COLUMNS) {
      expect(leagueColumns).toContain(column);
    }

    const eventMatchColumns = await listColumnNames("event_match");
    expect(eventMatchColumns).toEqual(
      expect.arrayContaining([
        "side_one_label",
        "side_one_team_id",
        "side_two_label",
        "side_two_team_id",
      ])
    );

    const applied = await env.DB.prepare(
      "SELECT name FROM d1_migrations ORDER BY id"
    ).all<{ name: string }>();
    expect(applied.results).toHaveLength(migrations.length);
    expect(applied.results.some((row) => row.name.startsWith("0034_"))).toBe(
      true
    );
  });

  it("preserves and backfills legacy 0030 fixture rows", async () => {
    await clearDatabase();
    await applyD1Migrations(env.DB, MIGRATIONS_BEFORE_0034);
    expect(await listColumnNames("league")).not.toContain("organization_id");

    await seedLegacyFixture();
    await applyD1Migrations(env.DB, migrations);

    expect(await countRows("league")).toBe(9);
    expect(await countRows("league_team")).toBe(2);
    expect(await countRows("league_roster_member")).toBe(2);
    expect(await countRows("league_matchup")).toBe(1);

    const ladder = await env.DB.prepare(
      `SELECT
        name, format, status, location_label, max_units, season_weeks,
        current_week, host_user_id, entry_fee_cents, match_window_days,
        organization_id, join_code, container_type, session_format,
        visibility, check_in_mode, check_in_window_minutes,
        participation_min_pct, participation_grace_sessions,
        ladder_step_floor, ladder_rolling_cap, standings_sort,
        matchup_type, rounds_per_night, round_duration_minutes,
        point_target, win_by, best_of, pool_size,
        playoff_event_id, playoff_seeded_at, updated_by_user_id
       FROM league WHERE id = 'l_ladder'`
    ).first<Record<string, unknown>>();

    expect(ladder).toMatchObject({
      best_of: 1,
      check_in_mode: 1,
      check_in_window_minutes: 30,
      container_type: "ladder",
      current_week: 3,
      entry_fee_cents: 2500,
      format: "ladder",
      host_user_id: "u_single",
      join_code: expect.stringMatching(/^[0-9a-f]{12}$/u),
      ladder_rolling_cap: 20,
      ladder_step_floor: 10,
      location_label: "Ladder Court",
      match_window_days: 7,
      matchup_type: "doubles",
      max_units: 16,
      name: "Legacy Ladder",
      organization_id: "org_one",
      participation_grace_sessions: 3,
      participation_min_pct: 50,
      playoff_event_id: null,
      playoff_seeded_at: null,
      point_target: 11,
      pool_size: 4,
      round_duration_minutes: 12,
      rounds_per_night: 3,
      season_weeks: 8,
      session_format: "up_down_ladder",
      standings_sort: "win_pct,avg_point_diff,sessions_played",
      status: "active",
      updated_by_user_id: null,
      visibility: "public",
      win_by: 2,
    });

    const mappingRows = await env.DB.prepare(
      `SELECT id, organization_id, join_code, container_type, session_format
       FROM league ORDER BY id`
    ).all<{
      container_type: string;
      id: string;
      join_code: string | null;
      organization_id: string | null;
      session_format: string | null;
    }>();
    const byId = Object.fromEntries(
      mappingRows.results.map((row) => [row.id, row])
    );

    expect(byId.l_ladder).toMatchObject({
      container_type: "ladder",
      organization_id: "org_one",
      session_format: "up_down_ladder",
    });
    expect(byId.l_doubles).toMatchObject({
      container_type: "league",
      organization_id: "org_one",
      session_format: "fixed_shuffle",
    });
    expect(byId.l_singles).toMatchObject({
      container_type: "league",
      organization_id: "org_one",
      session_format: "social_rotate",
    });
    expect(byId.l_squad).toMatchObject({
      container_type: "league",
      organization_id: "org_one",
      session_format: "pool_play",
    });
    expect(byId.l_mlp).toMatchObject({
      container_type: "league",
      organization_id: "org_one",
      session_format: "pool_play",
    });
    expect(byId.l_multi).toMatchObject({
      container_type: "league",
      join_code: null,
      organization_id: null,
      session_format: "fixed_shuffle",
    });
    expect(byId.l_zero).toMatchObject({
      container_type: "ladder",
      join_code: null,
      organization_id: null,
      session_format: "up_down_ladder",
    });
    expect(byId.l_editor).toMatchObject({
      join_code: null,
      organization_id: null,
      session_format: "social_rotate",
    });
    expect(byId.l_orphan).toMatchObject({
      join_code: null,
      organization_id: null,
      session_format: "fixed_shuffle",
    });

    const joinCodes = mappingRows.results
      .map((row) => row.join_code)
      .filter((code): code is string => code !== null);
    expect(joinCodes).toHaveLength(5);
    expect(new Set(joinCodes).size).toBe(5);

    const team = await env.DB.prepare(
      "SELECT * FROM league_team WHERE id = 'team_a'"
    ).first<Record<string, unknown>>();
    expect(team).toMatchObject({
      active: 1,
      captain_user_id: "u_single",
      division_id: null,
      matches_lost: 1,
      matches_won: 3,
      name: "Team A",
      points_diff: 12,
      skill: null,
      team_points: 7,
      updated_at: null,
    });

    const roster = await env.DB.prepare(
      "SELECT * FROM league_roster_member WHERE id = 'roster_a'"
    ).first<Record<string, unknown>>();
    expect(roster).toMatchObject({
      active: 1,
      created_at: null,
      display_name: "Single Org",
      division_id: null,
      draft_pick_number: 1,
      payment_status: "paid",
      rating: null,
      sub_for_user_id: null,
      team_id: "team_a",
      updated_at: null,
    });

    const matchup = await env.DB.prepare(
      "SELECT * FROM league_matchup WHERE id = 'matchup_1'"
    ).first<Record<string, unknown>>();
    expect(matchup).toMatchObject({
      away_team_id: "team_b",
      home_team_id: "team_a",
      id: "matchup_1",
      league_id: "l_ladder",
      score_summary: "21-15",
      status: "scheduled",
      week_number: 2,
    });
  });

  it("skips a pre-seeded 0034 row and is idempotent on re-run", async () => {
    await clearDatabase();
    await applyD1Migrations(env.DB, MIGRATIONS_BEFORE_0034);

    await env.DB.prepare("INSERT INTO d1_migrations (name) VALUES (?)")
      .bind(migration0034.name)
      .run();

    await applyD1Migrations(env.DB, [migration0034]);
    expect(await listColumnNames("league")).not.toContain("organization_id");

    const preSeededCount = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM d1_migrations WHERE name = ?"
    )
      .bind(migration0034.name)
      .first<{ n: number }>();
    expect(preSeededCount?.n).toBe(1);

    // Remove the synthetic pre-seed and apply for real, then re-run the runner.
    await env.DB.prepare("DELETE FROM d1_migrations WHERE name = ?")
      .bind(migration0034.name)
      .run();
    await applyD1Migrations(env.DB, [migration0034]);
    expect(await listColumnNames("league")).toContain("organization_id");

    await expect(
      applyD1Migrations(env.DB, [migration0034])
    ).resolves.toBeUndefined();
    await expect(
      applyD1Migrations(env.DB, migrations)
    ).resolves.toBeUndefined();

    const appliedCount = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM d1_migrations WHERE name = ?"
    )
      .bind(migration0034.name)
      .first<{ n: number }>();
    expect(appliedCount?.n).toBe(1);
    expect(await countRows("league")).toBe(0);
  });
});
