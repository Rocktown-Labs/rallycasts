import { Trophy } from "lucide-react";

import { usePublicLeagues } from "@/lib/hooks/use-leagues";

import { PublicLeagueCard } from "./public-league-card";

/**
 * "Leagues & Ladders" on /events. Shows three skeletons while loading and
 * disappears entirely when there is nothing public to join (or the list
 * fails), so the events page never shows an empty league block.
 */
export const LeaguesDiscoverySection = () => {
  const { data, isError, isPending } = usePublicLeagues();
  const leagues = data?.leagues ?? [];

  if (leagues.length === 0 && (isError || !isPending)) {
    return null;
  }

  return (
    <section aria-labelledby="leagues-ladders-heading" className="space-y-4">
      <div>
        <h2
          className="text-foreground flex items-center gap-2 text-xl font-bold tracking-tight"
          id="leagues-ladders-heading"
        >
          <Trophy aria-hidden className="text-primary size-5" /> Leagues &amp;
          Ladders
        </h2>
        <p className="text-muted-foreground mt-1 text-xs">
          Weekly play you can join today. Pick one and you are on the roster.
        </p>
      </div>
      {isPending ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 3 }, (_, index) => (
            <div
              className="border-border bg-muted h-48 animate-pulse rounded-lg border"
              data-testid="league-card-skeleton"
              key={index}
            />
          ))}
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {leagues.slice(0, 6).map((league) => (
            <PublicLeagueCard key={league.id} league={league} />
          ))}
        </div>
      )}
    </section>
  );
};
