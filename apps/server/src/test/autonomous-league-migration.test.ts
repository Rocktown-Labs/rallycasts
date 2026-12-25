import { applyD1Migrations } from "cloudflare:test";
import type { D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, inject, it } from "vitest";

const migrations = inject("d1Migrations") as D1Migration[];
const migration0035 = migrations.find((migration) =>
  migration.name.startsWith("0035_")
);

if (!migration0035) {
  throw new Error("0035 migration was not loaded by the test pool");
}

const MIGRATIONS_BEFORE_0035 = migrations.filter(
  (migration) => !migration.name.startsWith("0035_")
);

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

const NEW_INDEXES = [
  "league_operation_status_idx",
  "league_session_matchup_due_status_idx",
  "league_payment_checkout_session_idx",
  "league_payment_roster_member_idx",
  "league_payment_league_status_idx",
];

const NEW_LEAGUE_COLUMNS = ["operation_mode", "time_zone"];

const NEW_USER_PROFILE_COLUMNS = ["email_notifications_enabled"];

const NEW_SESSION_MATCHUP_COLUMNS = [
  "due_at",
  "scheduled_for",
  "scheduled_by_user_id",
  "video_asset_id",
  "casting_job_id",
  "reported_by_user_id",
  "reported_at",
  "disputed_by_user_id",
  "dispute_reason",
  "reminder_stage",
  "reminder_sent_at",
];

const LEAGUE_PAYMENT_COLUMNS = [
  "id",
  "league_id",
  "roster_member_id",
  "user_id",
  "organization_id",
  "amount_cents",
  "application_fee_cents",
  "currency",
  "status",
  "stripe_checkout_session_id",
  "stripe_payment_intent_id",
  "stripe_refund_id",
  "stripe_transfer_id",
  "expires_at",
  "paid_at",
  "refunded_at",
  "created_at",
  "updated_at",
];

const seed0034Fixture = async () => {
  const statements = [
    env.DB.prepare("INSERT INTO user (id, name, email) VALUES (?, ?, ?)").bind(
      "u_owner",
      "Owner",
      "owner@example.com"
    ),
    env.DB.prepare("INSERT INTO user (id, name, email) VALUES (?, ?, ?)").bind(
      "u_player",
      "Player",
      "player@example.com"
    ),
    env.DB.prepare("INSERT INTO user (id, name, email) VALUES (?, ?, ?)").bind(
      "u_other",
      "Other",
      "other@example.com"
    ),
    env.DB.prepare(
      "INSERT INTO organization (id, name, slug, created_by_user_id) VALUES (?, ?, ?, ?)"
    ).bind("org_one", "Org One", "org-one", "u_owner"),
    env.DB.prepare(
      `INSERT INTO league
        (id, name, format, status, location_label, max_units, season_weeks, current_week, host_user_id, entry_fee_cents, match_window_days)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      "l_one",
      "Legacy League",
      "doubles_fixed",
      "active",
      "Legacy Courts",
      16,
      8,
      2,
      "u_owner",
      2500,
      7
    ),
    env.DB.prepare(
      `INSERT INTO league_roster_member
        (id, league_id, user_id, display_name, payment_status)
       VALUES (?, ?, ?, ?, ?)`
    ).bind("roster_1", "l_one", "u_player", "Player", "paid"),
    env.DB.prepare(
      `INSERT INTO league_session
        (id, league_id, scheduled_at, session_number, week_number)
       VALUES (?, ?, ?, ?, ?)`
    ).bind("session_1", "l_one", 1_760_000_000_000, 1, 1),
    env.DB.prepare(
      `INSERT INTO league_session_matchup
        (id, league_id, session_id, round_number, court_label)
       VALUES (?, ?, ?, ?, ?)`
    ).bind("matchup_1", "l_one", "session_1", 1, "Court 1"),
    env.DB.prepare("INSERT INTO user_profile (user_id) VALUES (?)").bind(
      "u_player"
    ),
  ];

  await env.DB.batch(statements);
};

describe("0035_autonomous_leagues migration", () => {
  it("applies cleanly to a fresh database", async () => {
    await clearDatabase();
    await applyD1Migrations(env.DB, migrations);

    const tables = await listTableNames();
    expect(tables).toContain("league_payment");

    const indexes = await listIndexNames();
    for (const index of NEW_INDEXES) {
      expect(indexes).toContain(index);
    }

    const leagueColumns = await listColumnNames("league");
    for (const column of NEW_LEAGUE_COLUMNS) {
      expect(leagueColumns).toContain(column);
    }

    const userProfileColumns = await listColumnNames("user_profile");
    for (const column of NEW_USER_PROFILE_COLUMNS) {
      expect(userProfileColumns).toContain(column);
    }

    const matchupColumns = await listColumnNames("league_session_matchup");
    for (const column of NEW_SESSION_MATCHUP_COLUMNS) {
      expect(matchupColumns).toContain(column);
    }
    expect(matchupColumns).toHaveLength(36);

    const paymentColumns = await listColumnNames("league_payment");
    expect(paymentColumns.toSorted()).toEqual(
      [...LEAGUE_PAYMENT_COLUMNS].toSorted()
    );

    const applied = await env.DB.prepare(
      "SELECT name FROM d1_migrations ORDER BY id"
    ).all<{ name: string }>();
    expect(applied.results).toHaveLength(migrations.length);
    expect(applied.results.some((row) => row.name.startsWith("0035_"))).toBe(
      true
    );
  });

  it("upgrades a 0034 database while preserving existing rows and defaults", async () => {
    await clearDatabase();
    await applyD1Migrations(env.DB, MIGRATIONS_BEFORE_0035);

    expect(await listTableNames()).not.toContain("league_payment");
    expect(await listColumnNames("league")).not.toContain("operation_mode");
    expect(await listColumnNames("user_profile")).not.toContain(
      "email_notifications_enabled"
    );
    expect(await listColumnNames("league_session_matchup")).not.toContain(
      "due_at"
    );

    await seed0034Fixture();
    await applyD1Migrations(env.DB, migrations);

    const leagueRow = await env.DB.prepare(
      "SELECT operation_mode, time_zone FROM league WHERE id = 'l_one'"
    ).first<{ operation_mode: string; time_zone: string | null }>();
    expect(leagueRow).toEqual({
      operation_mode: "staffed",
      time_zone: null,
    });

    const profileRow = await env.DB.prepare(
      "SELECT email_notifications_enabled FROM user_profile WHERE user_id = 'u_player'"
    ).first<{ email_notifications_enabled: number }>();
    expect(profileRow?.email_notifications_enabled).toBe(1);

    const matchupRow = await env.DB.prepare(
      "SELECT * FROM league_session_matchup WHERE id = 'matchup_1'"
    ).first<Record<string, unknown>>();
    expect(matchupRow).toMatchObject({
      casting_job_id: null,
      court_label: "Court 1",
      dispute_reason: null,
      disputed_by_user_id: null,
      due_at: null,
      reminder_sent_at: null,
      reminder_stage: 0,
      reported_at: null,
      reported_by_user_id: null,
      round_number: 1,
      scheduled_by_user_id: null,
      scheduled_for: null,
      video_asset_id: null,
    });

    // Existing rows can opt into autonomous mode with an IANA zone.
    await env.DB.prepare(
      "UPDATE league SET operation_mode = 'autonomous', time_zone = 'America/Chicago' WHERE id = 'l_one'"
    ).run();
    const updatedLeague = await env.DB.prepare(
      "SELECT operation_mode, time_zone FROM league WHERE id = 'l_one'"
    ).first<{ operation_mode: string; time_zone: string }>();
    expect(updatedLeague).toEqual({
      operation_mode: "autonomous",
      time_zone: "America/Chicago",
    });

    // league_payment defaults and unique constraints behave like event_payment.
    await env.DB.prepare(
      `INSERT INTO league_payment
        (id, league_id, roster_member_id, user_id, organization_id, amount_cents, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        "pay_1",
        "l_one",
        "roster_1",
        "u_player",
        "org_one",
        2500,
        1_760_000_000_000,
        1_760_000_000_000
      )
      .run();

    const paymentRow = await env.DB.prepare(
      "SELECT * FROM league_payment WHERE id = 'pay_1'"
    ).first<Record<string, unknown>>();
    expect(paymentRow).toMatchObject({
      amount_cents: 2500,
      application_fee_cents: 0,
      currency: "usd",
      expires_at: null,
      paid_at: null,
      refunded_at: null,
      status: "pending",
      stripe_checkout_session_id: null,
      stripe_payment_intent_id: null,
      stripe_refund_id: null,
      stripe_transfer_id: null,
    });

    await expect(
      env.DB.prepare(
        `INSERT INTO league_payment
          (id, league_id, roster_member_id, user_id, organization_id, amount_cents, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          "pay_2",
          "l_one",
          "roster_1",
          "u_player",
          "org_one",
          2500,
          1_760_000_000_000,
          1_760_000_000_000
        )
        .run()
    ).rejects.toThrow();

    // New user FKs on league_session_matchup are ON DELETE SET NULL.
    await env.DB.prepare(
      `UPDATE league_session_matchup
       SET scheduled_by_user_id = 'u_other',
           reported_by_user_id = 'u_other',
           disputed_by_user_id = 'u_other'
       WHERE id = 'matchup_1'`
    ).run();
    await env.DB.prepare("DELETE FROM user WHERE id = 'u_other'").run();
    const clearedMatchup = await env.DB.prepare(
      `SELECT scheduled_by_user_id, reported_by_user_id, disputed_by_user_id
       FROM league_session_matchup WHERE id = 'matchup_1'`
    ).first<Record<string, unknown>>();
    expect(clearedMatchup).toEqual({
      disputed_by_user_id: null,
      reported_by_user_id: null,
      scheduled_by_user_id: null,
    });

    // Deleting the roster member cascades to its payment.
    await env.DB.prepare(
      "DELETE FROM league_roster_member WHERE id = 'roster_1'"
    ).run();
    const remainingPayments = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM league_payment WHERE id = 'pay_1'"
    ).first<{ n: number }>();
    expect(remainingPayments?.n).toBe(0);
  });
});
