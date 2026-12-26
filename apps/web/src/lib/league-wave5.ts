import type { ScoreRules } from "./game-day";

/**
 * Wave 5 (spec Appendix A) adds fields to existing league responses. These
 * readers take them when the server sends them and fall back when an older
 * server omits them, so the web app works on both sides of the API rollout.
 */

const field = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null && key in value
    ? (value as Record<string, unknown>)[key]
    : undefined;

const nullableString = (value: unknown) => {
  if (value === null) {
    return null;
  }
  return typeof value === "string" && value.length > 0 ? value : undefined;
};

/** A.1: the matchup's real session. `undefined` when the server predates it. */
export const readSessionId = (matchup: object): string | null | undefined =>
  nullableString(field(matchup, "sessionId"));

/** A.1: the league invite code for the viewer's own matchups. */
export const readJoinCode = (matchup: object): string | null | undefined =>
  nullableString(field(matchup, "joinCode"));

/** A.4: the server's answer for "did I skip this week?". */
export const readViewerSkipped = (week: object): boolean | undefined => {
  const value = field(week, "viewerSkipped");
  return typeof value === "boolean" ? value : undefined;
};

export type ViewerPaymentStatus = "free" | "paid" | "pending";

const PAYMENT_STATUSES = new Set<string>(["free", "paid", "pending"]);

/** A.3: the viewer's own entry payment. `null` when not on the roster. */
export const readPaymentStatus = (
  viewer: object
): ViewerPaymentStatus | null | undefined => {
  const value = field(viewer, "paymentStatus");
  if (value === null) {
    return null;
  }
  return typeof value === "string" && PAYMENT_STATUSES.has(value)
    ? (value as ViewerPaymentStatus)
    : undefined;
};

const positiveInt = (value: unknown) =>
  typeof value === "number" && Number.isInteger(value) && value > 0
    ? value
    : null;

/** A.2: scoring rules on the check-in payload (works on private leagues). */
export const readScoreRules = (league: object): ScoreRules | null => {
  const bestOf = positiveInt(field(league, "bestOf"));
  const pointTarget = positiveInt(field(league, "pointTarget"));
  const winBy = positiveInt(field(league, "winBy"));
  return bestOf && pointTarget && winBy ? { bestOf, pointTarget, winBy } : null;
};

/** A.2: "league" or "ladder" from the check-in payload. */
export const readContainerType = (league: object) => {
  const value = field(league, "containerType");
  return value === "league" || value === "ladder" ? value : undefined;
};

/**
 * Picks the viewer's match on a Game Day check-in page. With A.1 the server
 * names each matchup's session; without it, the newest round in the league
 * is the best guess.
 */
export const pickSessionMatchup = <
  M extends { leagueId: string; roundNumber: number },
>(
  matchups: readonly M[],
  leagueId: string,
  sessionId: string
) =>
  matchups
    .filter((row) => {
      if (row.leagueId !== leagueId) {
        return false;
      }
      const rowSession = readSessionId(row);
      return rowSession === undefined || rowSession === sessionId;
    })
    .toSorted((left, right) => right.roundNumber - left.roundNumber)[0];

/** `/leagues/:id/calendar.ics`, with `?code=` for invite-only leagues. */
export const leagueCalendarUrl = (
  serverUrl: string,
  leagueId: string,
  code?: string | null
) => {
  const base = `${serverUrl.replace(/\/+$/u, "")}/api/v1/leagues/${encodeURIComponent(leagueId)}/calendar.ics`;
  return code ? `${base}?code=${encodeURIComponent(code)}` : base;
};

/** Which invite code a league page should carry on its links. */
export const leagueLinkCode = (
  visibility: string,
  arrivedWith: string | undefined,
  revealed: string | null | undefined
) => {
  if (arrivedWith) {
    return arrivedWith;
  }
  return visibility === "public" ? undefined : (revealed ?? undefined);
};

export const ANNOUNCEMENT_MAX_LENGTH = 2000;

export const PER_POOL_OPTIONS = [1, 2, 3, 4] as const;
