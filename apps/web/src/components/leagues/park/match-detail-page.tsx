import { Button } from "@rallycaststv/ui/components/button";
import { Input } from "@rallycaststv/ui/components/input";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, Video } from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";
import { toast } from "sonner";

import { authClient } from "@/lib/auth-client";
import { formatDueCountdown, formatGames, isFinalStatus } from "@/lib/game-day";
import type { ParkBoardWeek } from "@/lib/hooks/use-game-day";
import {
  boardWeeks,
  useAttachMatchupVideo,
  useDisputeMatchup,
  useLeagueBoard,
  useRemoveMatchupVideo,
  useScheduleMatchup,
  useScoreMatchup,
} from "@/lib/hooks/use-game-day";
import type { PublicLeagueDetail } from "@/lib/hooks/use-leagues";
import { usePublicLeague } from "@/lib/hooks/use-leagues";
import { useMyVideos } from "@/lib/hooks/use-videos";
import {
  formatSessionWhen,
  leagueOpsErrorMessage,
  zonedInputToEpoch,
} from "@/lib/league-ops";

import { MatchupStatusPill, sideLabel } from "../game-day/matchup-card";
import { ScoreEntryForm } from "../game-day/score-entry-form";
import {
  OpsCard,
  OpsEmpty,
  OpsError,
  OpsLoading,
  PlayerAvatar,
  toastOpsError,
} from "../ops-ui";

type BoardWeek = ParkBoardWeek;
type BoardMatchup = BoardWeek["matchups"][number];

export const findBoardMatchup = (
  weeks: readonly BoardWeek[],
  matchupId: string
) => {
  for (const week of weeks) {
    const matchup = week.matchups.find((row) => row.id === matchupId);
    if (matchup) {
      return { matchup, week };
    }
  }
  return null;
};

const SideCard = ({
  label,
  side,
  viewer,
}: {
  label: string;
  side: BoardMatchup["sideA"];
  viewer: boolean;
}) => (
  <div
    className={`space-y-2 rounded-lg border p-3 ${viewer ? "border-primary" : "border-border"}`}
  >
    <p className="text-muted-foreground text-xs font-semibold">
      {viewer ? "You" : label}
    </p>
    <ul className="space-y-1.5">
      {side.players.map((player) => (
        <li className="flex items-center gap-2 text-sm" key={player.userId}>
          <PlayerAvatar image={player.image} name={player.displayName} />
          <span className="font-semibold">{player.displayName}</span>
          {player.username ? (
            <span className="text-muted-foreground text-xs">
              @{player.username}
            </span>
          ) : null}
        </li>
      ))}
    </ul>
  </div>
);

const ScheduleCard = ({
  leagueId,
  matchup,
  timeZone,
}: {
  leagueId: string;
  matchup: BoardMatchup;
  timeZone: string | null;
}) => {
  const schedule = useScheduleMatchup(leagueId);
  const [value, setValue] = useState("");
  const proposed = zonedInputToEpoch(value, timeZone);
  const propose = (scheduledFor: number | null) =>
    schedule.mutate(
      { matchupId: matchup.id, scheduledFor },
      {
        onError: toastOpsError,
        onSuccess: () => {
          setValue("");
          toast.success(scheduledFor ? "Time sent" : "Time cleared");
        },
      }
    );
  return (
    <OpsCard
      description="Agree on a time with your opponent. Times are in the league's time zone."
      title="Match time"
    >
      <p className="text-sm">
        {matchup.scheduledFor
          ? formatSessionWhen(matchup.scheduledFor, timeZone)
          : "No time set yet."}
      </p>
      {matchup.canSchedule ? (
        <div className="flex flex-wrap items-end gap-2">
          <label
            className="space-y-1 text-xs font-semibold"
            htmlFor="match-time"
          >
            Propose a time
            <Input
              id="match-time"
              onChange={(event) => setValue(event.target.value)}
              type="datetime-local"
              value={value}
            />
          </label>
          <Button
            disabled={schedule.isPending || proposed === null}
            onClick={() => propose(proposed)}
            size="sm"
            type="button"
          >
            Send time
          </Button>
          {matchup.scheduledFor ? (
            <Button
              disabled={schedule.isPending}
              onClick={() => propose(null)}
              size="sm"
              type="button"
              variant="ghost"
            >
              Clear
            </Button>
          ) : null}
        </div>
      ) : null}
    </OpsCard>
  );
};

const VideoCard = ({
  leagueId,
  matchup,
}: {
  leagueId: string;
  matchup: BoardMatchup;
}) => {
  const videos = useMyVideos();
  const attach = useAttachMatchupVideo(leagueId);
  const remove = useRemoveMatchupVideo(leagueId);
  const [videoId, setVideoId] = useState("");
  const options = videos.data?.videos ?? [];

  if (matchup.video) {
    // The server lets only the uploader (or a manager) remove it.
    const { id: attachedId } = matchup.video;
    const ownsVideo = options.some((video) => video.id === attachedId);
    return (
      <OpsCard title="Match video">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Link
            className="text-primary inline-flex items-center gap-1.5 text-sm font-semibold"
            params={{ id: matchup.video.id }}
            to="/videos/$id"
          >
            <Video aria-hidden className="size-4" />
            Watch video
          </Link>
          {ownsVideo ? (
            <Button
              disabled={remove.isPending}
              onClick={() =>
                remove.mutate(matchup.id, {
                  onError: toastOpsError,
                  onSuccess: () => toast.success("Video removed"),
                })
              }
              size="sm"
              type="button"
              variant="ghost"
            >
              Remove
            </Button>
          ) : null}
        </div>
      </OpsCard>
    );
  }
  return (
    <OpsCard
      description="Pick one of your uploads to add it to this match."
      title="Match video"
    >
      {options.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          Upload a video first, then come back to add it.
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Your videos"
            className="border-input bg-background h-9 rounded-lg border px-3 text-sm"
            onChange={(event) => setVideoId(event.target.value)}
            value={videoId}
          >
            <option value="">Choose a video</option>
            {options.map((video) => (
              <option key={video.id} value={video.id}>
                {video.title || "Untitled video"}
              </option>
            ))}
          </select>
          <Button
            disabled={!videoId || attach.isPending}
            onClick={() =>
              attach.mutate(
                { matchupId: matchup.id, videoAssetId: videoId },
                {
                  onError: toastOpsError,
                  onSuccess: () => toast.success("Video added"),
                }
              )
            }
            size="sm"
            type="button"
          >
            Add video
          </Button>
        </div>
      )}
    </OpsCard>
  );
};

const DisputeCard = ({
  leagueId,
  matchup,
}: {
  leagueId: string;
  matchup: BoardMatchup;
}) => {
  const dispute = useDisputeMatchup(leagueId);
  const [reason, setReason] = useState("");
  return (
    <OpsCard
      description="Score looks wrong? Flag it for the organizer soon after it's sent, before the dispute window closes."
      title="Dispute the score"
    >
      <textarea
        aria-label="What's wrong with the score?"
        className="border-input bg-background min-h-20 w-full rounded-lg border px-3 py-2 text-sm"
        maxLength={500}
        onChange={(event) => setReason(event.target.value)}
        placeholder="We won game 2, 11-8."
        value={reason}
      />
      <Button
        disabled={!reason.trim() || dispute.isPending}
        onClick={() =>
          dispute.mutate(
            { matchupId: matchup.id, reason: reason.trim() },
            {
              onError: toastOpsError,
              onSuccess: () => toast.success("Dispute sent to the organizer"),
            }
          )
        }
        size="sm"
        type="button"
        variant="destructive"
      >
        Dispute score
      </Button>
    </OpsCard>
  );
};

const ResultLine = ({ matchup }: { matchup: BoardMatchup }) => {
  if (matchup.games.length > 0) {
    return (
      <p className="text-sm">
        <span className="font-semibold">Score:</span>{" "}
        <span className="tabular-nums">{formatGames(matchup.games)}</span>
      </p>
    );
  }
  if (isFinalStatus(matchup.status) && matchup.winnerSide) {
    const winner = matchup.winnerSide === "a" ? matchup.sideA : matchup.sideB;
    return (
      <p className="text-sm">
        <span className="font-semibold">Result:</span> {sideLabel(winner)} won
        by forfeit
      </p>
    );
  }
  return null;
};

const MatchDetail = ({
  code,
  detail,
  found,
  userId,
}: {
  code: string | undefined;
  detail: PublicLeagueDetail;
  found: { matchup: BoardMatchup; week: BoardWeek };
  userId: string | undefined;
}) => {
  const { league } = detail;
  const { matchup, week } = found;
  const score = useScoreMatchup(league.id);
  const inA = matchup.sideA.players.some((player) => player.userId === userId);
  const inB = matchup.sideB.players.some((player) => player.userId === userId);
  const isPlayer = inA || inB;
  const due = formatDueCountdown(matchup.dueAt);
  const { sessionId } = week;

  return (
    <div className="mx-auto max-w-3xl space-y-4 px-4 py-6">
      <Link
        className="text-muted-foreground hover:text-primary inline-flex items-center gap-1 text-sm font-medium"
        params={{ id: league.id }}
        search={code ? { code } : {}}
        to="/leagues/$id"
      >
        <ArrowLeft aria-hidden className="size-4" />
        {league.name}
      </Link>
      <header className="border-border bg-card space-y-3 rounded-lg border p-5">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-xl font-bold">Week {matchup.weekNumber} match</h1>
          <MatchupStatusPill status={matchup.status} />
        </div>
        {matchup.dueAt ? (
          <p className="text-muted-foreground text-sm">
            {due ? `${due} · ` : ""}Play by{" "}
            {formatSessionWhen(matchup.dueAt, league.timeZone)}
          </p>
        ) : null}
        <div className="grid gap-3 sm:grid-cols-2">
          <SideCard label="Side A" side={matchup.sideA} viewer={inA} />
          <SideCard label="Side B" side={matchup.sideB} viewer={inB} />
        </div>
        <ResultLine matchup={matchup} />
      </header>

      {isPlayer ? (
        <ScheduleCard
          leagueId={league.id}
          matchup={matchup}
          timeZone={league.timeZone}
        />
      ) : null}

      {matchup.canScore && sessionId ? (
        <OpsCard title="Send the score">
          <ScoreEntryForm
            initialGames={matchup.games}
            labelA={sideLabel(matchup.sideA)}
            labelB={sideLabel(matchup.sideB)}
            onSubmit={(games) =>
              score.mutate(
                {
                  matchupId: matchup.id,
                  score: { games },
                  sessionId,
                },
                {
                  onError: toastOpsError,
                  onSuccess: () => toast.success("Score sent"),
                }
              )
            }
            pending={score.isPending}
            rules={{
              bestOf: league.bestOf,
              pointTarget: league.pointTarget,
              winBy: league.winBy,
            }}
            serverError={
              score.error ? leagueOpsErrorMessage(score.error) : undefined
            }
            submitLabel="Send score"
          />
        </OpsCard>
      ) : null}

      {isPlayer ? <VideoCard leagueId={league.id} matchup={matchup} /> : null}
      {matchup.canDispute ? (
        <DisputeCard leagueId={league.id} matchup={matchup} />
      ) : null}
    </div>
  );
};

const PageShell = ({ children }: { children: ReactNode }) => (
  <div className="mx-auto max-w-3xl px-4 py-6">{children}</div>
);

/**
 * Staffed leagues play on Game Day, so there is no self-scheduled match page.
 * Players land here from older links or shared URLs (A.8.4).
 */
export const PlaysOnGameDayCard = ({
  code,
  id,
  leagueName,
}: {
  code?: string;
  id: string;
  leagueName: string;
}) => (
  <OpsCard
    description="Your organizer sets the matches and enters scores at each session."
    title="Plays on Game Day"
  >
    <p className="text-sm">
      {leagueName} runs with an organizer on site. Check in at the venue to see
      your court and opponent.
    </p>
    <Link
      className="text-primary text-sm font-semibold"
      params={{ id }}
      search={code ? { code } : {}}
      to="/leagues/$id"
    >
      Open the league
    </Link>
  </OpsCard>
);

export const MatchDetailPage = ({
  code,
  id,
  matchupId,
}: {
  code?: string;
  id: string;
  matchupId: string;
}) => {
  const { data: auth } = authClient.useSession();
  const league = usePublicLeague(id, code);
  const staffed =
    league.data !== undefined &&
    league.data.league.operationMode !== "autonomous";
  // Only hands-off leagues have a park board; skip the read for staffed ones.
  const board = useLeagueBoard(id, code, league.isSuccess && !staffed);

  if (league.data && staffed) {
    return (
      <PageShell>
        <PlaysOnGameDayCard
          code={code}
          id={id}
          leagueName={league.data.league.name}
        />
      </PageShell>
    );
  }
  // A disabled board query stays pending, so wait on it only once the
  // league has loaded.
  if (league.isPending || (league.isSuccess && board.isPending)) {
    return (
      <PageShell>
        <OpsLoading rows={4} />
      </PageShell>
    );
  }
  if (!(league.data && board.data)) {
    return (
      <PageShell>
        <OpsError
          error={league.error ?? board.error}
          onRetry={() => {
            league.refetch();
            board.refetch();
          }}
        />
      </PageShell>
    );
  }
  if (!("weeks" in board.data)) {
    return (
      <PageShell>
        <PlaysOnGameDayCard
          code={code}
          id={id}
          leagueName={league.data.league.name}
        />
      </PageShell>
    );
  }
  const found = findBoardMatchup(boardWeeks(board.data), matchupId);
  if (!found) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-6">
        <OpsEmpty>
          This match may have been replaced or skipped.{" "}
          <Link
            className="text-primary font-semibold"
            params={{ id }}
            search={code ? { code } : {}}
            to="/leagues/$id"
          >
            Back to the league
          </Link>
        </OpsEmpty>
      </div>
    );
  }
  return (
    <MatchDetail
      code={code}
      detail={league.data}
      found={found}
      userId={auth?.user.id}
    />
  );
};
