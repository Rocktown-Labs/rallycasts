export interface GroupableLeague {
  containerType: string;
  status: string;
}

export type OrganizerLeagueGroupId =
  | "active"
  | "closed"
  | "ladders"
  | "recruiting";

export const ORGANIZER_LEAGUE_GROUPS: {
  empty: string;
  id: OrganizerLeagueGroupId;
  title: string;
}[] = [
  { empty: "No leagues in season right now.", id: "active", title: "Active" },
  { empty: "No ladders running.", id: "ladders", title: "Ladders" },
  {
    empty: "Nothing recruiting or in draft.",
    id: "recruiting",
    title: "Recruiting & Draft",
  },
  {
    empty: "No finished seasons yet.",
    id: "closed",
    title: "Completed & Cancelled",
  },
];

export const organizerLeagueGroup = (
  league: GroupableLeague
): OrganizerLeagueGroupId => {
  if (league.status === "completed" || league.status === "cancelled") {
    return "closed";
  }
  if (league.containerType === "ladder") {
    return "ladders";
  }
  if (league.status === "active" || league.status === "playoffs") {
    return "active";
  }
  return "recruiting";
};

export const groupOrganizerLeagues = <T extends GroupableLeague>(
  leagues: T[]
): Record<OrganizerLeagueGroupId, T[]> => {
  const groups: Record<OrganizerLeagueGroupId, T[]> = {
    active: [],
    closed: [],
    ladders: [],
    recruiting: [],
  };
  for (const league of leagues) {
    groups[organizerLeagueGroup(league)].push(league);
  }
  return groups;
};
