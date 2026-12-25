import { createDb } from "@rallycaststv/db";
import { user } from "@rallycaststv/db/schema/auth";
import {
  event,
  eventMatch,
  eventRegistration,
  notification,
  organizationMember,
} from "@rallycaststv/db/schema/domain";
import {
  league,
  leaguePayment,
  leagueRosterMember,
  leagueSession,
  leagueSessionMatchup,
} from "@rallycaststv/db/schema/leagues";
import { and, eq, inArray, like, or, sql } from "drizzle-orm";

import { LEAGUE_START_BLOCKED_TITLE } from "../lib/event-activity";
import {
  CHECKOUT_HOLD_GRACE_MS,
  computeWeekWindowStart,
  REMINDER_DUE_SOON_MS,
  REMINDER_OVERDUE_MS,
} from "../lib/league/autonomous";
import { getLeagueCoordinatorStub } from "../lib/league/coordinator-client";
import { MIN_ENTRANTS, MIN_SINGLES_ENTRANTS } from "../lib/league/presets";
import { checkPushReceipts } from "../lib/push";

export interface MaintenanceEnv {
  DB: D1Database;
  EMAIL?: SendEmail;
  EXPO_ACCESS_TOKEN?: string;
  LEAGUE_COORDINATOR?: DurableObjectNamespace;
  USER_NOTIFICATIONS?: DurableObjectNamespace;
}

/** Cap autonomous league reconciliation work per hourly run. */
export const MAX_RECONCILED_LEAGUES = 50;
const DAY_MS = 86_400_000;

/** Archive published events this long after they end. */
const EVENT_ARCHIVE_GRACE_MS = 48 * 60 * 60 * 1000;
/** Events without an explicit end are assumed to run for one day. */
const DEFAULT_EVENT_DURATION_MS = 24 * 60 * 60 * 1000;
/** Demo accounts are recreated on demand by the seed-demo endpoint. */
const DEMO_USER_ID_PATTERN = "demo-%";
const DEMO_EMAIL_PATTERN = "%@rallycasts.demo";

export interface MaintenanceResult {
  archivedAsCompleted: number;
  archivedAsCancelled: number;
  deletedDemoMatches: number;
  deletedDemoRegistrations: number;
  deletedDemoUsers: number;
  pushReceiptsChecked: number;
  pushTokensDisabled: number;
  reconciledAutonomousLeagues: number;
}

const eventEndMillis = sql<number>`COALESCE(${event.endsAt}, ${event.startsAt} + ${DEFAULT_EVENT_DURATION_MS})`;

/**
 * Self-healing backstop for autonomous leagues whose exact-time DO alarm was
 * missed (for example a row seeded directly in D1). It only pings the
 * per-league coordinator for rows with an overdue deadline or pending hold;
 * it never advances state itself and never polls healthy leagues.
 */
export async function reconcileAutonomousLeagues(
  db: ReturnType<typeof createDb>,
  env: Pick<MaintenanceEnv, "LEAGUE_COORDINATOR">,
  now: number = Date.now()
): Promise<number> {
  const namespace = env.LEAGUE_COORDINATOR;
  if (!namespace) {
    return 0;
  }

  try {
    const holdCutoff = now - CHECKOUT_HOLD_GRACE_MS;
    const eligibleRosterCount = sql`(SELECT count(*) FROM ${leagueRosterMember} WHERE ${leagueRosterMember.leagueId} = ${league.id} AND ${leagueRosterMember.active} = 1 AND ${leagueRosterMember.paymentStatus} IN ('free','paid'))`;
    const minimumRoster = sql`CASE WHEN ${league.matchupType} = 'singles' THEN ${MIN_SINGLES_ENTRANTS} ELSE ${MIN_ENTRANTS} END`;
    const overdueStart = and(
      eq(league.status, "recruiting"),
      eq(league.startTrigger, "scheduled"),
      sql`${league.seasonStartAt} IS NOT NULL`,
      sql`${league.seasonStartAt} <= ${now}`,
      sql`${eligibleRosterCount} >= ${minimumRoster}`
    );
    // A scheduled start that passes below the minimum stays recruiting, but the
    // org admins still need the one-time blocked-start notice. Exclude rows
    // already notified so they can't crowd out other overdue leagues forever.
    // Only include blocked starts that have at least one possible recipient so
    // a league with no org admins and no remaining host cannot consume a slot
    // forever without ever writing the dedupe notification row.
    const hasBlockedStartRecipient = sql`(${league.hostUserId} IS NOT NULL OR (${league.organizationId} IS NOT NULL AND EXISTS (SELECT 1 FROM ${organizationMember} WHERE ${organizationMember.organizationId} = ${league.organizationId} AND ${organizationMember.role} <> 'editor')))`;
    const overdueBlockedStart = and(
      eq(league.status, "recruiting"),
      eq(league.startTrigger, "scheduled"),
      sql`${league.seasonStartAt} IS NOT NULL AND ${league.seasonStartAt} <= ${now}`,
      sql`${eligibleRosterCount} < ${minimumRoster}`,
      hasBlockedStartRecipient,
      sql`NOT EXISTS (SELECT 1 FROM ${notification} WHERE ${notification.entityType} = 'league' AND ${notification.entityId} = ${league.id} AND ${notification.title} = ${LEAGUE_START_BLOCKED_TITLE})`
    );
    const fullOnFull = and(
      eq(league.status, "recruiting"),
      eq(league.startTrigger, "on_full"),
      sql`${eligibleRosterCount} >= ${league.maxUnits}`
    );
    const pendingHold = sql`EXISTS (SELECT 1 FROM ${leaguePayment} WHERE ${leaguePayment.leagueId} = ${league.id} AND ${leaguePayment.status} = 'pending' AND (${leaguePayment.createdAt} <= ${holdCutoff} OR (${leaguePayment.createdAt} IS NULL AND ${leaguePayment.expiresAt} <= ${now})))`;
    // Only matchups on the currently active session are actionable by the
    // planner; matchups left behind on completed sessions must not pin a
    // league at the front of the reconciliation queue forever.
    const overdueMatchup = sql`EXISTS (SELECT 1 FROM ${leagueSessionMatchup} INNER JOIN ${leagueSession} ON ${leagueSession.id} = ${leagueSessionMatchup.sessionId} WHERE ${leagueSessionMatchup.leagueId} = ${league.id} AND ${leagueSession.status} = 'active' AND ${leagueSessionMatchup.status} IN ('scheduled','in_progress') AND ${leagueSessionMatchup.dueAt} IS NOT NULL AND ${leagueSessionMatchup.dueAt} <= ${now})`;
    const dueReminder = sql`EXISTS (SELECT 1 FROM ${leagueSessionMatchup} INNER JOIN ${leagueSession} ON ${leagueSession.id} = ${leagueSessionMatchup.sessionId} WHERE ${leagueSessionMatchup.leagueId} = ${league.id} AND ${leagueSession.status} = 'active' AND ${leagueSessionMatchup.status} IN ('scheduled','in_progress') AND ${leagueSessionMatchup.dueAt} IS NOT NULL AND ((${leagueSessionMatchup.reminderStage} < 2 AND ${leagueSessionMatchup.dueAt} <= ${now + REMINDER_DUE_SOON_MS}) OR (${leagueSessionMatchup.reminderStage} < 3 AND ${leagueSessionMatchup.dueAt} <= ${now + REMINDER_OVERDUE_MS})))`;
    const overdueSession = sql`EXISTS (SELECT 1 FROM ${leagueSession} WHERE ${leagueSession.leagueId} = ${league.id} AND ${leagueSession.status} = 'active' AND ${leagueSession.scheduledAt} + ${league.matchWindowDays} * ${DAY_MS} <= ${now})`;
    // A void matchup (skip or forced void) keeps its active week open until
    // due_at so the skip can be undone; once due_at passes, the void no longer
    // blocks closure (the planner closes the week at due_at). Flag a session
    // once no scheduled/in_progress matchups remain and every void is due.
    const resolvedActiveSession = sql`EXISTS (SELECT 1 FROM ${leagueSession} WHERE ${leagueSession.leagueId} = ${league.id} AND ${leagueSession.status} = 'active' AND ${leagueSession.scheduledAt} <= ${now} AND EXISTS (SELECT 1 FROM ${leagueSessionMatchup} WHERE ${leagueSessionMatchup.sessionId} = ${leagueSession.id}) AND NOT EXISTS (SELECT 1 FROM ${leagueSessionMatchup} WHERE ${leagueSessionMatchup.sessionId} = ${leagueSession.id} AND (${leagueSessionMatchup.status} IN ('scheduled','in_progress') OR (${leagueSessionMatchup.status} = 'void' AND (${leagueSessionMatchup.dueAt} IS NULL OR ${leagueSessionMatchup.dueAt} > ${now})))))`;
    const readyToComplete = and(
      eq(league.status, "active"),
      sql`${league.currentWeek} >= ${league.seasonWeeks}`,
      sql`EXISTS (SELECT 1 FROM ${leagueSession} WHERE ${leagueSession.leagueId} = ${league.id} AND ${leagueSession.sessionNumber} = ${league.seasonWeeks} AND ${leagueSession.status} = 'completed')`
    );

    const rows = await db
      .select({ id: league.id })
      .from(league)
      .where(
        and(
          eq(league.operationMode, "autonomous"),
          inArray(league.status, ["recruiting", "active"]),
          or(
            overdueStart,
            overdueBlockedStart,
            fullOnFull,
            pendingHold,
            overdueMatchup,
            dueReminder,
            overdueSession,
            resolvedActiveSession,
            readyToComplete
          )
        )
      )
      .orderBy(league.updatedAt)
      .limit(MAX_RECONCILED_LEAGUES);

    const ids = rows.map((row) => row.id);
    if (ids.length < MAX_RECONCILED_LEAGUES) {
      // Week boundaries snap to day_of_week/start_time in the league time
      // zone, which SQL can't evaluate. Fetch the coarse candidates (linear
      // window start already passed) and filter with the planner's exact DST
      // aware helper before spending reconciliation slots.
      const coarseNextWeek = and(
        eq(league.status, "active"),
        sql`${league.currentWeek} < ${league.seasonWeeks}`,
        sql`${league.startedAt} IS NOT NULL`,
        sql`${league.startedAt} + ${league.currentWeek} * ${league.matchWindowDays} * ${DAY_MS} <= ${now}`,
        sql`NOT EXISTS (SELECT 1 FROM ${leagueSession} WHERE ${leagueSession.leagueId} = ${league.id} AND ${leagueSession.sessionNumber} = ${league.currentWeek} + 1)`
      );
      const nextWeekCandidates = await db
        .select({
          currentWeek: league.currentWeek,
          dayOfWeek: league.dayOfWeek,
          id: league.id,
          matchWindowDays: league.matchWindowDays,
          startTime: league.startTime,
          startedAt: league.startedAt,
          timeZone: league.timeZone,
        })
        .from(league)
        .where(and(eq(league.operationMode, "autonomous"), coarseNextWeek))
        .orderBy(league.updatedAt)
        // Bound the coarse scan; exact snapped-week filtering happens in JS
        // and only has to inspect a small multiple of the per-run cap.
        .limit(MAX_RECONCILED_LEAGUES * 4);
      const remaining = MAX_RECONCILED_LEAGUES - ids.length;
      const overdueNextWeekIds = nextWeekCandidates
        .filter((row) => {
          const startedAt = row.startedAt?.getTime() ?? null;
          if (startedAt === null) {
            return false;
          }
          const windowStart = computeWeekWindowStart(
            {
              dayOfWeek: row.dayOfWeek,
              id: row.id,
              matchWindowDays: row.matchWindowDays,
              startTime: row.startTime,
              startedAt,
              timeZone: row.timeZone,
            },
            row.currentWeek + 1
          );
          return windowStart !== null && windowStart <= now;
        })
        .slice(0, remaining)
        .map((row) => row.id);
      const seen = new Set(ids);
      for (const id of overdueNextWeekIds) {
        if (!seen.has(id)) {
          seen.add(id);
          ids.push(id);
        }
      }
    }

    let synced = 0;
    for (const id of ids) {
      try {
        const stub = getLeagueCoordinatorStub(namespace, id);
        // oxlint-disable-next-line eslint/no-await-in-loop -- capped reconciliation backstop, sequential by design
        await stub.sync(id);
        synced += 1;
      } catch (error) {
        console.error(`Failed to reconcile autonomous league ${id}:`, error);
      }
    }
    return synced;
  } catch (error) {
    console.error(
      "Failed to query autonomous leagues for reconciliation:",
      error
    );
    return 0;
  }
}

export async function runMaintenance(
  db: ReturnType<typeof createDb>,
  env?: MaintenanceEnv
): Promise<MaintenanceResult> {
  const result: MaintenanceResult = {
    archivedAsCancelled: 0,
    archivedAsCompleted: 0,
    deletedDemoMatches: 0,
    deletedDemoRegistrations: 0,
    deletedDemoUsers: 0,
    pushReceiptsChecked: 0,
    pushTokensDisabled: 0,
    reconciledAutonomousLeagues: 0,
  };

  if (env) {
    const pushResult = await checkPushReceipts(db, env);
    result.pushReceiptsChecked = pushResult.checked;
    result.pushTokensDisabled = pushResult.disabled;
    result.reconciledAutonomousLeagues = await reconcileAutonomousLeagues(
      db,
      env
    );
  }

  // 1. Archive pass: published events stay public only for a grace window
  // after they end, then move to a terminal status so discovery queries
  // (which filter terminal statuses) drop them. Two set-based statements
  // keep the pass cheap and avoid per-row round trips.
  const archiveCutoff = Date.now() - EVENT_ARCHIVE_GRACE_MS;
  const staleCondition = and(
    eq(event.status, "published"),
    sql`${eventEndMillis} < ${archiveCutoff}`
  );

  // Events that actually played out graduate to completed...
  const completedEvents = await db
    .update(event)
    .set({ status: "completed" })
    .where(
      and(
        staleCondition,
        sql`EXISTS (SELECT 1 FROM ${eventMatch} WHERE ${eventMatch.eventId} = ${event.id} AND ${eventMatch.status} = 'completed')`
      )
    )
    .returning({ id: event.id });
  result.archivedAsCompleted = completedEvents.length;

  // ...everything else stale is cancelled. The first update already moved
  // its rows out of "published", so this only catches the remainder.
  const cancelledEvents = await db
    .update(event)
    .set({ status: "cancelled" })
    .where(staleCondition)
    .returning({ id: event.id });
  result.archivedAsCancelled = cancelledEvents.length;

  // 2. Demo purge pass: demo accounts only exist to fill test brackets, so
  // once their host event is no longer published their rows and accounts go
  // away. Event owners' own rows are never touched. The terminal-event set
  // is a subquery rather than a capped list: the pass deletes the rows it
  // finds, so the candidate set shrinks monotonically and every run makes
  // progress no matter how many terminal events accumulate.
  const terminalEventIds = db
    .select({ id: event.id })
    .from(event)
    .where(inArray(event.status, ["cancelled", "completed"]));

  const deletedMatches = await db
    .delete(eventMatch)
    .where(
      and(
        inArray(eventMatch.eventId, terminalEventIds),
        or(
          like(eventMatch.playerOneUserId, DEMO_USER_ID_PATTERN),
          like(eventMatch.playerTwoUserId, DEMO_USER_ID_PATTERN),
          like(eventMatch.winnerUserId, DEMO_USER_ID_PATTERN)
        )
      )
    )
    .returning({ id: eventMatch.id });
  result.deletedDemoMatches = deletedMatches.length;

  const deletedRegistrations = await db
    .delete(eventRegistration)
    .where(
      and(
        inArray(eventRegistration.eventId, terminalEventIds),
        like(eventRegistration.userId, DEMO_USER_ID_PATTERN)
      )
    )
    .returning({ id: eventRegistration.id });
  result.deletedDemoRegistrations = deletedRegistrations.length;

  // Demo users with no remaining registration or match participation are
  // deleted; user_profile, posts, and notifications cascade with them.
  const deletedUsers = await db
    .delete(user)
    .where(
      and(
        like(user.id, DEMO_USER_ID_PATTERN),
        like(user.email, DEMO_EMAIL_PATTERN),
        sql`NOT EXISTS (SELECT 1 FROM ${eventRegistration} WHERE ${eventRegistration.userId} = ${user.id})`,
        sql`NOT EXISTS (SELECT 1 FROM ${eventMatch} WHERE ${eventMatch.playerOneUserId} = ${user.id} OR ${eventMatch.playerTwoUserId} = ${user.id} OR ${eventMatch.winnerUserId} = ${user.id})`
      )
    )
    .returning({ id: user.id });
  result.deletedDemoUsers = deletedUsers.length;

  return result;
}

export default {
  scheduled(
    _controller: ScheduledController,
    env: MaintenanceEnv,
    ctx: ExecutionContext
  ): void {
    const run = async () => {
      try {
        const result = await runMaintenance(createDb(env.DB), env);
        console.log(
          JSON.stringify({ event: "maintenance_completed", ...result })
        );
      } catch (error) {
        console.error(
          JSON.stringify({
            event: "maintenance_failed",
            message: error instanceof Error ? error.message : "unknown error",
          })
        );
      }
    };

    ctx.waitUntil(run());
  },
};
