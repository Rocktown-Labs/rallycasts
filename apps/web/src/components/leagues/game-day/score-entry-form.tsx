import { Button } from "@rallycaststv/ui/components/button";
import { Input } from "@rallycaststv/ui/components/input";
import { Plus, X } from "lucide-react";
import { useState } from "react";

import type { GameScore, ScoreRules } from "@/lib/game-day";
import { checkScore, parseGameInputs, scoreRulesHint } from "@/lib/game-day";

interface GameRow {
  a: string;
  b: string;
}

const NO_GAMES: readonly GameScore[] = [];

const emptyRows = (count: number): GameRow[] =>
  Array.from({ length: count }, () => ({ a: "", b: "" }));

const rowsFrom = (games: readonly GameScore[], bestOf: number) => {
  const filled = games.map((game) => ({
    a: String(game.a),
    b: String(game.b),
  }));
  const minimum = Math.ceil(bestOf / 2);
  return filled.length >= minimum
    ? filled
    : [...filled, ...emptyRows(minimum - filled.length)];
};

/**
 * Shared score entry for Game Day cards, the check-in "Your match" card and
 * park match detail. Best-of-1/3/5 with deuce/win-by hints; the server
 * re-validates every submit.
 */
export const ScoreEntryForm = ({
  disabled = false,
  initialGames = NO_GAMES,
  labelA,
  labelB,
  onCancel,
  onSubmit,
  pending = false,
  rules,
  serverError,
  submitLabel = "Save score",
}: {
  disabled?: boolean;
  initialGames?: readonly GameScore[];
  labelA: string;
  labelB: string;
  onCancel?: () => void;
  onSubmit: (games: GameScore[]) => void;
  pending?: boolean;
  rules: ScoreRules;
  serverError?: string | null;
  submitLabel?: string;
}) => {
  const [rows, setRows] = useState<GameRow[]>(() =>
    rowsFrom(initialGames, rules.bestOf)
  );
  const [touched, setTouched] = useState(false);
  const games = parseGameInputs(rows);
  const check = checkScore(games, rules);
  const showError = touched && check.error;

  const setCell = (index: number, side: "a" | "b", value: string) => {
    const digits = value.replaceAll(/\D/gu, "").slice(0, 2);
    setRows((current) =>
      current.map((row, rowIndex) =>
        rowIndex === index ? { ...row, [side]: digits } : row
      )
    );
  };

  return (
    <form
      aria-label="Enter score"
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        setTouched(true);
        if (!check.error) {
          onSubmit(check.games);
        }
      }}
    >
      <div className="grid grid-cols-[3.5rem_1fr_1fr_2rem] items-center gap-2 text-xs">
        <span />
        <span className="truncate font-semibold">{labelA}</span>
        <span className="truncate font-semibold">{labelB}</span>
        <span />
        {rows.map((row, index) => (
          <div className="contents" key={index}>
            <span className="text-muted-foreground font-medium">
              Game {index + 1}
            </span>
            <Input
              aria-label={`Game ${index + 1} ${labelA}`}
              className="h-9 text-center tabular-nums"
              disabled={disabled || pending}
              inputMode="numeric"
              onChange={(event) => setCell(index, "a", event.target.value)}
              placeholder="0"
              value={row.a}
            />
            <Input
              aria-label={`Game ${index + 1} ${labelB}`}
              className="h-9 text-center tabular-nums"
              disabled={disabled || pending}
              inputMode="numeric"
              onChange={(event) => setCell(index, "b", event.target.value)}
              placeholder="0"
              value={row.b}
            />
            {rows.length > 1 ? (
              <button
                aria-label={`Remove game ${index + 1}`}
                className="text-muted-foreground hover:text-foreground flex size-8 items-center justify-center rounded-md"
                disabled={disabled || pending}
                onClick={() =>
                  setRows((current) =>
                    current.filter((_, rowIndex) => rowIndex !== index)
                  )
                }
                type="button"
              >
                <X aria-hidden className="size-4" />
              </button>
            ) : (
              <span />
            )}
          </div>
        ))}
      </div>
      {rows.length < rules.bestOf ? (
        <button
          className="text-primary inline-flex items-center gap-1 text-xs font-semibold"
          disabled={disabled || pending}
          onClick={() => setRows((current) => [...current, { a: "", b: "" }])}
          type="button"
        >
          <Plus aria-hidden className="size-3.5" /> Add game
        </button>
      ) : null}
      <p className="text-muted-foreground text-xs">{scoreRulesHint(rules)}</p>
      {showError ? (
        <p className="text-destructive text-xs" role="alert">
          {check.error}
        </p>
      ) : null}
      {serverError ? (
        <p className="text-destructive text-xs" role="alert">
          {serverError}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button disabled={disabled || pending} size="sm" type="submit">
          {pending ? "Saving…" : submitLabel}
        </Button>
        {onCancel ? (
          <Button
            disabled={pending}
            onClick={onCancel}
            size="sm"
            type="button"
            variant="ghost"
          >
            Cancel
          </Button>
        ) : null}
      </div>
    </form>
  );
};
