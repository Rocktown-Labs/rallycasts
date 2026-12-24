import { PLATFORM_FEE_PERCENT_LABEL } from "@rallycaststv/env/platform-fees";
import { Button } from "@rallycaststv/ui/components/button";
import { Input } from "@rallycaststv/ui/components/input";
import {
  CalendarDays,
  Check,
  GraduationCap,
  Trophy,
  Users,
  X,
  Zap,
} from "lucide-react";
import type { ReactNode } from "react";
import { useRef } from "react";

import { toLocalInputValue } from "@/lib/datetime";
import type {
  FeeBreakdown,
  StartPreset,
  StartPresetId,
  WizardBracketType,
  WizardEventType,
  WizardPreset,
  WizardStep,
} from "@/lib/event-wizard";
import {
  bracketSummary,
  DEFAULT_CAPACITY,
  bracketTypeLabels,
  eventTypeLabels,
  formatCents,
  wizardPresets,
} from "@/lib/event-wizard";

import {
  RoundRobinDiagram,
  SingleEliminationDiagram,
} from "./bracket-diagrams";

const eventTypeChoices: {
  description: string;
  icon: typeof Trophy;
  value: WizardEventType;
}[] = [
  {
    description:
      "Bracketed play with seeds, court queues, and a live match desk.",
    icon: Trophy,
    value: "tournament",
  },
  {
    description: "Multi-week recurring play with standings over a season.",
    icon: CalendarDays,
    value: "league",
  },
  {
    description: "Casual drop-in mixer and rotating games, no bracket needed.",
    icon: Users,
    value: "open_play",
  },
  {
    description: "Coached sessions, focused drills, and skills training.",
    icon: GraduationCap,
    value: "clinic",
  },
];

const bracketChoices: {
  description: string;
  tag: string;
  value: WizardBracketType;
}[] = [
  {
    description:
      "Seeded knockout. Top seeds get byes; lose once and you're out.",
    tag: "Fastest finish",
    value: "single_elimination",
  },
  {
    description: "Everyone plays everyone; standings decide the winner.",
    tag: "Guaranteed games",
    value: "round_robin",
  },
];

const stepMeta: { hint: string; title: string }[] = [
  { hint: "Event mode or 1-click preset", title: "Type & Format" },
  { hint: "Title, host, date & venue", title: "Name, When & Where" },
  { hint: "Capacity, fee, courts & publish", title: "Courts & Launch" },
];

const pillClass = (active: boolean) =>
  `h-10 cursor-pointer rounded-lg border px-3 text-sm font-medium transition-colors ${
    active
      ? "border-primary bg-primary/10 text-primary"
      : "border-border bg-muted/10 hover:border-primary/40"
  }`;

export const SectionTitle = ({
  aside,
  children,
}: {
  aside?: ReactNode;
  children: ReactNode;
}) => (
  <div className="flex flex-wrap items-baseline justify-between gap-2">
    <h2 className="text-base font-semibold">{children}</h2>
    {aside ? (
      <span className="text-muted-foreground text-xs">{aside}</span>
    ) : null}
  </div>
);

const ChoiceCard = ({
  active,
  children,
  label,
  onSelect,
}: {
  active: boolean;
  children: ReactNode;
  label: string;
  onSelect: () => void;
}) => (
  <button
    aria-label={label}
    aria-pressed={active}
    className={`relative flex cursor-pointer flex-col gap-2 rounded-xl border p-4 text-left transition-colors active:scale-[0.99] ${
      active
        ? "border-primary bg-primary/10"
        : "border-border bg-muted/10 hover:border-primary/40"
    }`}
    onClick={onSelect}
    type="button"
  >
    <span
      aria-hidden="true"
      className={`absolute top-4 right-4 flex size-4 items-center justify-center rounded-full border ${
        active ? "border-primary bg-primary" : "border-border"
      }`}
    >
      {active ? (
        <span className="bg-primary-foreground size-1.5 rounded-full" />
      ) : null}
    </span>
    {children}
  </button>
);

const stepSummary = (
  number: WizardStep,
  props: Pick<
    WizardStepperProps,
    "bracketType" | "eventType" | "name" | "startsLabel"
  >
) => {
  if (number === 1) {
    return props.eventType === "tournament"
      ? `${eventTypeLabels[props.eventType]} · ${bracketTypeLabels[props.bracketType]}`
      : eventTypeLabels[props.eventType];
  }
  return [props.name.trim(), props.startsLabel].filter(Boolean).join(" · ");
};

interface WizardStepperProps {
  bracketType: WizardBracketType;
  eventType: WizardEventType;
  furthestStep: WizardStep;
  name: string;
  onGoTo: (step: WizardStep) => void;
  startsLabel: string | null;
  step: WizardStep;
}

/** Three-step header. Completed or visited steps are clickable. */
export const WizardStepper = (props: WizardStepperProps) => {
  const { furthestStep, onGoTo, step } = props;
  return (
    <ol className="border-border bg-card grid grid-cols-3 gap-2 rounded-xl border p-2 sm:p-3">
      {stepMeta.map((meta, index) => {
        const number = (index + 1) as WizardStep;
        const done = number < step;
        const current = number === step;
        const reachable = number <= furthestStep && !current;
        return (
          <li key={meta.title}>
            <button
              aria-current={current ? "step" : undefined}
              className="enabled:hover:bg-muted/20 flex w-full items-center gap-3 rounded-lg p-2 text-left enabled:cursor-pointer disabled:cursor-default"
              disabled={!reachable}
              onClick={() => onGoTo(number)}
              type="button"
            >
              <span
                className={`flex size-8 shrink-0 items-center justify-center rounded-full border text-sm font-semibold ${
                  done || current
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border text-muted-foreground"
                }`}
              >
                {done ? <Check className="size-4" /> : number}
              </span>
              <span className="hidden min-w-0 sm:block">
                <span className="block truncate text-sm font-semibold">
                  {meta.title}
                </span>
                <span
                  className={`block truncate text-xs ${done ? "text-primary" : "text-muted-foreground"}`}
                >
                  {done ? stepSummary(number, props) : meta.hint}
                </span>
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
};

export const PresetPill = ({
  onChange,
  preset,
}: {
  onChange: () => void;
  preset: WizardPreset;
}) => (
  <div className="border-primary/40 bg-primary/10 flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-sm">
    <Zap className="text-primary size-4" />
    <span>
      Applied <span className="font-semibold">{preset.label}</span> preset
    </span>
    <button
      className="text-primary ml-auto cursor-pointer text-sm font-semibold hover:underline"
      onClick={onChange}
      type="button"
    >
      Change format
    </button>
  </div>
);

interface TypeAndFormatStepProps {
  bracketType: WizardBracketType;
  capacity: number | null;
  eventType: WizardEventType;
  onBracketType: (value: WizardBracketType) => void;
  onEventType: (value: WizardEventType) => void;
  onPreset: (preset: WizardPreset) => void;
}

/** Step 1: templates strip, event mode cards, bracket format cards. */
export const TypeAndFormatStep = ({
  bracketType,
  capacity,
  eventType,
  onBracketType,
  onEventType,
  onPreset,
}: TypeAndFormatStepProps) => {
  const players = capacity ?? DEFAULT_CAPACITY;
  return (
    <div className="grid gap-6">
      <section className="grid gap-3">
        <SectionTitle aside="Prefills smart defaults · editable on every step">
          <span className="flex items-center gap-2">
            <Zap className="text-primary size-4" /> Quick-start templates
          </span>
        </SectionTitle>
        <div className="grid gap-2 sm:grid-cols-3">
          {wizardPresets.map((preset, index) => (
            <button
              className="border-border bg-muted/10 hover:border-primary cursor-pointer rounded-xl border p-3 text-left transition-colors active:scale-[0.98]"
              key={preset.id}
              onClick={() => onPreset(preset)}
              type="button"
            >
              <span className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold">{preset.label}</span>
                {index === 0 ? (
                  <span className="bg-primary/10 text-primary rounded px-1.5 py-0.5 text-[10px] font-semibold tracking-wide uppercase">
                    Popular
                  </span>
                ) : null}
              </span>
              <span className="text-muted-foreground mt-1 block font-mono text-xs">
                {preset.description}
              </span>
            </button>
          ))}
        </div>
      </section>

      <section className="border-border grid gap-3 border-t pt-6">
        <SectionTitle aside="All four are live today">
          1. What are you hosting?
        </SectionTitle>
        <fieldset
          aria-label="Event type"
          className="grid min-w-0 gap-3 sm:grid-cols-2"
        >
          {eventTypeChoices.map(({ description, icon: Icon, value }) => {
            const active = eventType === value;
            return (
              <ChoiceCard
                active={active}
                key={value}
                label={eventTypeLabels[value]}
                onSelect={() => onEventType(value)}
              >
                <span className="flex items-start gap-3 pr-6">
                  <span
                    className={`flex size-10 shrink-0 items-center justify-center rounded-lg border ${
                      active
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border text-muted-foreground"
                    }`}
                  >
                    <Icon className="size-5" />
                  </span>
                  <span>
                    <span className="block text-base font-semibold">
                      {eventTypeLabels[value]}
                    </span>
                    <span className="text-muted-foreground mt-0.5 block text-sm">
                      {description}
                    </span>
                  </span>
                </span>
              </ChoiceCard>
            );
          })}
        </fieldset>
      </section>

      {eventType === "tournament" ? (
        <section className="grid gap-3">
          <SectionTitle aside="Switch anytime before the bracket locks">
            2. Choose bracket format
          </SectionTitle>
          <fieldset
            aria-label="Bracket format"
            className="grid min-w-0 gap-3 sm:grid-cols-2"
          >
            {bracketChoices.map(({ description, tag, value }) => {
              const active = bracketType === value;
              return (
                <ChoiceCard
                  active={active}
                  key={value}
                  label={bracketTypeLabels[value]}
                  onSelect={() => onBracketType(value)}
                >
                  <span className="border-border bg-background block rounded-lg border p-2">
                    {value === "single_elimination" ? (
                      <SingleEliminationDiagram active={active} />
                    ) : (
                      <RoundRobinDiagram active={active} />
                    )}
                  </span>
                  <span className="block pr-6 text-base font-semibold">
                    {bracketTypeLabels[value]}
                  </span>
                  <span className="text-muted-foreground block text-sm">
                    {description}
                  </span>
                  <span className="flex flex-wrap gap-2 font-mono text-[11px]">
                    <span
                      className={`rounded border px-1.5 py-0.5 ${active ? "border-primary text-primary" : "border-border"}`}
                    >
                      {tag}
                    </span>
                    <span className="border-border rounded border px-1.5 py-0.5 tabular-nums">
                      {bracketSummary(value, players)} / {players}P
                    </span>
                  </span>
                </ChoiceCard>
              );
            })}
          </fieldset>
        </section>
      ) : null}
    </div>
  );
};

const splitLocal = (value: string) => {
  const [date = "", time = ""] = value.split("T");
  return { date, time };
};

interface StartPickerProps {
  endsAt: string;
  minStartsAt: string | undefined;
  onEndsAtChange: (value: string) => void;
  onShowEndTimeChange: (show: boolean) => void;
  onStartChange: (value: string, preset: StartPresetId) => void;
  presets: StartPreset[];
  showEndTime: boolean;
  startPreset: StartPresetId;
  startsAt: string;
}

/** Step 2 "When": date pills, local date + time inputs, optional end. */
export const StartPicker = ({
  endsAt,
  minStartsAt,
  onEndsAtChange,
  onShowEndTimeChange,
  onStartChange,
  presets,
  showEndTime,
  startPreset,
  startsAt,
}: StartPickerProps) => {
  const { date, time } = splitLocal(startsAt);
  const dateRef = useRef<HTMLInputElement>(null);
  return (
    <section className="grid gap-3">
      <SectionTitle>When</SectionTitle>
      <fieldset
        aria-label="Start date"
        className="flex min-w-0 flex-wrap gap-2"
      >
        {presets.map((preset) => (
          <button
            aria-pressed={startPreset === preset.id}
            className={pillClass(startPreset === preset.id)}
            key={preset.id}
            onClick={() =>
              onStartChange(
                toLocalInputValue(preset.date.toISOString()),
                preset.id
              )
            }
            type="button"
          >
            {preset.label}
          </button>
        ))}
        <button
          aria-pressed={startPreset === "custom"}
          className={pillClass(startPreset === "custom")}
          onClick={() => {
            onStartChange(startsAt, "custom");
            dateRef.current?.focus();
          }}
          type="button"
        >
          Custom
        </button>
      </fieldset>
      <div className="grid grid-cols-2 gap-2 sm:max-w-md">
        <label
          className="grid gap-1 text-xs font-medium"
          htmlFor="wizard-start-date"
        >
          Date
          <Input
            className="h-11 rounded-lg text-base md:text-sm"
            id="wizard-start-date"
            ref={dateRef}
            min={minStartsAt?.split("T")[0]}
            onChange={(event) =>
              onStartChange(
                `${event.target.value}T${time || "09:00"}`,
                "custom"
              )
            }
            type="date"
            value={date}
          />
        </label>
        <label
          className="grid gap-1 text-xs font-medium"
          htmlFor="wizard-start-time"
        >
          Start time
          <Input
            className="h-11 rounded-lg text-base md:text-sm"
            id="wizard-start-time"
            onChange={(event) =>
              onStartChange(`${date}T${event.target.value}`, "custom")
            }
            type="time"
            value={time}
          />
        </label>
      </div>
      {showEndTime ? (
        <div className="flex items-end gap-2 sm:max-w-md">
          <label
            className="grid flex-1 gap-1 text-xs font-medium"
            htmlFor="wizard-ends"
          >
            Ends
            <Input
              className="h-11 rounded-lg text-base md:text-sm"
              id="wizard-ends"
              min={startsAt || minStartsAt}
              onChange={(event) => onEndsAtChange(event.target.value)}
              type="datetime-local"
              value={endsAt}
            />
          </label>
          <Button
            aria-label="Remove end time"
            className="h-11"
            onClick={() => {
              onShowEndTimeChange(false);
              onEndsAtChange("");
            }}
            type="button"
            variant="outline"
          >
            <X className="size-4" />
          </Button>
        </div>
      ) : (
        <button
          className="text-primary w-fit cursor-pointer text-sm font-semibold hover:underline"
          onClick={() => onShowEndTimeChange(true)}
          type="button"
        >
          + Add end time
        </button>
      )}
    </section>
  );
};

interface FeeSectionProps {
  entryFee: string;
  feeMode: "free" | "paid";
  fees: FeeBreakdown;
  onEntryFeeChange: (value: string) => void;
  onFeeModeChange: (mode: "free" | "paid") => void;
  parsedFeeCents: number | null;
}

const FeeMath = ({
  fees,
  parsedFeeCents,
}: Pick<FeeSectionProps, "fees" | "parsedFeeCents">) => {
  if (parsedFeeCents === null || parsedFeeCents <= 0) {
    return (
      <span className="text-destructive">
        Enter a dollar amount up to $10,000, like 25 or 25.00, or switch to
        Free.
      </span>
    );
  }
  return (
    <>
      <span className="font-semibold">
        Club keeps{" "}
        <span className="text-primary">
          {formatCents(fees.netPerPlayerCents)}
        </span>{" "}
        / player
      </span>
      <span className="text-muted-foreground block text-xs">
        {PLATFORM_FEE_PERCENT_LABEL} RallyCasts platform fee (
        {formatCents(fees.feeCents)})
        {fees.projectedNetCents === null
          ? ""
          : ` · ${formatCents(fees.projectedNetCents)} projected club net when full`}
      </span>
    </>
  );
};

/** Step 3 entry fee: Free / Paid toggle, $ input, inline platform fee math. */
export const FeeSection = ({
  entryFee,
  feeMode,
  fees,
  onEntryFeeChange,
  onFeeModeChange,
  parsedFeeCents,
}: FeeSectionProps) => (
  <section className="grid gap-3">
    <SectionTitle
      aside={`RallyCasts keeps ${PLATFORM_FEE_PERCENT_LABEL} of paid entries`}
    >
      Entry fee
    </SectionTitle>
    <div className="grid gap-3 md:grid-cols-[auto_minmax(0,10rem)_1fr] md:items-stretch">
      <fieldset
        aria-label="Entry fee type"
        className="border-border bg-card grid min-w-0 grid-cols-2 gap-1 rounded-lg border p-1"
      >
        {(["free", "paid"] as const).map((mode) => (
          <button
            aria-pressed={feeMode === mode}
            className={`h-10 cursor-pointer rounded-md px-4 text-sm font-semibold transition-colors ${
              feeMode === mode
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:text-foreground"
            }`}
            key={mode}
            onClick={() => onFeeModeChange(mode)}
            type="button"
          >
            {mode === "free" ? "Free" : "Paid entry"}
          </button>
        ))}
      </fieldset>
      {feeMode === "paid" ? (
        <>
          <label
            className="border-border bg-card focus-within:border-primary flex h-12 items-center gap-2 rounded-lg border px-3"
            htmlFor="wizard-fee"
          >
            <span className="text-muted-foreground">$</span>
            <input
              aria-invalid={parsedFeeCents === null || parsedFeeCents <= 0}
              aria-label="Entry fee in dollars"
              className="w-full bg-transparent text-base font-semibold tabular-nums outline-none"
              id="wizard-fee"
              inputMode="decimal"
              onChange={(event) => onEntryFeeChange(event.target.value)}
              value={entryFee}
            />
          </label>
          <div className="border-primary/40 bg-primary/10 rounded-lg border px-3 py-2 text-sm tabular-nums">
            <FeeMath fees={fees} parsedFeeCents={parsedFeeCents} />
          </div>
        </>
      ) : (
        <p className="text-muted-foreground self-center text-sm md:col-span-2">
          Players register for free.
        </p>
      )}
    </div>
  </section>
);
