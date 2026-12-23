export interface GameScore {
  one: string;
  two: string;
}

const GAME_SCORE_PATTERN = /^\d{1,3}$/u;

/** A score is a whole, non-negative number of points; anything else is null. */
export const parseGameScore = (value: string): number | null => {
  const trimmed = value.trim();
  return GAME_SCORE_PATTERN.test(trimmed) ? Number(trimmed) : null;
};

/**
 * Best-of-3 entry: game scores per game; the match score stored is games won
 * (e.g. 2–1) and the game-by-game line travels as the submission note.
 */
export const summarizeBestOfThree = (games: GameScore[]) => {
  let oneWins = 0;
  let twoWins = 0;
  const played: string[] = [];
  for (const game of games) {
    if (game.one.trim() === "" && game.two.trim() === "") {
      continue;
    }
    const one = parseGameScore(game.one);
    const two = parseGameScore(game.two);
    if (one === null || two === null || one === two) {
      return null;
    }
    if (one > two) {
      oneWins += 1;
    } else {
      twoWins += 1;
    }
    played.push(`${one}-${two}`);
  }
  if (Math.max(oneWins, twoWins) !== 2) {
    return null;
  }
  return {
    note: `Best of 3: ${played.join(", ")}`,
    oneWins,
    twoWins,
    winner: oneWins > twoWins ? ("one" as const) : ("two" as const),
  };
};
