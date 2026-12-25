import { Link } from "@tanstack/react-router";

import { useLeague, useLeagueStandings } from "@/lib/hooks/use-leagues";
import { useSiteOrigin } from "@/lib/hooks/use-site-origin";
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

const inviteCopy = (visibility: string) => {
  if (visibility === "public") {
    return "Anyone can find this league on Events and your club page. Share the link to fill it faster.";
  }
  if (visibility === "hidden") {
    return "This league is hidden, so players can't open or join it yet. Switch it to Public or Invite only in Settings to share a link.";
  }
  return "This league isn't listed. Players can only join with this invite link.";
};

/** The public standings route 404s for hidden leagues, so skip it there. */
const StandingsPanel = ({
  id,
  isLadder,
}: {
  id: string;
  isLadder: boolean;
}) => {
  const standings = useLeagueStandings(id);
  const rows = (standings.data?.standings ?? []).slice(0, 10);
  let emptyText = "Standings fill in after the first night of play.";
  if (standings.isPending) {
    emptyText = "Loading standings…";
  } else if (standings.isError) {
    emptyText = "We couldn't load standings right now.";
  }
  return (
    <section className="border-border bg-card rounded-lg border p-5">
      <h2 className="text-base font-bold">
        {isLadder ? "Ladder" : "Standings"}
      </h2>
      {rows.length === 0 ? (
        <p className="text-muted-foreground mt-2 text-sm">{emptyText}</p>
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
  );
};

export const OrganizerLeagueOverview = ({ id }: { id: string }) => {
  const { data } = useLeague(id);
  const origin = useSiteOrigin();
  if (!data) {
    return null;
  }
  const { counts, league } = data;
  const preset = findLeaguePreset(league.sessionFormat);
  const joinUrl = leagueJoinUrl(origin, league);
  const next = counts.nextSession;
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
          {inviteCopy(league.visibility)}
        </p>
        {joinUrl ? (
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
        ) : null}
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
        {league.visibility === "hidden" ? (
          <section className="border-border bg-card rounded-lg border p-5">
            <h2 className="text-base font-bold">
              {isLadder ? "Ladder" : "Standings"}
            </h2>
            <p className="text-muted-foreground mt-2 text-sm">
              Standings show here once the league is Public or Invite only.
            </p>
          </section>
        ) : (
          <StandingsPanel id={league.id} isLadder={isLadder} />
        )}
      </div>
    </div>
  );
};
