import { cn } from "@rallycaststv/ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { useState } from "react";

import { authClient } from "@/lib/auth-client";
import { formatDueCountdown, formatGames } from "@/lib/game-day";
import type { MyMatchup } from "@/lib/hooks/use-game-day";
import { useMyMatchups } from "@/lib/hooks/use-game-day";
import { readJoinCode } from "@/lib/league-wave5";

import { MatchupStatusPill, sideLabel } from "../game-day/matchup-card";
import { viewerSide } from "../game-day/your-match-card";
import { OpsEmpty, OpsError, OpsLoading } from "../ops-ui";

type MatchTab = "done" | "open";

const TABS: { id: MatchTab; label: string }[] = [
  { id: "open", label: "To play" },
  { id: "done", label: "Done" },
];

const MyMatchRow = ({
  matchup,
  userId,
}: {
  matchup: MyMatchup;
  userId: string | undefined;
}) => {
  const side = viewerSide(matchup, userId);
  // Shown from the viewer's side; neutral "A vs B" when they aren't on it.
  const opponents = side === "b" ? matchup.sideA : matchup.sideB;
  const games =
    side === "b"
      ? matchup.games.map((game) => ({ a: game.b, b: game.a }))
      : matchup.games;
  const due = formatDueCountdown(matchup.dueAt);
  const overdue = due === "Overdue";
  // Invite-only leagues need their code on the match link (A.1).
  const code = readJoinCode(matchup);
  return (
    <li>
      <Link
        className="border-border hover:border-primary flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4 transition-colors"
        params={{ id: matchup.leagueId, matchupId: matchup.id }}
        search={code ? { code } : {}}
        to="/leagues/$id/matches/$matchupId"
      >
        <div className="min-w-0 space-y-1">
          <p className="text-muted-foreground text-xs font-semibold">
            {matchup.leagueName} · Week {matchup.weekNumber}
          </p>
          <p className="text-sm">
            {side ? (
              <span className="text-muted-foreground">vs </span>
            ) : (
              <span className="font-semibold">
                {sideLabel(matchup.sideA)}{" "}
                <span className="text-muted-foreground font-normal">vs </span>
              </span>
            )}
            <span className="font-semibold">{sideLabel(opponents)}</span>
          </p>
          {games.length > 0 ? (
            <p className="text-muted-foreground text-xs tabular-nums">
              {formatGames(games)}
            </p>
          ) : null}
        </div>
        <div className="flex items-center gap-2">
          {due && matchup.status === "scheduled" ? (
            <span
              className={cn(
                "text-xs font-semibold",
                overdue ? "text-destructive" : "text-primary"
              )}
            >
              {due}
            </span>
          ) : null}
          <MatchupStatusPill status={matchup.status} />
        </div>
      </Link>
    </li>
  );
};

/** /u/matches: every league match the signed-in player has to play or played. */
export const MyMatchesPage = () => {
  const [tab, setTab] = useState<MatchTab>("open");
  const { data: auth } = authClient.useSession();
  const matches = useMyMatchups(tab);

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <header className="space-y-1">
        <h1 className="text-2xl font-bold tracking-tight">My matches</h1>
        <p className="text-muted-foreground text-sm">
          Your league matches. Open a park league match to set a time or send
          the score.
        </p>
      </header>
      <div className="flex gap-2" role="tablist">
        {TABS.map((item) => (
          <button
            aria-selected={tab === item.id}
            className={cn(
              "rounded-md border px-3 py-1.5 text-sm font-semibold transition-colors",
              tab === item.id
                ? "border-primary text-primary"
                : "border-border text-muted-foreground hover:border-primary"
            )}
            key={item.id}
            onClick={() => setTab(item.id)}
            role="tab"
            type="button"
          >
            {item.label}
          </button>
        ))}
      </div>
      <MatchList matches={matches} tab={tab} userId={auth?.user.id} />
    </div>
  );
};

const MatchList = ({
  matches,
  tab,
  userId,
}: {
  matches: ReturnType<typeof useMyMatchups>;
  tab: MatchTab;
  userId: string | undefined;
}) => {
  if (matches.isPending) {
    return <OpsLoading rows={3} />;
  }
  if (!matches.data) {
    return <OpsError error={matches.error} onRetry={() => matches.refetch()} />;
  }
  const rows = matches.data.matchups;
  if (rows.length === 0) {
    return (
      <OpsEmpty>
        {tab === "open"
          ? "Nothing to play right now. New matches show up when a week opens."
          : "No finished matches yet."}
      </OpsEmpty>
    );
  }
  return (
    <ul className="space-y-2">
      {rows.map((matchup) => (
        <MyMatchRow key={matchup.id} matchup={matchup} userId={userId} />
      ))}
    </ul>
  );
};
