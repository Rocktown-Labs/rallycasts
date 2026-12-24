import type { LeagueSessionFormat } from "@/lib/hooks/use-leagues";

export const leagueFormatLabels: Record<LeagueSessionFormat, string> = {
  fixed_shuffle: "Fixed teams shuffle",
  pool_play: "Pool play",
  social_rotate: "Social rotate",
  up_down_ladder: "Up & down ladder",
};
