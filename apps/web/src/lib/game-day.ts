/**
 * Pure helpers for Game Day, standings, playoffs and park league matches
 * (2A-11/12, P-6). Score checks mirror the server's `scoreMatchup` so the
 * form can explain a bad score before it is sent; the server stays the judge.
 */

export interface GameScore {
  a: number;
  b: number;
}

export interface ScoreRules {
  bestOf: number;
  pointTarget: number;
  winBy: number;
}

export const MAX_GAME_POINTS = 99;

export const winsNeeded = (bestOf: number) => Math.ceil(bestOf / 2);

const inRange = (value: number) =>
  Number.isInteger(value) && value >= 0 && value <= MAX_GAME_POINTS;

export type GameProblem =
  | "GAME_NOT_FINISHED"
  | "IMPOSSIBLE_SCORE"
  | "MISSING_SCORE"
  | "OUT_OF_RANGE"
  | "TIE";

export const checkGame = (
  game: GameScore,
  rules: Pick<ScoreRules, "pointTarget" | "winBy">
): { problem?: GameProblem; winner?: "a" | "b" } => {
  if (Number.isNaN(game.a) || Number.isNaN(game.b)) {
    return { problem: "MISSING_SCORE" };
  }
  if (!(inRange(game.a) && inRange(game.b))) {
    return { problem: "OUT_OF_RANGE" };
  }
  if (game.a === game.b) {
    return { problem: "TIE" };
  }
  const high = Math.max(game.a, game.b);
  const low = Math.min(game.a, game.b);
  if (high < rules.pointTarget || high - low < rules.winBy) {
    return { problem: "GAME_NOT_FINISHED" };
  }
  if (
    high > rules.pointTarget &&
    (rules.winBy < 2 || high - low !== rules.winBy)
  ) {
    return { problem: "IMPOSSIBLE_SCORE" };
  }
  return { winner: game.a > game.b ? "a" : "b" };
};

const PROBLEM_COPY: Record<GameProblem, string> = {
  GAME_NOT_FINISHED: "isn't finished yet",
  IMPOSSIBLE_SCORE: "can't end that way",
  MISSING_SCORE: "needs a score for both sides",
  OUT_OF_RANGE: `needs scores from 0 to ${MAX_GAME_POINTS}`,
  TIE: "can't end in a tie",
};

export interface ScoreCheck {
  error: string | null;
  games: GameScore[];
  gamesWonA: number;
  gamesWonB: number;
  winner: "a" | "b" | null;
}

const isBlankRow = (row: { a: string; b: string }) =>
  row.a.trim() === "" && row.b.trim() === "";

/**
 * Parses raw inputs ("11", "") into games. Only blank rows after the last
 * filled one are dropped, so "Game N" in messages matches the row on screen.
 */
export const parseGameInputs = (rows: { a: string; b: string }[]) => {
  const lastFilled = rows.findLastIndex((row) => !isBlankRow(row));
  return rows.slice(0, lastFilled + 1).map((row): GameScore => {
    const a = row.a.trim();
    const b = row.b.trim();
    return {
      a: /^\d+$/u.test(a) ? Number(a) : Number.NaN,
      b: /^\d+$/u.test(b) ? Number(b) : Number.NaN,
    };
  });
};

export const checkScore = (
  games: GameScore[],
  rules: ScoreRules
): ScoreCheck => {
  const needed = winsNeeded(rules.bestOf);
  let gamesWonA = 0;
  let gamesWonB = 0;
  const result = (error: string | null): ScoreCheck => {
    let winner: ScoreCheck["winner"] = null;
    if (!error) {
      winner = gamesWonA > gamesWonB ? "a" : "b";
    }
    return { error, games, gamesWonA, gamesWonB, winner };
  };
  if (games.length === 0) {
    return result("Enter at least one game.");
  }
  if (games.length > rules.bestOf) {
    return result(`This match is best of ${rules.bestOf}.`);
  }
  for (const [index, game] of games.entries()) {
    if (gamesWonA >= needed || gamesWonB >= needed) {
      return result(
        `The match was already won before game ${index + 1}. Remove it.`
      );
    }
    const check = checkGame(game, rules);
    if (check.problem) {
      return result(`Game ${index + 1} ${PROBLEM_COPY[check.problem]}.`);
    }
    if (check.winner === "a") {
      gamesWonA += 1;
    } else {
      gamesWonB += 1;
    }
  }
  if (gamesWonA < needed && gamesWonB < needed) {
    return result(
      `Best of ${rules.bestOf}: someone needs ${needed} game${needed === 1 ? "" : "s"} to win.`
    );
  }
  return result(null);
};

/** "Games to 11, win by 2 (deuce: 12-10, 13-11…)" */
export const scoreRulesHint = (rules: ScoreRules) => {
  const target = rules.pointTarget;
  const base = `Best of ${rules.bestOf} · games to ${target}, win by ${rules.winBy}`;
  return rules.winBy >= 2
    ? `${base}. Past ${target - 1}-${target - 1}, play on until someone leads by ${rules.winBy} (e.g. ${target + 1}-${target - 1}, ${target + 2}-${target}).`
    : `${base}.`;
};

// ---------------------------------------------------------------------------
// Session selection (spec §7.2)
// ---------------------------------------------------------------------------

interface SessionLike {
  id: string;
  scheduledAt: string;
  status: string;
}

/** Tonight's session still counts as upcoming for this long after its start. */
const SESSION_GRACE_MS = 12 * 60 * 60 * 1000;

const byStart = (left: SessionLike, right: SessionLike) =>
  Date.parse(left.scheduledAt) - Date.parse(right.scheduledAt);

/**
 * URL session, else the active one, else check-in, else the soonest upcoming
 * scheduled session, else the latest overdue scheduled one, else the most
 * recently completed one.
 */
export const pickGameDaySession = <T extends SessionLike>(
  sessions: readonly T[],
  sessionId?: string,
  now = Date.now()
): T | null => {
  const fromUrl = sessionId
    ? sessions.find((session) => session.id === sessionId)
    : undefined;
  if (fromUrl) {
    return fromUrl;
  }
  const active = sessions.find((session) => session.status === "active");
  if (active) {
    return active;
  }
  const checkIn = sessions.find((session) => session.status === "check_in");
  if (checkIn) {
    return checkIn;
  }
  const scheduled = sessions
    .filter((session) => session.status === "scheduled")
    .toSorted(byStart);
  const upcoming = scheduled.find(
    (session) => Date.parse(session.scheduledAt) >= now - SESSION_GRACE_MS
  );
  if (upcoming) {
    return upcoming;
  }
  const overdue = scheduled.at(-1);
  if (overdue) {
    return overdue;
  }
  return (
    sessions
      .filter((session) => session.status === "completed")
      .toSorted(
        (left, right) =>
          Date.parse(right.scheduledAt) - Date.parse(left.scheduledAt)
      )[0] ?? null
  );
};

// ---------------------------------------------------------------------------
// Matchups
// ---------------------------------------------------------------------------

export const MATCHUP_STATUS_LABELS: Record<string, string> = {
  completed: "Final",
  disputed: "Disputed",
  forfeit: "Forfeit",
  in_progress: "In play",
  scheduled: "To play",
  void: "Void",
};

export const matchupStatusLabel = (status: string) =>
  MATCHUP_STATUS_LABELS[status] ?? status;

export const isFinalStatus = (status: string) =>
  status === "completed" || status === "forfeit";

interface ByePlayer {
  displayName: string;
  userId: string;
}

/**
 * Who sat out a round: checked-in players not in any of its matchups. The
 * matchups read has no byes field, so this fills in after a reload.
 */
export const computeByes = <P extends ByePlayer>(
  present: readonly P[],
  matchups: readonly {
    sideA: { players: { userId: string }[] };
    sideB: { players: { userId: string }[] };
    status: string;
  }[]
) => {
  const playing = new Set(
    matchups.flatMap((matchup) =>
      matchup.status === "void"
        ? []
        : [
            ...matchup.sideA.players.map((player) => player.userId),
            ...matchup.sideB.players.map((player) => player.userId),
          ]
    )
  );
  return present.filter((player) => !playing.has(player.userId));
};

/** "11-7, 9-11, 11-4" */
export const formatGames = (games: readonly GameScore[]) =>
  games.map((game) => `${game.a}-${game.b}`).join(", ");

// ---------------------------------------------------------------------------
// Ladder
// ---------------------------------------------------------------------------

/** "Step 4 → Step 2 (+2)", "Step 1 · Top", "Step 3 (held)". */
export const formatLadderStep = (
  step: number | null,
  previousStep: number | null
) => {
  if (step === null) {
    return "Unplaced";
  }
  if (previousStep === null || previousStep === step) {
    return step === 1 ? "Step 1 · Top" : `Step ${step}`;
  }
  const delta = previousStep - step;
  const sign = delta > 0 ? "+" : "−";
  return `Step ${previousStep} → Step ${step} (${sign}${Math.abs(delta)})`;
};

export const ladderMoveTone = (delta: number) => {
  if (delta > 0) {
    return "climb" as const;
  }
  return delta < 0 ? ("down" as const) : ("hold" as const);
};

// ---------------------------------------------------------------------------
// Playoffs
// ---------------------------------------------------------------------------

export const QUALIFIER_PRESETS = [2, 4, 8, 16, 32, 64] as const;
export const QUALIFIERS_MIN = 2;
export const QUALIFIERS_MAX = 64;

interface SeedableRow {
  divisionId: string | null;
  eligible: boolean;
  rank: number;
}

/**
 * Client-side copy of the seeding order: same division, eligible unless
 * included on purpose, by rank, first `qualifiers`. The server re-checks.
 */
export const previewSeeds = <T extends SeedableRow>(
  rows: readonly T[],
  options: {
    divisionId?: string | null;
    includeIneligible: boolean;
    qualifiers: number;
  }
) => {
  const inDivision = rows.filter(
    (row) => !options.divisionId || row.divisionId === options.divisionId
  );
  const pool = inDivision
    .filter((row) => options.includeIneligible || row.eligible)
    .toSorted((left, right) => left.rank - right.rank);
  return {
    ineligibleCount: inDivision.filter((row) => !row.eligible).length,
    poolSize: pool.length,
    seeds: pool.slice(0, options.qualifiers),
  };
};

export const parseQualifiers = (value: string) => {
  if (!/^\d+$/u.test(value.trim())) {
    return null;
  }
  const parsed = Number(value);
  return parsed >= QUALIFIERS_MIN && parsed <= QUALIFIERS_MAX ? parsed : null;
};

/** "Court 1, Court 2" → ["Court 1", "Court 2"] (1..50, ≤40 chars each). */
export const parseCourtLabels = (value: string) =>
  [
    ...new Set(
      value
        .split(/[\n,]+/u)
        .map((item) => item.trim())
        .filter(Boolean)
    ),
  ]
    .slice(0, 50)
    .map((label) => label.slice(0, 40));

// ---------------------------------------------------------------------------
// Park leagues
// ---------------------------------------------------------------------------

/** "Due in 3d 4h", "Due in 45m", "Overdue". */
export const formatDueCountdown = (dueAt: string | null, now = Date.now()) => {
  if (!dueAt) {
    return null;
  }
  const ms = Date.parse(dueAt) - now;
  if (Number.isNaN(ms)) {
    return null;
  }
  if (ms <= 0) {
    return "Overdue";
  }
  const minutes = Math.floor(ms / 60_000);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  if (days > 0) {
    return `Due in ${days}d ${hours}h`;
  }
  if (hours > 0) {
    return `Due in ${hours}h ${minutes % 60}m`;
  }
  return `Due in ${Math.max(1, minutes)}m`;
};

/** True when every one of the viewer's matchups that week was voided. */
export const viewerSkippedWeek = (
  matchups: readonly {
    sideA: { players: { userId: string }[] };
    sideB: { players: { userId: string }[] };
    status: string;
  }[],
  userId: string | null | undefined
) => {
  if (!userId) {
    return false;
  }
  const mine = matchups.filter((matchup) =>
    [...matchup.sideA.players, ...matchup.sideB.players].some(
      (player) => player.userId === userId
    )
  );
  return mine.length > 0 && mine.every((matchup) => matchup.status === "void");
};

/** Google Maps search link for a park or venue label. */
export const parkMapUrl = (label: string) =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(label)}`;

/** `<input type="datetime-local">` value → epoch ms, or null. */
export const browserTimeZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
};

export const isValidTimeZone = (value: string) => {
  if (!value.trim()) {
    return false;
  }
  try {
    const format = new Intl.DateTimeFormat("en-US", { timeZone: value.trim() });
    return format.resolvedOptions().timeZone.length > 0;
  } catch {
    return false;
  }
};

export const MATCH_WINDOW_MIN = 3;
export const MATCH_WINDOW_MAX = 14;
export const MATCH_WINDOW_DEFAULT = 7;

export const parseMatchWindow = (value: string) => {
  if (!/^\d+$/u.test(value.trim())) {
    return null;
  }
  const parsed = Number(value);
  return parsed >= MATCH_WINDOW_MIN && parsed <= MATCH_WINDOW_MAX
    ? parsed
    : null;
};

/** Current page without the `?checkout=` flag, so Stripe returns here. */
export const checkoutReturnUrl = (href: string) => {
  const url = new URL(href);
  url.searchParams.delete("checkout");
  url.hash = "";
  return url.toString();
};
