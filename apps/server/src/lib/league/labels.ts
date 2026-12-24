import type { MatchupType, SideSlot } from "./types";

/**
 * Display label for one side of a generated matchup: the team name for team
 * sides, "Alex / Sam" for doubles, "Alex" for singles.
 */
export const sideLabel = (
  slots: SideSlot[],
  matchupType: MatchupType,
  teamName?: string | null
): string => {
  const name = teamName ?? slots.find((slot) => slot.teamName)?.teamName;
  if (name) {
    return name;
  }
  if (matchupType === "singles") {
    return slots[0]?.displayName ?? "";
  }
  return slots.map((slot) => slot.displayName).join(" / ");
};

export interface SideUserSummary {
  displayName?: string | null;
  name?: string | null;
  username?: string | null;
}

/**
 * Resolves the label shown for a bracket side (playoff handoff, Match Desk,
 * bracket GET). Order: the label stored at seed time, then the team by id,
 * then the team the user plays for, then the user's own name. Returns null
 * when the slot is still waiting on an earlier result.
 */
export const resolveSideLabel = (args: {
  explicitLabel?: string | null;
  teamId?: string | null;
  userId?: string | null;
  teamNameById?: Map<string, string>;
  teamNameByUser?: Map<string, string>;
  userSummary?: SideUserSummary | null;
}): string | null => {
  if (args.explicitLabel) {
    return args.explicitLabel;
  }
  const byTeam = args.teamId ? args.teamNameById?.get(args.teamId) : undefined;
  if (byTeam) {
    return byTeam;
  }
  if (!args.userId) {
    return null;
  }
  const byUser = args.teamNameByUser?.get(args.userId);
  if (byUser) {
    return byUser;
  }
  const summary = args.userSummary;
  return summary?.displayName || summary?.name || summary?.username || null;
};
