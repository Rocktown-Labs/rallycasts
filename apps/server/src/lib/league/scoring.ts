import { fail, ok } from "./types";
import type { DomainResult } from "./types";

export interface GameScore {
  a: number;
  b: number;
}

/** Parses a stored `games_json` column, dropping malformed entries. */
export const parseGamesJson = (raw: string | null): GameScore[] => {
  if (!raw) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter(
      (game): game is GameScore =>
        typeof game === "object" &&
        game !== null &&
        typeof (game as GameScore).a === "number" &&
        typeof (game as GameScore).b === "number"
    );
  } catch {
    return [];
  }
};

export interface ScoreInput {
  games?: GameScore[];
  forfeitWinner?: "a" | "b";
}

export interface ScoreRules {
  pointTarget: number;
  winBy: number;
  bestOf: 1 | 3 | 5;
}

export interface ScoredMatchup {
  games: GameScore[];
  gamesWonA: number;
  gamesWonB: number;
  pointsA: number;
  pointsB: number;
  winnerSide: "a" | "b";
  status: "completed" | "forfeit";
  complete: true;
}

export type GameScoreProblem =
  | "OUT_OF_RANGE"
  | "TIE"
  | "GAME_NOT_FINISHED"
  | "IMPOSSIBLE_SCORE";

/** Highest score accepted for one game. Deuce has no cap below this. */
export const MAX_GAME_POINTS = 99;

const BEST_OF_VALUES = new Set([1, 3, 5]);

const inRange = (value: number) =>
  Number.isInteger(value) && value >= 0 && value <= MAX_GAME_POINTS;

export const winsNeeded = (bestOf: ScoreRules["bestOf"]) => (bestOf + 1) / 2;

/**
 * A finished game: the winner reached the target with a `winBy` lead, and
 * the game stopped there. Past the target (deuce), the winner leads by
 * exactly `winBy`, so 13-11 is valid to 11 but 15-3 is not.
 */
export const isValidGameScore = (
  game: GameScore,
  rules: Pick<ScoreRules, "pointTarget" | "winBy">
): { valid: boolean; winner?: "a" | "b"; reason?: GameScoreProblem } => {
  if (!(inRange(game.a) && inRange(game.b))) {
    return { reason: "OUT_OF_RANGE", valid: false };
  }
  if (game.a === game.b) {
    return { reason: "TIE", valid: false };
  }
  const winner = game.a > game.b ? "a" : "b";
  const high = Math.max(game.a, game.b);
  const low = Math.min(game.a, game.b);
  if (high < rules.pointTarget || high - low < rules.winBy) {
    return { reason: "GAME_NOT_FINISHED", valid: false };
  }
  if (
    high > rules.pointTarget &&
    (rules.winBy < 2 || high - low !== rules.winBy)
  ) {
    return { reason: "IMPOSSIBLE_SCORE", valid: false };
  }
  return { valid: true, winner };
};

const invalid = (
  message: string,
  details: Record<string, unknown>
): DomainResult<ScoredMatchup> => fail("INVALID_SCORE", message, details);

/**
 * Validates and totals a matchup. Every game must be finished, play stops
 * when a side clinches, and a forfeit gives the winner `pointTarget`-0 for
 * each game needed to win.
 */
export const scoreMatchup = (
  input: ScoreInput,
  rules: ScoreRules
): DomainResult<ScoredMatchup> => {
  if (!BEST_OF_VALUES.has(rules.bestOf)) {
    return fail("VALIDATION_ERROR", "Best of must be 1, 3, or 5.", {
      bestOf: rules.bestOf,
    });
  }
  const needed = winsNeeded(rules.bestOf);
  const games = input.games ?? [];

  if (input.forfeitWinner) {
    if (games.length > 0) {
      return invalid("A forfeit can't include game scores.", {
        reason: "FORFEIT_WITH_GAMES",
      });
    }
    const forfeitPoints = rules.pointTarget * needed;
    const winnerIsA = input.forfeitWinner === "a";
    return ok({
      complete: true,
      games: [],
      gamesWonA: winnerIsA ? needed : 0,
      gamesWonB: winnerIsA ? 0 : needed,
      pointsA: winnerIsA ? forfeitPoints : 0,
      pointsB: winnerIsA ? 0 : forfeitPoints,
      status: "forfeit",
      winnerSide: input.forfeitWinner,
    });
  }

  if (games.length > rules.bestOf) {
    return invalid(`This match is best of ${rules.bestOf}.`, {
      bestOf: rules.bestOf,
      reason: "TOO_MANY_GAMES",
    });
  }

  let gamesWonA = 0;
  let gamesWonB = 0;
  let pointsA = 0;
  let pointsB = 0;
  const normalized: GameScore[] = [];

  for (const [index, game] of games.entries()) {
    if (gamesWonA >= needed || gamesWonB >= needed) {
      return invalid("The match was already won before this game.", {
        index,
        reason: "GAMES_AFTER_CLINCH",
      });
    }
    const check = isValidGameScore(game, rules);
    if (!(check.valid && check.winner)) {
      return invalid(`Game ${index + 1} isn't a finished game score.`, {
        index,
        reason: check.reason,
      });
    }
    if (check.winner === "a") {
      gamesWonA += 1;
    } else {
      gamesWonB += 1;
    }
    pointsA += game.a;
    pointsB += game.b;
    normalized.push({ a: game.a, b: game.b });
  }

  if (gamesWonA < needed && gamesWonB < needed) {
    return invalid(`A side needs ${needed} game wins to finish the match.`, {
      gamesWonA,
      gamesWonB,
      reason: "MATCH_NOT_COMPLETE",
      winsNeeded: needed,
    });
  }

  return ok({
    complete: true,
    games: normalized,
    gamesWonA,
    gamesWonB,
    pointsA,
    pointsB,
    status: "completed",
    winnerSide: gamesWonA > gamesWonB ? "a" : "b",
  });
};

/** Games won by each side, for rows that stored `games_json`. */
export const countGames = (
  games: GameScore[]
): { gamesWonA: number; gamesWonB: number } => {
  let gamesWonA = 0;
  let gamesWonB = 0;
  for (const game of games) {
    if (game.a > game.b) {
      gamesWonA += 1;
    } else if (game.b > game.a) {
      gamesWonB += 1;
    }
  }
  return { gamesWonA, gamesWonB };
};
