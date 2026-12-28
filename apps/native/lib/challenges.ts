/**
 * Challenges on the phone, matching the web page at /u/challenges. A
 * result is stored from the challenger's side, so when the viewer is the
 * player who was challenged, "I won" is saved as "lost".
 */

export type ChallengeStatus =
  | "accepted"
  | "cancelled"
  | "completed"
  | "declined"
  | "expired"
  | "issued";

export type ChallengeResult = "draw" | "lost" | "won";

export interface Challenge {
  casterTipCents?: number | null;
  castingSplitMode?: string | null;
  challengedUserId?: string | null;
  challengerUserId?: string | null;
  courtLabel?: string | null;
  id: string;
  isCasted?: boolean | null;
  matchMode?: string | null;
  message?: string | null;
  result?: ChallengeResult | null;
  scheduledAt?: string | null;
  status: ChallengeStatus | string;
  venueLabel?: string | null;
}

export interface ChallengeRow {
  challenge: Challenge;
  venue?: { id: string; name: string } | null;
}

export const isIncomingChallenge = (
  challenge: Challenge,
  userId?: string | null
) => Boolean(userId) && challenge.challengedUserId === userId;

export interface ChallengeActions {
  canAccept: boolean;
  canCancel: boolean;
  canDecline: boolean;
  canReport: boolean;
}

export const challengeActions = (
  challenge: Challenge,
  userId?: string | null
): ChallengeActions => {
  const incoming = isIncomingChallenge(challenge, userId);
  const open = challenge.status === "issued";
  return {
    canAccept: incoming && open,
    canCancel: !incoming && open,
    canDecline: incoming && open,
    canReport: challenge.status === "accepted" && !challenge.result,
  };
};

/** Turn the viewer's own outcome into the challenger-side value the API stores. */
export const storedResult = (
  mine: ChallengeResult,
  incoming: boolean
): ChallengeResult => {
  if (mine === "draw" || !incoming) {
    return mine;
  }
  return mine === "won" ? "lost" : "won";
};

/** The stored result read back from the viewer's side. */
export const myResult = (
  stored: ChallengeResult,
  incoming: boolean
): ChallengeResult => storedResult(stored, incoming);

const capitalize = (value: string) =>
  value.charAt(0).toUpperCase() + value.slice(1);

export const challengeStatusLabel = (
  challenge: Challenge,
  userId?: string | null
) => {
  if (challenge.result) {
    const mine = myResult(
      challenge.result,
      isIncomingChallenge(challenge, userId)
    );
    return mine === "draw" ? "Draw" : mine === "won" ? "You won" : "You lost";
  }
  if (challenge.status === "issued") {
    return isIncomingChallenge(challenge, userId) ? "Your move" : "Waiting";
  }
  return capitalize(challenge.status);
};

export const challengeTitle = (challenge: Challenge) =>
  `${capitalize(challenge.matchMode ?? "singles")} challenge`;

export const challengeWhen = (challenge: Challenge) =>
  challenge.scheduledAt
    ? new Date(challenge.scheduledAt).toLocaleString(undefined, {
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
        month: "short",
        weekday: "short",
      })
    : "Time TBD";

export const challengePlace = (row: ChallengeRow) =>
  `${row.challenge.venueLabel ?? row.venue?.name ?? "Park TBD"} · ${row.challenge.courtLabel ?? "Court TBD"}`;
