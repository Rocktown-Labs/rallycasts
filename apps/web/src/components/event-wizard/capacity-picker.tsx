import { Info, Minus, Plus } from "lucide-react";

import type { WizardBracketType } from "@/lib/event-wizard";
import {
  bracketPreviewText,
  CAPACITY_PRESETS,
  MIN_CAPACITY,
  parseCapacity,
  roundRobinMath,
  singleEliminationMath,
} from "@/lib/event-wizard";

interface CapacityPickerProps {
  allowUnlimited: boolean;
  /** Bracket math is only shown for tournaments. */
  bracketType: WizardBracketType | null;
  onChange: (value: string) => void;
  onUnlimitedChange: (unlimited: boolean) => void;
  unlimited: boolean;
  value: string;
}

const pillRounds = (bracketType: WizardBracketType | null, players: number) => {
  if (bracketType === "round_robin") {
    return `${roundRobinMath(players).rounds} rounds`;
  }
  if (bracketType === "single_elimination") {
    return `${singleEliminationMath(players).rounds} rounds`;
  }
  return "players";
};

/**
 * Flexible player capacity: quick pills for common sizes plus a stepper that
 * accepts any whole number >= 2 (no upper cap).
 */
export const CapacityPicker = ({
  allowUnlimited,
  bracketType,
  onChange,
  onUnlimitedChange,
  unlimited,
  value,
}: CapacityPickerProps) => {
  const parsed = parseCapacity(value);
  const disabled = allowUnlimited && unlimited;
  const step = (delta: number) => {
    const base = parsed ?? MIN_CAPACITY;
    onChange(String(Math.max(MIN_CAPACITY, base + delta)));
  };

  return (
    <div className="grid gap-3">
      <fieldset
        aria-label="Common player counts"
        className="grid min-w-0 grid-cols-5 gap-2"
      >
        {CAPACITY_PRESETS.map((preset) => {
          const active = !disabled && parsed === preset;
          return (
            <button
              aria-pressed={active}
              className={`flex min-h-12 cursor-pointer flex-col items-center justify-center rounded-lg border px-1 py-2 transition-colors active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-50 ${
                active
                  ? "border-primary bg-primary/10 text-primary"
                  : "border-border bg-muted/10 hover:border-primary/40"
              }`}
              disabled={disabled}
              key={preset}
              onClick={() => onChange(String(preset))}
              type="button"
            >
              <span className="text-base font-bold tabular-nums">{preset}</span>
              <span className="text-muted-foreground text-[11px]">
                {pillRounds(bracketType, preset)}
              </span>
            </button>
          );
        })}
      </fieldset>

      <div className="flex flex-wrap items-center gap-3">
        <div className="border-border bg-card flex items-center rounded-lg border">
          <button
            aria-label="Fewer players"
            className="hover:bg-muted/30 flex size-11 cursor-pointer items-center justify-center rounded-l-lg disabled:cursor-not-allowed disabled:opacity-40"
            disabled={disabled || (parsed !== null && parsed <= MIN_CAPACITY)}
            onClick={() => step(-1)}
            type="button"
          >
            <Minus className="size-4" />
          </button>
          <input
            aria-describedby="wizard-capacity-hint"
            aria-invalid={!disabled && parsed === null}
            aria-label="Player capacity"
            className="border-border focus-visible:ring-primary h-11 w-24 border-x bg-transparent text-center text-base font-semibold tabular-nums outline-none focus-visible:ring-2 disabled:opacity-50"
            disabled={disabled}
            id="wizard-capacity"
            inputMode="numeric"
            min={MIN_CAPACITY}
            onChange={(event) =>
              onChange(event.target.value.replaceAll(/\D/gu, ""))
            }
            type="text"
            value={disabled ? "" : value}
            placeholder={disabled ? "∞" : "16"}
          />
          <button
            aria-label="More players"
            className="hover:bg-muted/30 flex size-11 cursor-pointer items-center justify-center rounded-r-lg disabled:cursor-not-allowed disabled:opacity-40"
            disabled={disabled}
            onClick={() => step(1)}
            type="button"
          >
            <Plus className="size-4" />
          </button>
        </div>
        <span
          className="text-muted-foreground text-xs"
          id="wizard-capacity-hint"
        >
          Any number from {MIN_CAPACITY} up, no upper limit.
        </span>
        {allowUnlimited ? (
          <label className="ml-auto flex cursor-pointer items-center gap-2 text-sm font-medium">
            <input
              checked={unlimited}
              className="accent-primary size-4 cursor-pointer"
              onChange={(event) => onUnlimitedChange(event.target.checked)}
              type="checkbox"
            />
            No limit
          </label>
        ) : null}
      </div>

      <CapacityMath
        bracketType={bracketType}
        disabled={disabled}
        parsed={parsed}
      />
    </div>
  );
};

const CapacityMath = ({
  bracketType,
  disabled,
  parsed,
}: {
  bracketType: WizardBracketType | null;
  disabled: boolean;
  parsed: number | null;
}) => {
  if (disabled) {
    return (
      <p className="border-border bg-muted/10 text-muted-foreground rounded-lg border px-3 py-2 text-sm">
        Unlimited: anyone can register.
      </p>
    );
  }
  if (parsed === null) {
    return (
      <p
        className="border-destructive/40 text-destructive rounded-lg border px-3 py-2 text-sm"
        role="alert"
      >
        Enter a whole number of players, {MIN_CAPACITY} or more.
      </p>
    );
  }
  if (!bracketType) {
    return (
      <p className="border-border bg-muted/10 text-muted-foreground rounded-lg border px-3 py-2 text-sm tabular-nums">
        Up to {parsed.toLocaleString("en-US")} players can register.
      </p>
    );
  }
  const advisory =
    bracketType === "round_robin" && roundRobinMath(parsed).advisory;
  return (
    <div className="grid gap-2" data-testid="wizard-bracket-math">
      <p
        aria-live="polite"
        className="border-border bg-muted/10 flex items-start gap-2 rounded-lg border px-3 py-2 text-sm tabular-nums"
      >
        <Info className="text-primary mt-0.5 size-4 shrink-0" />
        <span>
          <span className="font-semibold">Bracket preview: </span>
          {bracketPreviewText(bracketType, parsed)}
        </span>
      </p>
      {advisory ? (
        <p className="text-muted-foreground text-xs">
          Round robins over 16 players run long. Pool play or a knockout keeps
          the day shorter.
        </p>
      ) : null}
    </div>
  );
};
