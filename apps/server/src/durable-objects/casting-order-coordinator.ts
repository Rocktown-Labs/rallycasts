import { createDb } from "@rallycaststv/db";
import { DurableObject } from "cloudflare:workers";

import {
  cancelForAbsentRequester,
  loadCastingJob,
  sendHeadToParkReminder,
} from "../lib/casting-lifecycle";
import type { CastingEnv } from "../lib/casting-lifecycle";
import {
  nextCoordinatorAlarmAt,
  presenceExpired,
  reminderDue,
} from "../lib/casting-orders";

export type CastingOrderCoordinatorEnv = CastingEnv & { DB: D1Database };

export interface CastingOrderPassResult {
  cancelled: boolean;
  nextAlarmAt: null | number;
  reminded: boolean;
  status: null | string;
}

const JOB_ID_KEY = "jobId";
const RETRY_COUNT_KEY = "retryCount";
/** Capped retry backoff for Stripe or D1 failures. */
export const CASTING_COORDINATOR_RETRY_DELAYS_MS = [
  60 * 1000,
  5 * 60 * 1000,
  15 * 60 * 1000,
] as const;

/**
 * One SQLite-backed Durable Object per casting order. It keeps a single
 * exact-time alarm for the order's next deadline:
 *
 * - the 5-minute presence window after the requester leaves the park: the
 *   alarm cancels the order, settles the refund or $10 trip fee, and tells
 *   the requester and caster, even if nobody opens the order again;
 * - the "Head to the park" reminder 15 minutes before a Later booking.
 *
 * Routes call `sync(jobId)` after any change that moves a deadline. The
 * lazy `presenceExpired` check on reads stays as a fallback.
 */
export class CastingOrderCoordinator extends DurableObject<CastingOrderCoordinatorEnv> {
  private async scheduleRetry(nowMs: number) {
    const previous = (await this.ctx.storage.get<number>(RETRY_COUNT_KEY)) ?? 0;
    const attempt = Math.min(
      previous + 1,
      CASTING_COORDINATOR_RETRY_DELAYS_MS.length
    );
    await this.ctx.storage.put(RETRY_COUNT_KEY, attempt);
    const delay =
      CASTING_COORDINATOR_RETRY_DELAYS_MS[attempt - 1] ??
      CASTING_COORDINATOR_RETRY_DELAYS_MS[0];
    await this.ctx.storage.setAlarm(nowMs + delay);
  }

  private async process(
    jobId: string,
    nowMs: number
  ): Promise<CastingOrderPassResult> {
    const db = createDb(this.env.DB);
    let job = await loadCastingJob(db, jobId);
    if (!job) {
      await this.ctx.storage.deleteAlarm();
      return {
        cancelled: false,
        nextAlarmAt: null,
        reminded: false,
        status: null,
      };
    }
    let cancelled = false;
    let reminded = false;
    if (presenceExpired(job, new Date(nowMs))) {
      const stored = await cancelForAbsentRequester(this.env, db, job);
      if (stored.status !== "cancelled") {
        throw new Error("Presence cancel settlement failed");
      }
      job = stored;
      cancelled = true;
    }
    if (reminderDue(job, nowMs)) {
      await sendHeadToParkReminder(this.env, db, job);
      job = { ...job, reminderSentAt: new Date(nowMs) };
      reminded = true;
    }
    const nextAlarmAt = nextCoordinatorAlarmAt(job, nowMs);
    await (nextAlarmAt === null
      ? this.ctx.storage.deleteAlarm()
      : this.ctx.storage.setAlarm(nextAlarmAt));
    return { cancelled, nextAlarmAt, reminded, status: job.status };
  }

  /** Event-driven RPC: run one pass now and re-arm the next deadline. */
  async sync(jobId: string): Promise<CastingOrderPassResult> {
    await this.ctx.storage.put(JOB_ID_KEY, jobId);
    const nowMs = Date.now();
    try {
      const result = await this.process(jobId, nowMs);
      await this.ctx.storage.delete(RETRY_COUNT_KEY);
      return result;
    } catch (error) {
      console.error("Casting coordinator sync failed:", error);
      await this.scheduleRetry(nowMs);
      throw error;
    }
  }

  /** Exact-time alarm: run the same pass and arm the next deadline. */
  async alarm(): Promise<void> {
    const jobId = await this.ctx.storage.get<string>(JOB_ID_KEY);
    if (!jobId) {
      return;
    }
    const nowMs = Date.now();
    try {
      await this.process(jobId, nowMs);
      await this.ctx.storage.delete(RETRY_COUNT_KEY);
    } catch (error) {
      console.error("Casting coordinator alarm failed:", error);
      await this.scheduleRetry(nowMs);
    }
  }
}
