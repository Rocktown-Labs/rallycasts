import { fail, ok } from "./types";
import type { DomainResult, SideSlot } from "./types";

/** Order-independent key for a pair of ids ("a|b"). */
export const pairKey = (a: string, b: string): string =>
  a < b ? `${a}|${b}` : `${b}|${a}`;

/**
 * A_TEAM and B_TEAM count as starters. Team presets use one starter line, so
 * the A/B split is only a label for organizers.
 */
export type SquadLine = "STARTER" | "SUB" | "A_TEAM" | "B_TEAM";

export interface TeamRosterMember {
  userId: string;
  displayName: string;
  rating?: number | null;
  squadLine: SquadLine;
  teamId: string | null;
  subForUserId?: string | null;
  active: boolean;
}

export interface TeamGroup {
  starters: TeamRosterMember[];
  subs: TeamRosterMember[];
}

/** A doubles team has at most two starters. */
export const MAX_DOUBLES_STARTERS = 2;

/**
 * Groups active roster members by team, keeping roster order. Members with
 * no team are skipped. Squad lines other than SUB count as starters.
 */
export const groupRosterByTeam = (
  members: TeamRosterMember[]
): Map<string, TeamGroup> => {
  const groups = new Map<string, TeamGroup>();
  for (const member of members) {
    if (!(member.active && member.teamId)) {
      continue;
    }
    const group = groups.get(member.teamId) ?? { starters: [], subs: [] };
    if (member.squadLine === "SUB") {
      group.subs.push(member);
    } else {
      group.starters.push(member);
    }
    groups.set(member.teamId, group);
  }
  return groups;
};

/**
 * Picks the sub to cover a missing starter: an available sub assigned to
 * that starter first, then any available unassigned-or-other sub in roster
 * order. Returns null when no sub is available.
 */
export const chooseSubForStarter = (args: {
  missingStarterId: string | null;
  subs: TeamRosterMember[];
  available: (userId: string) => boolean;
  exclude?: Set<string>;
}): TeamRosterMember | null => {
  const candidates = args.subs.filter(
    (sub) =>
      sub.active && args.available(sub.userId) && !args.exclude?.has(sub.userId)
  );
  if (args.missingStarterId) {
    const matching = candidates.find(
      (sub) => sub.subForUserId === args.missingStarterId
    );
    if (matching) {
      return matching;
    }
  }
  return candidates[0] ?? null;
};

/**
 * Builds a fixed team's side for one round: available starters in roster
 * order, then subs for missing starters (preferring a sub assigned to that
 * starter). Fails with NOT_ENOUGH_PLAYERS when the team can't field
 * `requiredPlayers`, so the generator can record a bye. Never mutates input.
 */
export const resolveTeamSide = (args: {
  teamId: string;
  teamName: string;
  starters: TeamRosterMember[];
  subs: TeamRosterMember[];
  available: (userId: string) => boolean;
  requiredPlayers: number;
}): DomainResult<SideSlot[]> => {
  const toSlot = (member: TeamRosterMember): SideSlot => ({
    displayName: member.displayName,
    teamId: args.teamId,
    teamName: args.teamName,
    userId: member.userId,
  });
  const activeStarters = args.starters.filter((starter) => starter.active);
  const present = activeStarters.filter((starter) =>
    args.available(starter.userId)
  );
  const slots = present.slice(0, args.requiredPlayers).map(toSlot);
  const missing = activeStarters.filter(
    (starter) => !args.available(starter.userId)
  );
  const used = new Set(slots.map((slot) => slot.userId));

  while (slots.length < args.requiredPlayers) {
    const missingStarter = missing.shift() ?? null;
    const sub = chooseSubForStarter({
      available: args.available,
      exclude: used,
      missingStarterId: missingStarter?.userId ?? null,
      subs: args.subs,
    });
    if (!sub) {
      return fail(
        "NOT_ENOUGH_PLAYERS",
        `${args.teamName} doesn't have enough players available.`,
        {
          available: slots.length,
          required: args.requiredPlayers,
          teamId: args.teamId,
        }
      );
    }
    used.add(sub.userId);
    slots.push({
      ...toSlot(sub),
      isSub: true,
      subForUserId: missingStarter?.userId ?? null,
    });
  }
  return ok(slots);
};

/**
 * Validates one doubles team: at most two starters and nobody listed twice.
 */
export const validateDoublesTeam = (args: {
  starters: TeamRosterMember[];
  subs: TeamRosterMember[];
  maxStarters?: number;
}): DomainResult<true> => {
  const maxStarters = args.maxStarters ?? MAX_DOUBLES_STARTERS;
  const activeStarters = args.starters.filter((member) => member.active);
  if (activeStarters.length > maxStarters) {
    return fail(
      "TEAM_FULL",
      `A team can have at most ${maxStarters} starters.`,
      {
        maxStarters,
        starters: activeStarters.length,
      }
    );
  }
  const seen = new Set<string>();
  for (const member of [...args.starters, ...args.subs]) {
    if (!member.active) {
      continue;
    }
    if (seen.has(member.userId)) {
      return fail(
        "VALIDATION_ERROR",
        "A player is listed twice on this team.",
        {
          userId: member.userId,
        }
      );
    }
    seen.add(member.userId);
  }
  return ok(true);
};

/**
 * Finds players assigned to more than one active team. A player can only
 * play for one team in a league.
 */
export const findMultiTeamPlayers = (
  members: TeamRosterMember[]
): DomainResult<true> => {
  const teamByUser = new Map<string, string>();
  for (const member of members) {
    if (!(member.active && member.teamId)) {
      continue;
    }
    const existing = teamByUser.get(member.userId);
    if (existing && existing !== member.teamId) {
      return fail(
        "VALIDATION_ERROR",
        "A player can only be on one team in a league.",
        { teamIds: [existing, member.teamId], userId: member.userId }
      );
    }
    teamByUser.set(member.userId, member.teamId);
  }
  return ok(true);
};
