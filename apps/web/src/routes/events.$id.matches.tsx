import { Button } from "@rallycaststv/ui/components/button";
import { Card, CardContent } from "@rallycaststv/ui/components/card";
import { Input } from "@rallycaststv/ui/components/input";
import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useParams } from "@tanstack/react-router";
import {
  Bell,
  Clock,
  MapPin,
  SlidersHorizontal,
  Swords,
  Trophy,
  Video,
  Zap,
} from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { authClient } from "@/lib/auth-client";
import { getEventMatchesCollection, useLiveQuery } from "@/lib/collections";
import type { BackendMatchRow } from "@/lib/collections";
import { demoEnabled } from "@/lib/demo-data";
import { useTestNotification, useUpdateMatch } from "@/lib/hooks";
import { parseGameScore, summarizeBestOfThree } from "@/lib/match-scores";
import type { GameScore } from "@/lib/match-scores";

import { useEventContext } from "./events.$id";

export const Route = createFileRoute("/events/$id/matches")({
  component: EventMatchesTab,
});

interface Match {
  id: string;
  round: string;
  t1: string;
  t2: string;
  score?: string;
  court: string;
  time: string;
  status: "scheduled" | "live" | "completed";
  caster?: string;
}

const mockMatches: Match[] = [
  {
    court: "Court 1",
    id: "m1",
    round: "Quarterfinals",
    score: "11-9, 11-7",
    status: "completed",
    t1: "Sarah & CG",
    t2: "David & Emma",
    time: "10:00 AM",
  },
  {
    court: "Court 2",
    id: "m2",
    round: "Quarterfinals",
    score: "11-8, 6-11, 11-5",
    status: "completed",
    t1: "Mike & John",
    t2: "Lucas & Nathan",
    time: "10:30 AM",
  },
  {
    caster: "Premium Caster Alex",
    court: "Court 1",
    id: "m3",
    round: "Semifinals",
    score: "11-8, 11-6",
    status: "completed",
    t1: "Sarah & CG",
    t2: "Mike & John",
    time: "1:00 PM",
  },
  {
    caster: "Assigning Caster...",
    court: "Court 1",
    id: "m4",
    round: "Finals",
    status: "scheduled",
    t1: "Sarah & CG",
    t2: "Winner SF2",
    time: "3:00 PM",
  },
];

function getMatchStatusClass(
  status: "scheduled" | "live" | "completed"
): string {
  if (status === "completed") {
    return "bg-muted text-muted-foreground";
  }
  if (status === "live") {
    return "bg-red-500/20 text-red-400 animate-pulse";
  }
  return "bg-yellow-500/20 text-yellow-400";
}

const getDisplayStatus = (
  status: BackendMatchRow["match"]["status"]
): "scheduled" | "live" | "completed" => {
  if (status === "in_progress") {
    return "live";
  }
  if (status === "cancelled") {
    return "completed";
  }
  return status;
};

/**
 * Round names counted back from the final: the last round is the Finals,
 * then Semifinals and Quarterfinals; round robin rounds stay numbered.
 */
export const getMatchRoundLabel = (
  round: number,
  totalRounds: number,
  bracketType?: string | null
) => {
  if (bracketType === "round_robin" || totalRounds <= 1) {
    return totalRounds <= 1 && bracketType !== "round_robin"
      ? "Finals"
      : `Round ${round}`;
  }
  const fromEnd = totalRounds - round;
  if (fromEnd === 0) {
    return "Finals";
  }
  if (fromEnd === 1) {
    return "Semifinals";
  }
  if (fromEnd === 2) {
    return "Quarterfinals";
  }
  return `Round ${round}`;
};

/**
 * A slot is a real bye only when the match was auto-completed with a single
 * player; any other empty slot is still waiting on an earlier result.
 */
export const getMatchSlotNames = (row: BackendMatchRow) => {
  const isBye =
    row.match.status === "completed" &&
    Boolean(row.match.playerOneUserId) !== Boolean(row.match.playerTwoUserId);
  return {
    isBye,
    playerOneName: row.playerOne?.name || "TBD",
    playerTwoName: row.playerTwo?.name || (isBye ? "Bye" : "TBD"),
  };
};

const matchCreatedAt = (row: BackendMatchRow) =>
  row.match.createdAt ? Date.parse(row.match.createdAt) : 0;

/**
 * Round order first (Round 1 → … → Finals), then bracket slot order, which
 * the server encodes in createdAt. The live collection does not keep API order.
 */
export const sortMatchRows = (rows: BackendMatchRow[]) =>
  rows.toSorted(
    (left, right) =>
      left.match.round - right.match.round ||
      matchCreatedAt(left) - matchCreatedAt(right) ||
      left.match.id.localeCompare(right.match.id)
  );

/** Completed and cancelled matches take no more scores, courts or calls. */
const isOpenMatch = (status: string) =>
  status !== "completed" && status !== "cancelled";

function LiveMatchCard({
  canManage,
  courts,
  currentUserId,
  eventId,
  isCalling,
  matchesCollection,
  onCall,
  roundLabel,
  row,
}: {
  canManage: boolean;
  courts: string[];
  currentUserId?: string;
  eventId: string;
  isCalling: boolean;
  matchesCollection: ReturnType<typeof getEventMatchesCollection>;
  onCall: (matchId: string) => void;
  roundLabel: string;
  row: BackendMatchRow;
}) {
  const isUserMatch = Boolean(
    currentUserId &&
    (row.match.playerOneUserId === currentUserId ||
      row.match.playerTwoUserId === currentUserId)
  );
  const names = getMatchSlotNames(row);
  const bothPlayers = Boolean(
    row.match.playerOneUserId && row.match.playerTwoUserId
  );
  const isOpen = isOpenMatch(row.match.status);

  return (
    <Card
      className={`overflow-hidden rounded-xl border shadow-sm transition-all ${
        isUserMatch
          ? "border-primary/50 bg-primary/[0.02] ring-primary/20 ring-1"
          : "border-border/50 bg-card"
      }`}
    >
      <CardContent className="space-y-4 p-4">
        <div className="flex flex-col justify-between gap-4 md:flex-row md:items-center">
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <span className="bg-primary/10 text-primary rounded-full px-2 py-0.5 text-[10px] font-bold capitalize">
                {roundLabel}
              </span>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-bold tracking-wider uppercase ${getMatchStatusClass(
                  getDisplayStatus(row.match.status)
                )}`}
              >
                {names.isBye ? "bye" : row.match.status}
              </span>
              {isUserMatch && (
                <span className="bg-primary/10 text-primary rounded px-1.5 py-0.5 text-[9px] font-black">
                  YOUR MATCH
                </span>
              )}
            </div>
            <div className="flex items-center gap-3 text-sm font-semibold">
              <span className="text-foreground font-bold">
                {names.playerOneName}
              </span>
              <span className="text-muted-foreground text-xs font-normal">
                vs
              </span>
              <span
                className={
                  row.playerTwo
                    ? "text-foreground font-bold"
                    : "text-muted-foreground font-bold"
                }
              >
                {names.playerTwoName}
              </span>
            </div>
          </div>

          <div className="text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
            {canManage && isOpen ? (
              <CourtSelect
                courtLabel={row.match.courtLabel}
                courts={courts}
                eventId={eventId}
                matchId={row.match.id}
              />
            ) : (
              <span className="inline-flex items-center gap-1 font-medium">
                <MapPin className="size-3.5" />{" "}
                {row.match.courtLabel ?? "Court TBD"}
              </span>
            )}
            {row.match.playerOneScore !== null &&
              row.match.playerTwoScore !== null && (
                <span className="text-foreground inline-flex items-center gap-1 font-bold">
                  <Trophy className="text-brand-yellow size-3.5" />{" "}
                  {row.match.playerOneScore}-{row.match.playerTwoScore}
                </span>
              )}

            {canManage && bothPlayers && isOpen && (
              <Button
                size="sm"
                variant="outline"
                disabled={isCalling}
                onClick={() => onCall(row.match.id)}
                className="h-7 gap-1 text-xs"
                title="Call match to court and notify players"
              >
                <Bell className="text-primary size-3" /> Call Court
              </Button>
            )}
          </div>
        </div>

        {/* isUserMatch implies a signed-in user; so does canManage. */}
        {bothPlayers && isOpen && (canManage || isUserMatch) && (
          <ScoreSubmitForm
            canConfirm={canManage}
            key={`${row.match.id}-${row.match.status}`}
            matchesCollection={matchesCollection}
            row={row}
          />
        )}
      </CardContent>
    </Card>
  );
}

function CourtSelect({
  courtLabel,
  courts,
  eventId,
  matchId,
}: {
  courtLabel?: string | null;
  courts: string[];
  eventId: string;
  matchId: string;
}) {
  const updateMatch = useUpdateMatch(eventId, matchId);
  const options =
    courtLabel && !courts.includes(courtLabel)
      ? [courtLabel, ...courts]
      : courts;
  return (
    <label className="inline-flex items-center gap-1 font-medium">
      <MapPin className="size-3.5" />
      <span className="sr-only">Court</span>
      <select
        aria-label="Reassign court"
        className="border-border bg-background h-7 rounded-md border px-1.5 text-xs font-medium"
        disabled={updateMatch.isPending}
        onChange={async (event) => {
          try {
            await updateMatch.mutateAsync({ courtLabel: event.target.value });
            toast.success(`Moved to ${event.target.value}`);
          } catch (error) {
            toast.error(
              error instanceof Error ? error.message : "Could not move court"
            );
          }
        }}
        value={courtLabel ?? ""}
      >
        {courtLabel ? null : <option value="">Court TBD</option>}
        {options.map((court) => (
          <option key={court} value={court}>
            {court}
          </option>
        ))}
      </select>
    </label>
  );
}

function PresetButtons({
  p1Id,
  p2Id,
  p1Name,
  p2Name,
  onSelect,
}: {
  p1Id?: string | null;
  p2Id?: string | null;
  p1Name: string;
  p2Name: string;
  onSelect: (first: number, second: number, winner: string) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="text-muted-foreground mr-1 text-[10px] font-bold uppercase">
        Presets:
      </span>
      {p1Id ? (
        <button
          type="button"
          onClick={() => onSelect(11, 7, p1Id)}
          className="bg-muted/40 text-muted-foreground hover:bg-primary/10 hover:text-primary cursor-pointer rounded border px-2 py-0.5 text-[10px] font-bold transition-all"
        >
          11–7 ({p1Name})
        </button>
      ) : null}
      {p2Id ? (
        <button
          type="button"
          onClick={() => onSelect(7, 11, p2Id)}
          className="bg-muted/40 text-muted-foreground hover:bg-primary/10 hover:text-primary cursor-pointer rounded border px-2 py-0.5 text-[10px] font-bold transition-all"
        >
          11–7 ({p2Name})
        </button>
      ) : null}
      {p1Id ? (
        <button
          type="button"
          onClick={() => onSelect(11, 9, p1Id)}
          className="bg-muted/40 text-muted-foreground hover:bg-primary/10 hover:text-primary cursor-pointer rounded border px-2 py-0.5 text-[10px] font-bold transition-all"
        >
          11–9 ({p1Name})
        </button>
      ) : null}
    </div>
  );
}

interface ScoreUpdate {
  /** Organizers confirm on submit; a player's score waits for the opponent. */
  canConfirm: boolean;
  confirmedMessage?: string;
  matchId: string;
  playerOneScore: number;
  playerTwoScore: number;
  scoreNote?: string;
  winnerUserId: string;
}

const updateMatchScore = async (
  matchesCollection: ReturnType<typeof getEventMatchesCollection>,
  update: ScoreUpdate
) => {
  try {
    const transaction = matchesCollection.update(update.matchId, (draft) => {
      draft.match.playerOneScore = update.playerOneScore;
      draft.match.playerTwoScore = update.playerTwoScore;
      draft.match.winnerUserId = update.winnerUserId;
      draft.match.status = "completed";
      draft.scoreNote = update.scoreNote;
    });
    await transaction.isPersisted.promise;
    toast.success(
      update.canConfirm
        ? (update.confirmedMessage ?? "Score confirmed and match advanced.")
        : "Score submitted. It counts once your opponent confirms it."
    );
  } catch (error) {
    toast.error(
      error instanceof Error && error.message
        ? error.message
        : "Could not submit score."
    );
  }
};

function ScoreInputs({
  playerOneScore,
  playerTwoScore,
  winnerUserId,
  p1UserId,
  p2UserId,
  p1Name,
  p2Name,
  onP1ScoreChange,
  onP2ScoreChange,
  onWinnerChange,
  onSubmit,
}: {
  playerOneScore: string;
  playerTwoScore: string;
  winnerUserId: string;
  p1UserId: string;
  p2UserId: string;
  p1Name: string;
  p2Name: string;
  onP1ScoreChange: (v: string) => void;
  onP2ScoreChange: (v: string) => void;
  onWinnerChange: (v: string) => void;
  onSubmit: (e: React.FormEvent) => void;
}) {
  return (
    <form onSubmit={onSubmit} className="flex flex-wrap items-end gap-2">
      <Input
        aria-label={`${p1Name} score`}
        value={playerOneScore}
        onChange={(event) => onP1ScoreChange(event.target.value)}
        className="h-8 w-16 font-mono text-xs"
        inputMode="numeric"
        placeholder="0"
      />
      <Input
        aria-label={`${p2Name} score`}
        value={playerTwoScore}
        onChange={(event) => onP2ScoreChange(event.target.value)}
        className="h-8 w-16 font-mono text-xs"
        inputMode="numeric"
        placeholder="0"
      />
      <select
        aria-label="Winner"
        value={winnerUserId}
        onChange={(event) => onWinnerChange(event.target.value)}
        className="border-border bg-background h-8 rounded-md border px-2 text-xs font-medium"
      >
        <option value={p1UserId}>Winner: {p1Name}</option>
        <option value={p2UserId}>Winner: {p2Name}</option>
      </select>
      <Button type="submit" className="h-8 rounded-md text-xs font-bold">
        Submit score
      </Button>
    </form>
  );
}

function BestOfThreeInputs({
  onSubmit,
  p1Name,
  p2Name,
}: {
  onSubmit: (games: GameScore[]) => void;
  p1Name: string;
  p2Name: string;
}) {
  const [games, setGames] = useState<GameScore[]>([
    { one: "", two: "" },
    { one: "", two: "" },
    { one: "", two: "" },
  ]);
  const setGame = (index: number, side: keyof GameScore, value: string) =>
    setGames((current) =>
      current.map((game, gameIndex) =>
        gameIndex === index ? { ...game, [side]: value } : game
      )
    );
  return (
    <form
      className="flex flex-wrap items-end gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit(games);
      }}
    >
      {games.map((game, index) => (
        <div className="flex items-center gap-1" key={`game-${index + 1}`}>
          <span className="text-muted-foreground text-[10px] font-bold uppercase">
            G{index + 1}
          </span>
          <Input
            aria-label={`Game ${index + 1} ${p1Name} score`}
            className="h-8 w-12 font-mono text-xs"
            inputMode="numeric"
            onChange={(event) => setGame(index, "one", event.target.value)}
            placeholder="0"
            value={game.one}
          />
          <span className="text-muted-foreground text-xs">–</span>
          <Input
            aria-label={`Game ${index + 1} ${p2Name} score`}
            className="h-8 w-12 font-mono text-xs"
            inputMode="numeric"
            onChange={(event) => setGame(index, "two", event.target.value)}
            placeholder="0"
            value={game.two}
          />
        </div>
      ))}
      <Button className="h-8 rounded-md text-xs font-bold" type="submit">
        Submit match
      </Button>
    </form>
  );
}

function ScoreSubmitForm({
  canConfirm,
  matchesCollection,
  row,
}: {
  canConfirm: boolean;
  matchesCollection: ReturnType<typeof getEventMatchesCollection>;
  row: BackendMatchRow;
}) {
  const { match } = row;
  const { playerOneName: p1Name, playerTwoName: p2Name } =
    getMatchSlotNames(row);
  const [format, setFormat] = useState<"best_of_3" | "single_game">(
    "single_game"
  );
  const p1UserId = match.playerOneUserId || "";
  const p2UserId = match.playerTwoUserId || "";

  const [playerOneScore, setPlayerOneScore] = useState(
    match.playerOneScore !== null && match.playerOneScore !== undefined
      ? String(match.playerOneScore)
      : ""
  );
  const [playerTwoScore, setPlayerTwoScore] = useState(
    match.playerTwoScore !== null && match.playerTwoScore !== undefined
      ? String(match.playerTwoScore)
      : ""
  );
  const [winnerUserId, setWinnerUserId] = useState(
    match.winnerUserId || p1UserId
  );

  const applyPreset = (first: number, second: number, winner: string) => {
    setPlayerOneScore(String(first));
    setPlayerTwoScore(String(second));
    setWinnerUserId(winner);
    void updateMatchScore(matchesCollection, {
      canConfirm,
      confirmedMessage: `Score ${first}–${second} confirmed and match advanced.`,
      matchId: match.id,
      playerOneScore: first,
      playerTwoScore: second,
      winnerUserId: winner,
    });
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const firstScore = parseGameScore(playerOneScore);
    const secondScore = parseGameScore(playerTwoScore);

    if (firstScore === null || secondScore === null || !winnerUserId) {
      toast.error("Enter both scores as whole numbers and choose a winner.");
      return;
    }

    void updateMatchScore(matchesCollection, {
      canConfirm,
      matchId: match.id,
      playerOneScore: firstScore,
      playerTwoScore: secondScore,
      winnerUserId,
    });
  };

  const submitBestOfThree = (games: GameScore[]) => {
    const summary = summarizeBestOfThree(games);
    if (!summary) {
      toast.error("Enter game scores until one player wins two games.");
      return;
    }
    const winner = summary.winner === "one" ? p1UserId : p2UserId;
    void updateMatchScore(matchesCollection, {
      canConfirm,
      confirmedMessage: `Match ${summary.oneWins}–${summary.twoWins} confirmed and advanced.`,
      matchId: match.id,
      playerOneScore: summary.oneWins,
      playerTwoScore: summary.twoWins,
      scoreNote: summary.note,
      winnerUserId: winner,
    });
  };

  return (
    <div className="border-border/40 space-y-3 border-t pt-2">
      <div className="bg-muted/40 inline-flex rounded-lg border p-0.5 text-[11px] font-medium">
        {(
          [
            ["single_game", "Single game"],
            ["best_of_3", "Best of 3"],
          ] as const
        ).map(([value, label]) => (
          <button
            aria-pressed={format === value}
            className={`rounded-md px-2.5 py-0.5 transition-all ${
              format === value
                ? "bg-primary text-primary-foreground font-bold"
                : "text-muted-foreground hover:text-foreground"
            }`}
            key={value}
            onClick={() => setFormat(value)}
            type="button"
          >
            {label}
          </button>
        ))}
      </div>

      {format === "best_of_3" ? (
        <BestOfThreeInputs
          onSubmit={submitBestOfThree}
          p1Name={p1Name}
          p2Name={p2Name}
        />
      ) : (
        <>
          <PresetButtons
            p1Id={match.playerOneUserId}
            p2Id={match.playerTwoUserId}
            p1Name={p1Name.split(" ")[0] || "P1"}
            p2Name={p2Name.split(" ")[0] || "P2"}
            onSelect={applyPreset}
          />

          <ScoreInputs
            playerOneScore={playerOneScore}
            playerTwoScore={playerTwoScore}
            winnerUserId={winnerUserId}
            p1UserId={p1UserId}
            p2UserId={p2UserId}
            p1Name={p1Name}
            p2Name={p2Name}
            onP1ScoreChange={setPlayerOneScore}
            onP2ScoreChange={setPlayerTwoScore}
            onWinnerChange={setWinnerUserId}
            onSubmit={handleSubmit}
          />
        </>
      )}
    </div>
  );
}

function EventMatchesTab() {
  const { id } = useParams({ from: "/events/$id/matches" });
  const { data: session } = authClient.useSession();
  const queryClient = useQueryClient();
  const testNotification = useTestNotification(id);
  const { canManageEvent, event } = useEventContext();
  const courts = useMemo(() => {
    try {
      const parsed = JSON.parse(event.courtLabelsJson ?? "[]") as unknown;
      return Array.isArray(parsed)
        ? parsed.filter((court): court is string => typeof court === "string")
        : [];
    } catch {
      return [];
    }
  }, [event.courtLabelsJson]);
  const [advancementMode, setAdvancementMode] = useState<
    "intelligent" | "manual"
  >("intelligent");

  const matchesCollection = useMemo(
    () => getEventMatchesCollection(queryClient, id),
    [queryClient, id]
  );
  const { data: liveMatches = [] } = useLiveQuery(matchesCollection);
  const backendMatches = useMemo(
    () => sortMatchRows(liveMatches),
    [liveMatches]
  );
  const totalRounds = Math.max(
    0,
    ...backendMatches.map((row) => row.match.round)
  );
  const fallbackMatches = demoEnabled ? mockMatches : [];
  const hasBackendMatches = backendMatches.length > 0;
  const currentUserId = session?.user?.id;

  const handleCallMatch = async (matchId: string) => {
    try {
      const res = await testNotification.mutateAsync(matchId);
      toast.success(res.message);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Failed to send match call"
      );
    }
  };

  return (
    <div className="animate-in fade-in space-y-6 duration-300">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-bold">
            <Swords className="text-primary size-5" /> Event Matches
          </h2>
          <p className="text-muted-foreground mt-1 text-xs">
            Review court schedules, active matches, and historical tournament
            results.
          </p>
        </div>

        {hasBackendMatches && (
          <div className="flex items-center gap-2">
            <div className="bg-muted/40 inline-flex rounded-lg border p-0.5 text-xs font-medium">
              <button
                type="button"
                onClick={() => setAdvancementMode("intelligent")}
                className={`flex items-center gap-1.5 rounded-md px-3 py-1 transition-all ${
                  advancementMode === "intelligent"
                    ? "bg-primary text-primary-foreground font-bold shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Zap className="size-3.5" /> Intelligent
              </button>
              <button
                type="button"
                onClick={() => setAdvancementMode("manual")}
                className={`flex items-center gap-1.5 rounded-md px-3 py-1 transition-all ${
                  advancementMode === "manual"
                    ? "bg-primary text-primary-foreground font-bold shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <SlidersHorizontal className="size-3.5" /> Manual
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="space-y-4">
        {hasBackendMatches
          ? backendMatches.map((row, index) => (
              <div className="space-y-2" key={row.match.id}>
                {backendMatches[index - 1]?.match.round ===
                row.match.round ? null : (
                  <h3 className="text-muted-foreground pt-2 text-xs font-bold tracking-wider uppercase">
                    {getMatchRoundLabel(
                      row.match.round,
                      totalRounds,
                      event.bracketType
                    )}
                  </h3>
                )}
                <LiveMatchCard
                  canManage={canManageEvent}
                  courts={courts}
                  currentUserId={currentUserId}
                  eventId={id}
                  isCalling={testNotification.isPending}
                  matchesCollection={matchesCollection}
                  onCall={handleCallMatch}
                  roundLabel={getMatchRoundLabel(
                    row.match.round,
                    totalRounds,
                    event.bracketType
                  )}
                  row={row}
                />
              </div>
            ))
          : fallbackMatches.map((match) => (
              <Card
                key={match.id}
                className="border-border/50 bg-card overflow-hidden rounded-xl border shadow-sm"
              >
                <CardContent className="flex flex-col justify-between gap-4 p-4 md:flex-row md:items-center">
                  <div className="space-y-2">
                    <div className="flex items-center gap-2">
                      <span className="bg-primary/10 text-primary rounded-full px-2 py-0.5 text-[10px] font-bold capitalize">
                        {match.round}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold tracking-wider uppercase ${getMatchStatusClass(
                          match.status
                        )}`}
                      >
                        {match.status}
                      </span>
                    </div>
                    <div className="flex items-center gap-3 text-sm font-semibold">
                      <span
                        className={
                          match.status === "completed" &&
                          match.score?.startsWith("11")
                            ? "text-primary"
                            : ""
                        }
                      >
                        {match.t1}
                      </span>
                      <span className="text-muted-foreground text-xs font-normal">
                        vs
                      </span>
                      <span>{match.t2}</span>
                    </div>
                  </div>

                  <div className="text-muted-foreground flex flex-wrap items-center gap-x-6 gap-y-2 text-xs">
                    <span className="inline-flex items-center gap-1">
                      <Clock className="size-3.5" /> {match.time}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="size-3.5" /> {match.court}
                    </span>
                    {match.score && (
                      <span className="text-foreground inline-flex items-center gap-1 font-bold">
                        <Trophy className="text-brand-yellow size-3.5" />{" "}
                        {match.score}
                      </span>
                    )}
                    {match.caster && (
                      <span className="inline-flex items-center gap-1 font-medium text-red-400">
                        <Video className="size-3.5" /> Casted: {match.caster}
                      </span>
                    )}
                  </div>
                </CardContent>
              </Card>
            ))}
      </div>
    </div>
  );
}
