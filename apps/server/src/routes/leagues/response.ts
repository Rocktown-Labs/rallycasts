import type { Context } from "hono";

import { syncLeagueCoordinator } from "../../lib/league/coordinator-client";
import type { AppEnv } from "../../lib/types";

interface LeagueModeRecord {
  matchWindowDays: number;
  operationMode: "autonomous" | "staffed";
  startTrigger: "manual" | "on_full" | "scheduled" | null;
}

/** Adds the autonomous scheduling fields to a league summary response. */
export const withLeagueMode = <T extends object>(
  summary: T,
  record: LeagueModeRecord
): T & LeagueModeRecord => ({
  ...summary,
  matchWindowDays: record.matchWindowDays,
  operationMode: record.operationMode,
  startTrigger: record.startTrigger,
});

/** Fire-and-forget coordinator sync tied to the request lifetime. */
export const queueLeagueSync = (c: Context<AppEnv>, leagueId: string) => {
  try {
    const pending = syncLeagueCoordinator(c.env, leagueId);
    if (pending) {
      c.executionCtx.waitUntil(pending);
    }
  } catch (error) {
    console.error("League coordinator sync dispatch failed:", error);
  }
};
