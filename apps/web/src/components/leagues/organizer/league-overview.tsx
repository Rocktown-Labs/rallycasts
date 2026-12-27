import { buttonVariants } from "@rallycaststv/ui/components/button";
import { Link } from "@tanstack/react-router";

import { useStandings } from "@/lib/hooks/use-game-day";
import { useLeague } from "@/lib/hooks/use-leagues";
import { useSiteOrigin } from "@/lib/hooks/use-site-origin";
import {
  findLeaguePreset,
  formatEntryFee,
  formatLeagueCapacity,
  formatLeagueRhythm,
  leagueJoinUrl,
} from "@/lib/league-labels";
import { formatSessionWhen } from "@/lib/league-ops";

import { ManageLeagueAnnouncements } from "../announcements/league-announcements";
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

const ctaClass = "text-primary text-sm font-semibold";

/** Top of the table plus a link to the full standings tab. */
const StandingsPreviewCard = ({
  id,
  isLadder,
}: {
  id: string;
  isLadder: boolean;
}) => {
  const standings = useStandings(id, { includeIneligible: true });
  const rows = (standings.data?.standings ?? []).slice(0, 5);
  let emptyText = "Standings fill in after the first night of play.";
  if (standings.isPending) {
    emptyText = "Loading standings…";
  } else if (standings.isError) {
    emptyText = "We couldn't load standings right now.";
  }
  return (
    <section className="border-border bg-card rounded-lg border p-5">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-base font-bold">
          {isLadder ? "Ladder" : "Standings"}
        </h2>
        <Link
          className={ctaClass}
          params={{ id }}
          to="/u/organizer/leagues/$id/standings"
        >
          Full {isLadder ? "ladder" : "standings"}
        </Link>
      </div>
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

const GameDayCard = ({
  handsOff,
  id,
  nextSessionId,
  playoffEventId,
}: {
  handsOff: boolean;
  id: string;
  nextSessionId: string | null;
  playoffEventId: string | null;
}) => (
  <section className="border-border bg-card space-y-3 rounded-lg border p-5">
    <h2 className="text-base font-bold">
      {handsOff ? "Weekly matches" : "Game Day"}
    </h2>
    <p className="text-muted-foreground text-sm">
      {handsOff
        ? "Players set their own times and send scores. Step in on disputes or fix a score."
        : "Check players in, pair rounds, enter scores and wrap up the night."}
    </p>
    <div className="flex flex-wrap gap-2">
      <Link
        className={buttonVariants({ size: "sm" })}
        params={{ id }}
        search={nextSessionId ? { sessionId: nextSessionId } : {}}
        to="/u/organizer/leagues/$id/matchups"
      >
        Open matchups
      </Link>
      {handsOff ? null : (
        <Link
          className={buttonVariants({ size: "sm", variant: "outline" })}
          params={{ id }}
          search={nextSessionId ? { sessionId: nextSessionId } : {}}
          to="/u/organizer/leagues/$id/check-in"
        >
          Check-in desk
        </Link>
      )}
      <Link
        className={buttonVariants({ size: "sm", variant: "outline" })}
        params={{ id }}
        to="/u/organizer/leagues/$id/playoffs"
      >
        {playoffEventId ? "Playoff bracket" : "Seed playoffs"}
      </Link>
    </div>
  </section>
);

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
              ? formatSessionWhen(next.scheduledAt, league.timeZone)
              : "Not scheduled"
          }
        />
        <Stat label="Entry" value={formatEntryFee(league.entryFeeCents)} />
      </div>

      <GameDayCard
        handsOff={league.operationMode === "autonomous"}
        id={league.id}
        nextSessionId={next?.id ?? null}
        playoffEventId={league.playoffEventId}
      />

      <ManageLeagueAnnouncements leagueId={league.id} />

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
        <StandingsPreviewCard id={league.id} isLadder={isLadder} />
      </div>
    </div>
  );
};
