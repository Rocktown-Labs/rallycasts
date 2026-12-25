import { Link } from "@tanstack/react-router";

import { useLeague, useLeagueStandings } from "@/lib/hooks/use-leagues";
import {
  findLeaguePreset,
  formatEntryFee,
  formatLeagueCapacity,
  formatLeagueRhythm,
  leagueJoinUrl,
} from "@/lib/league-labels";

import { ShareLeagueButton } from "../share-league-button";

const Stat = ({ label, value }: { label: string; value: string }) => (
  <div className="border-border bg-card rounded-lg border p-4">
    <p className="text-muted-foreground text-xs font-semibold">{label}</p>
    <p className="mt-1 text-lg font-bold tabular-nums">{value}</p>
  </div>
);

export const OrganizerLeagueOverview = ({ id }: { id: string }) => {
  const { data } = useLeague(id);
  const standings = useLeagueStandings(id);
  if (!data) {
    return null;
  }
  const { counts, league } = data;
  const preset = findLeaguePreset(league.sessionFormat);
  const origin =
    typeof window === "undefined"
      ? "https://rallycasts.com"
      : window.location.origin;
  const joinUrl = leagueJoinUrl(origin, league);
  const next = counts.nextSession;
  const rows = (standings.data?.standings ?? []).slice(0, 10);
  const isLadder = league.containerType === "ladder";

  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Roster" value={formatLeagueCapacity(league)} />
        <Stat
          label="Nights played"
          value={`${counts.sessionsCompleted} of ${
            counts.sessionsScheduled + counts.sessionsCompleted
          }`}
        />
        <Stat
          label="Next night"
          value={
            next
              ? new Date(next.scheduledAt).toLocaleDateString([], {
                  day: "numeric",
                  month: "short",
                  weekday: "short",
                })
              : "Not scheduled"
          }
        />
        <Stat label="Entry" value={formatEntryFee(league.entryFeeCents)} />
      </div>

      <section className="border-border bg-card space-y-3 rounded-lg border p-5">
        <h2 className="text-base font-bold">Invite players</h2>
        <p className="text-muted-foreground text-sm">
          {league.visibility === "public"
            ? "Anyone can find this league on Events and your club page. Share the link to fill it faster."
            : "This league isn't listed. Players can only join with this invite link."}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <code className="border-border bg-muted rounded-md border px-2 py-1 text-xs break-all">
            {joinUrl}
          </code>
          <ShareLeagueButton
            label="Copy link"
            title={league.name}
            url={joinUrl}
          />
          <Link
            className="text-primary text-sm font-semibold"
            params={{ id: league.id }}
            search={
              league.visibility !== "public" && league.joinCode
                ? { code: league.joinCode }
                : {}
            }
            to="/leagues/$id"
          >
            View public page
          </Link>
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="border-border bg-card rounded-lg border p-5">
          <h2 className="text-base font-bold">Setup</h2>
          <dl className="mt-3 space-y-2 text-sm">
            {(
              [
                ["Format", preset?.name ?? "Custom"],
                ["When", formatLeagueRhythm(league)],
                ["Where", league.locationLabel],
                ["Season", `${league.seasonWeeks} weeks`],
                ["Courts", String(league.courtLabels.length)],
              ] as const
            ).map(([label, value]) => (
              <div className="flex justify-between gap-3" key={label}>
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="text-right font-medium">{value}</dd>
              </div>
            ))}
          </dl>
          {preset ? (
            <p className="text-muted-foreground mt-3 text-xs">
              {preset.summary}
            </p>
          ) : null}
        </section>
        <section className="border-border bg-card rounded-lg border p-5">
          <h2 className="text-base font-bold">
            {isLadder ? "Ladder" : "Standings"}
          </h2>
          {rows.length === 0 ? (
            <p className="text-muted-foreground mt-2 text-sm">
              Standings fill in after the first night of play.
            </p>
          ) : (
            <ol className="mt-3 space-y-1.5 text-sm">
              {rows.map((row) => (
                <li className="flex justify-between gap-3" key={row.id}>
                  <span>
                    <span className="text-muted-foreground mr-2 tabular-nums">
                      {isLadder ? `Step ${row.ladderStep ?? "–"}` : row.rank}
                    </span>
                    {row.displayName}
                  </span>
                  <span className="tabular-nums">
                    {row.matchesWon}–{row.matchesLost}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
    </div>
  );
};
