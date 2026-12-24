import type { LeagueSessionFormat } from "@/lib/hooks/use-leagues";

export const leagueFormatLabels: Record<LeagueSessionFormat, string> = {
  fixed_shuffle: "Fixed teams shuffle",
  pool_play: "Pool play",
  social_rotate: "Social rotate",
  up_down_ladder: "Up & down ladder",
};

export const LEAGUE_CAPACITY_MIN = 4;
export const LEAGUE_CAPACITY_MAX = 512;

export interface LeagueCapacityCopy {
  label: string;
  plural: string;
  singular: string;
}

const capacityLabel = (unit: "players" | "teams") =>
  `Max ${unit} (${LEAGUE_CAPACITY_MIN}–${LEAGUE_CAPACITY_MAX})`;

export const leagueCapacityCopy = ({
  matchupType,
  sessionFormat,
}: {
  matchupType?: string | null;
  sessionFormat?: string | null;
}): LeagueCapacityCopy => {
  const isTeamFormat =
    matchupType === "team" ||
    sessionFormat === "fixed_shuffle" ||
    sessionFormat === "pool_play";
  if (isTeamFormat) {
    return {
      label: capacityLabel("teams"),
      plural: "teams",
      singular: "team",
    };
  }
  return {
    label: capacityLabel("players"),
    plural: "players",
    singular: "player",
  };
};
