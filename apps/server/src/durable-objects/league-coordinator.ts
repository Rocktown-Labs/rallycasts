import { createDb } from "@rallycaststv/db";
import { DurableObject } from "cloudflare:workers";

import { enqueueEventActivity } from "../lib/event-activity";
import type { EventActivityMessage } from "../lib/event-activity";
import {
  advanceAutonomousLeague,
  computeNextLeagueAlarmAt,
  expireLeagueCheckoutHoldsForLeague,
  loadAutonomousLeagueState,
  MAX_AUTONOMOUS_STEPS,
  processAutonomousLeagueReminders,
} from "../lib/league/autonomous";
import type { AutonomousStep } from "../lib/league/autonomous";

export interface LeagueCoordinatorEnv {
  DB: D1Database;
  EVENT_ACTIVITY_QUEUE?: Queue<EventActivityMessage>;
}

export interface LeagueCoordinatorPassResult {
  enqueued: number;
  expiredHolds: number;
  nextAlarmAt: number | null;
  reminders: number;
  steps: AutonomousStep[];
}

const LEAGUE_ID_KEY = "leagueId";
const RETRY_COUNT_KEY = "retryCount";
const REMINDER_ENQUEUE_BATCH = 20;
const TRUNCATED_FOLLOW_UP_MS = 1000;
/** Capped retry backoff for transient downstream failures. */
export const LEAGUE_COORDINATOR_RETRY_DELAYS_MS = [
  5 * 60 * 1000,
  15 * 60 * 1000,
  60 * 60 * 1000,
] as const;

/**
 * One SQLite-backed Durable Object per autonomous league. It serializes all
 * state transitions for the league and keeps exactly one exact-time Alarm
 * armed for the earliest pending deadline (start, week open, reminder, due_at
 * auto-void/close, or checkout-hold expiry).
 *
 * Notification fan-out is enqueued to `EVENT_ACTIVITY_QUEUE`; the DO never
 * awaits external email or push HTTP, so it hibernates immediately.
 */
export class LeagueCoordinator extends DurableObject<LeagueCoordinatorEnv> {
  private async armAlarm(nextAt: number | null) {
    if (nextAt === null) {
      await this.ctx.storage.deleteAlarm();
      return;
    }
    await this.ctx.storage.setAlarm(nextAt);
  }

  private async scheduleRetry(nowMs: number) {
    const previous = (await this.ctx.storage.get<number>(RETRY_COUNT_KEY)) ?? 0;
    const attempt = Math.min(
      Math.max(1, previous + 1),
      LEAGUE_COORDINATOR_RETRY_DELAYS_MS.length
    );
    await this.ctx.storage.put(RETRY_COUNT_KEY, attempt);
    const delay =
      LEAGUE_COORDINATOR_RETRY_DELAYS_MS[attempt - 1] ??
      LEAGUE_COORDINATOR_RETRY_DELAYS_MS.at(-1) ??
      300_000;
    await this.ctx.storage.setAlarm(nowMs + delay);
  }

  private async processLeague(
    leagueId: string,
    nowMs: number
  ): Promise<LeagueCoordinatorPassResult> {
    const db = createDb(this.env.DB);

    const expiredHolds = await expireLeagueCheckoutHoldsForLeague(
      db,
      leagueId,
      nowMs
    );
    const advance = await advanceAutonomousLeague(
      db,
      this.env,
      leagueId,
      nowMs
    );
    const reminderEvents = await processAutonomousLeagueReminders(
      db,
      leagueId,
      nowMs
    );

    let { enqueued } = advance;
    for (
      let index = 0;
      index < reminderEvents.length;
      index += REMINDER_ENQUEUE_BATCH
    ) {
      const batch = reminderEvents.slice(index, index + REMINDER_ENQUEUE_BATCH);
      // oxlint-disable-next-line eslint/no-await-in-loop -- bounded batches keep DO work short while avoiding serial round-trips
      const results = await Promise.allSettled(
        batch.map((event) =>
          enqueueEventActivity(this.env.EVENT_ACTIVITY_QUEUE, {
            leagueId,
            matchupId: event.matchupId,
            stage: event.stage,
            type: "league.matchup.reminder",
          })
        )
      );
      for (const result of results) {
        if (result.status === "fulfilled") {
          if (this.env.EVENT_ACTIVITY_QUEUE) {
            enqueued += 1;
          }
        } else {
          console.error(
            "Failed to enqueue league matchup reminder:",
            result.reason
          );
        }
      }
    }

    const state = await loadAutonomousLeagueState(db, leagueId);
    const nextAlarmAt = state ? computeNextLeagueAlarmAt(state, nowMs) : null;
    // If the pass used every catch-up step, more overdue work may remain whose
    // deadlines are already in the past. Arm a short follow-up so catch-up
    // keeps driving without waiting for the hourly maintenance sweep.
    const truncated = advance.steps.length >= MAX_AUTONOMOUS_STEPS;
    const armedAt = truncated
      ? Math.min(
          nextAlarmAt ?? Number.POSITIVE_INFINITY,
          nowMs + TRUNCATED_FOLLOW_UP_MS
        )
      : nextAlarmAt;
    await this.armAlarm(armedAt);

    return {
      enqueued,
      expiredHolds,
      nextAlarmAt: armedAt,
      reminders: reminderEvents.length,
      steps: advance.steps,
    };
  }

  /** Event-driven RPC: run one pass now and re-arm the next deadline. */
  async sync(leagueId: string): Promise<LeagueCoordinatorPassResult> {
    const stored = await this.ctx.storage.get<string>(LEAGUE_ID_KEY);
    if (!stored) {
      await this.ctx.storage.put(LEAGUE_ID_KEY, leagueId);
    }
    const nowMs = Date.now();
    try {
      const result = await this.processLeague(leagueId, nowMs);
      await this.ctx.storage.delete(RETRY_COUNT_KEY);
      return result;
    } catch (error) {
      console.error("League coordinator sync failed:", error);
      await this.scheduleRetry(nowMs);
      throw error;
    }
  }

  /** Exact-time alarm: run the same pass and arm the next deadline. */
  async alarm(): Promise<void> {
    const leagueId = await this.ctx.storage.get<string>(LEAGUE_ID_KEY);
    if (!leagueId) {
      return;
    }
    const nowMs = Date.now();
    try {
      await this.processLeague(leagueId, nowMs);
      await this.ctx.storage.delete(RETRY_COUNT_KEY);
    } catch (error) {
      console.error("League coordinator alarm failed:", error);
      await this.scheduleRetry(nowMs);
    }
  }
}
