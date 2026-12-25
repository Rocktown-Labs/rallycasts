import { Minus, Plus } from "lucide-react";

import {
  LEAGUE_CAPACITY_MAX,
  LEAGUE_CAPACITY_MIN,
  leagueCapacityCopy,
  parseLeagueCapacity,
} from "@/lib/league-labels";

const QUICK_SIZES = [8, 16, 24, 32, 64] as const;

/**
 * Flexible 4–512 capacity: quick sizes plus a free stepper. Copy always says
 * Players or Teams via leagueCapacityCopy.
 */
export const LeagueCapacityPicker = ({
  error,
  matchupType,
  onChange,
  sessionFormat,
  value,
}: {
  error?: string;
  matchupType?: string | null;
  onChange: (value: string) => void;
  sessionFormat?: string | null;
  value: string;
}) => {
  const copy = leagueCapacityCopy({ matchupType, sessionFormat });
  const parsed = parseLeagueCapacity(value);
  const step = (delta: number) => {
    const base =
      parsed ?? (delta > 0 ? LEAGUE_CAPACITY_MIN - 1 : LEAGUE_CAPACITY_MIN);
    onChange(
      String(
        Math.min(
          LEAGUE_CAPACITY_MAX,
          Math.max(LEAGUE_CAPACITY_MIN, base + delta)
        )
      )
    );
  };
  const entrantLabel =
    copy.plural.charAt(0).toUpperCase() + copy.plural.slice(1);

  return (
    <div className="space-y-3">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-sm font-semibold">{copy.label}</span>
      </div>
      <fieldset className="grid grid-cols-5 gap-2">
        <legend className="sr-only">Common sizes</legend>
        {QUICK_SIZES.map((size) => {
          const active = parsed === size;
          return (
            <button
              aria-pressed={active}
              className={`rounded-lg border px-1 py-2 text-sm font-bold tabular-nums transition-colors ${
                active
                  ? "border-primary text-primary"
                  : "border-border hover:border-primary"
              }`}
              key={size}
              onClick={() => onChange(String(size))}
              type="button"
            >
              {size}
            </button>
          );
        })}
      </fieldset>
      <div className="flex flex-wrap items-center gap-3">
        <div className="border-border bg-card flex items-center rounded-lg border">
          <button
            aria-label={`Fewer ${copy.plural}`}
            className="hover:bg-muted flex size-10 items-center justify-center rounded-l-lg disabled:opacity-40"
            disabled={parsed !== null && parsed <= LEAGUE_CAPACITY_MIN}
            onClick={() => step(-1)}
            type="button"
          >
            <Minus className="size-4" />
          </button>
          <input
            aria-invalid={Boolean(error)}
            aria-label={`Max ${copy.plural}`}
            className="border-border h-10 w-20 border-x bg-transparent text-center text-base font-semibold tabular-nums outline-none"
            inputMode="numeric"
            onChange={(event) =>
              onChange(event.target.value.replaceAll(/\D/gu, ""))
            }
            value={value}
          />
          <button
            aria-label={`More ${copy.plural}`}
            className="hover:bg-muted flex size-10 items-center justify-center rounded-r-lg disabled:opacity-40"
            disabled={parsed !== null && parsed >= LEAGUE_CAPACITY_MAX}
            onClick={() => step(1)}
            type="button"
          >
            <Plus className="size-4" />
          </button>
        </div>
        <span className="text-muted-foreground text-xs">
          {entrantLabel}: any number from {LEAGUE_CAPACITY_MIN} to{" "}
          {LEAGUE_CAPACITY_MAX}.
        </span>
      </div>
      {error ? (
        <p className="text-destructive text-xs" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
};
