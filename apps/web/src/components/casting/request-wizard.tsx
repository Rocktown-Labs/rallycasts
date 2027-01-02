import { cn } from "@rallycaststv/ui/lib/utils";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  ArrowLeft,
  ChevronDown,
  MapPin,
  Minus,
  Plus,
  Search,
} from "lucide-react";
import { useDeferredValue, useEffect, useState } from "react";
import { toast } from "sonner";

import {
  CASTER_HOURLY_CENTS,
  formatMoney,
  isInsideVenue,
  TOURNAMENT_BLOCK_CENTS,
} from "@/lib/active-mode";
import type { CasterPackage } from "@/lib/active-mode";
import {
  adjustLength,
  CastingApiError,
  DEFAULT_TIP_SHARE,
  defaultLaterSlot,
  isValidTipCents,
  LATER_DAYS_AHEAD,
  laterDayChips,
  lengthHours,
  lengthPriceCents,
  lengthSub,
  lengthTitle,
  MAX_TIP_CENTS,
  parseLocalDateTime,
  suggestedTipCents,
  TIP_SHARES,
  toDateInputValue,
  validateLaterSlot,
  venueSearchQuery,
} from "@/lib/casting-orders";
import type { CastingMode, LengthSelection } from "@/lib/casting-orders";
import { useActiveMode } from "@/lib/hooks/use-active-mode";
import {
  useCreateCastingJob,
  usePayCastingJob,
} from "@/lib/hooks/use-casting-jobs";
import { formatDateAndTime } from "@/lib/time-format";

interface VenueOption {
  city?: string | null;
  id: string;
  name: string;
  state?: string | null;
}

const useVenueSearch = (query: string) => {
  const trimmed = query.trim();
  return useQuery({
    enabled: trimmed.length >= 2,
    queryFn: async () => {
      const result = await venueSearchQuery(trimmed);
      return result.venues;
    },
    queryKey: ["venues", "search", trimmed.toLowerCase()],
    staleTime: 60_000,
  });
};

const venueLine = (venue: VenueOption) =>
  [venue.city, venue.state].filter(Boolean).join(", ");

const stepCopy: Record<1 | 2, string> = {
  1: "Step 1 of 2 · Where and what",
  2: "Step 2 of 2 · When",
};

function StepDots({ step }: { step: 1 | 2 }) {
  return (
    <div
      aria-hidden
      className="mt-3 grid grid-cols-2 gap-1.5"
      data-testid="wizard-progress"
    >
      {[1, 2].map((dot) => (
        <span
          className={cn(
            "h-1 rounded-full",
            dot <= step ? "bg-primary" : "bg-muted"
          )}
          key={dot}
        />
      ))}
    </div>
  );
}

function ChoiceCard({
  description,
  disabled,
  label,
  onSelect,
  selected,
}: {
  description?: string;
  disabled?: boolean;
  label: string;
  onSelect: () => void;
  selected: boolean;
}) {
  return (
    <button
      aria-pressed={selected}
      className={cn(
        "flex min-h-20 flex-col items-center justify-center rounded-lg border px-3 py-3 text-center transition-colors disabled:cursor-not-allowed disabled:opacity-40",
        selected
          ? "border-primary bg-primary text-primary-foreground"
          : "border-border bg-card hover:bg-muted"
      )}
      disabled={disabled}
      onClick={onSelect}
      type="button"
    >
      <span className="text-base font-semibold">{label}</span>
      {description ? (
        <span
          className={cn(
            "mt-1 text-xs",
            selected ? "text-primary-foreground/80" : "text-muted-foreground"
          )}
        >
          {description}
        </span>
      ) : null}
    </button>
  );
}

export // oxlint-disable-next-line complexity -- Two-step wizard with venue search, scheduling, length, tip and notes state.
function RequestWizard() {
  const navigate = useNavigate();
  const mode = useActiveMode();
  const here = isInsideVenue(mode.data) ? mode.data : null;

  const [step, setStep] = useState<1 | 2>(1);
  const [customVenue, setCustomVenue] = useState<VenueOption | null>(null);
  const [changingVenue, setChangingVenue] = useState(false);
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const search = useVenueSearch(deferredQuery);

  const autoVenue: VenueOption | null = here
    ? { city: here.venue.city, id: here.venue.id, name: here.venue.name }
    : null;
  const venue = customVenue ?? autoVenue;
  const showSearch = changingVenue || !autoVenue;

  const [court, setCourt] = useState("");
  const [courtNotSure, setCourtNotSure] = useState(false);
  const [wanted, setWanted] = useState<CastingMode>("record");

  const [whenChoice, setWhenChoice] = useState<"asap" | "later">("asap");
  const when: "asap" | "later" =
    here && whenChoice === "asap" ? "asap" : "later";
  const initialSlot = defaultLaterSlot();
  const [laterDate, setLaterDate] = useState(initialSlot.date);
  const [laterTime, setLaterTime] = useState(initialSlot.time);

  const [length, setLength] = useState<LengthSelection>({
    count: 1,
    package: "hourly",
  });
  const [tipShare, setTipShare] = useState<number | "other">(DEFAULT_TIP_SHARE);
  const [otherTip, setOtherTip] = useState("");

  const [notesOpen, setNotesOpen] = useState(false);
  const [notes, setNotes] = useState("");

  const create = useCreateCastingJob();
  const pay = usePayCastingJob();
  const busy = create.isPending || pay.isPending;

  const hours = lengthHours(length);
  const baseCents = lengthPriceCents(length);
  const tipOptions = TIP_SHARES.map((share) => ({
    cents: suggestedTipCents(baseCents, share),
    share,
  }));
  const rawTipCents =
    tipShare === "other"
      ? Math.round(Number(otherTip.trim() || 0) * 100)
      : suggestedTipCents(baseCents, tipShare);
  const tipCents = isValidTipCents(rawTipCents) ? rawTipCents : 0;
  const otherTipError =
    tipShare === "other" &&
    (otherTip.trim().length === 0 ||
      !Number.isFinite(rawTipCents) ||
      !isValidTipCents(rawTipCents));
  const totalCents = baseCents + tipCents;

  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const refreshNow = () => setNow(new Date());
  const laterError =
    when === "later" ? validateLaterSlot(laterDate, laterTime, now) : null;
  const slot = parseLocalDateTime(laterDate, laterTime);
  const courtLabel = courtNotSure ? "Not sure" : court.trim();
  const courtText =
    courtLabel && courtLabel !== "Not sure"
      ? `Court ${courtLabel}`
      : "Court not sure";

  const selectVenue = (next: VenueOption) => {
    setCustomVenue(next);
    setChangingVenue(false);
    setQuery("");
  };

  const goToStep2 = () => {
    if (!venue) {
      toast.error("Pick a park first.");
      return;
    }
    refreshNow();
    setStep(2);
  };

  const submit = async () => {
    if (!venue) {
      toast.error("Pick a park first.");
      return;
    }
    if (otherTipError) {
      toast.error(`Enter a tip from $0 to ${formatMoney(MAX_TIP_CENTS)}.`);
      return;
    }
    const currentNow = new Date();
    const currentLaterError =
      when === "later"
        ? validateLaterSlot(laterDate, laterTime, currentNow)
        : null;
    const currentSlot =
      when === "later" ? parseLocalDateTime(laterDate, laterTime) : null;
    if (when === "later" && (currentLaterError || !currentSlot)) {
      setNow(currentNow);
      toast.error(currentLaterError ?? "Pick a valid day and time.");
      return;
    }
    const startsAt = when === "later" && currentSlot ? currentSlot : currentNow;
    try {
      const created = await create.mutateAsync({
        courtLabel: courtLabel || undefined,
        mode: wanted,
        notes: notes.trim() || undefined,
        package: length.package,
        priceCents: totalCents,
        requestedHours: hours,
        startsAt,
        venueId: venue.id,
      });
      const { job } = created;
      if (job.paymentStatus !== "paid") {
        try {
          const payment = await pay.mutateAsync(job.id);
          if (payment.url) {
            window.location.assign(payment.url);
            return;
          }
        } catch (error) {
          // Already paid on a retry: the ticket is the right place to be.
          if (!(error instanceof CastingApiError && error.status === 409)) {
            throw error;
          }
        }
      }
      toast.success("Request sent to casters nearby");
      await navigate({ params: { id: job.id }, to: "/u/casts/$id" });
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Could not place the order."
      );
    }
  };

  const today = toDateInputValue(now);
  const maxDate = toDateInputValue(
    new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() + LATER_DAYS_AHEAD
    )
  );
  const chips = laterDayChips(now);
  let summaryWhen = `${laterDate} ${laterTime}`;
  if (when === "asap") {
    summaryWhen = "ASAP";
  } else if (slot) {
    summaryWhen = formatDateAndTime(slot, { weekday: true });
  }

  return (
    <main className="mx-auto max-w-lg pb-4">
      <header>
        <div className="flex items-start gap-3">
          {step === 1 ? (
            <Link
              aria-label="Close"
              className="border-border bg-card hover:bg-muted flex size-10 shrink-0 items-center justify-center rounded-full border"
              to="/"
            >
              <span aria-hidden className="text-lg leading-none">
                ×
              </span>
            </Link>
          ) : (
            <button
              aria-label="Back"
              className="border-border bg-card hover:bg-muted flex size-10 shrink-0 items-center justify-center rounded-full border"
              onClick={() => {
                refreshNow();
                setStep(1);
              }}
              type="button"
            >
              <ArrowLeft className="size-4" />
            </button>
          )}
          <div className="min-w-0">
            <h1 className="text-2xl leading-tight font-bold">Get recorded</h1>
            <p className="text-muted-foreground mt-0.5 text-sm">
              {stepCopy[step]}
            </p>
          </div>
        </div>
        <StepDots step={step} />
      </header>

      {step === 1 ? (
        <section className="mt-5 space-y-5">
          {venue && !showSearch ? (
            <div
              className="border-border bg-card flex items-center gap-3 rounded-xl border p-3.5"
              data-testid="auto-venue"
            >
              <span className="bg-primary/15 text-primary flex size-10 shrink-0 items-center justify-center rounded-lg">
                <MapPin className="size-5" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold">{venue.name}</p>
                {customVenue ? (
                  <p className="text-muted-foreground truncate text-xs">
                    {venueLine(venue) || "Selected park"}
                  </p>
                ) : (
                  <p className="text-primary flex items-center gap-1.5 text-xs font-medium">
                    <span className="bg-primary size-2 rounded-full" />
                    You&apos;re here
                  </p>
                )}
              </div>
              <button
                className="text-primary px-2 py-1 text-sm font-semibold"
                onClick={() => {
                  setChangingVenue(true);
                  setQuery("");
                }}
                type="button"
              >
                Change
              </button>
            </div>
          ) : null}

          {showSearch ? (
            <div className="space-y-2" data-testid="venue-search">
              <label
                className="text-muted-foreground text-xs font-semibold tracking-wide uppercase"
                htmlFor="venue-search-input"
              >
                Where are you playing?
              </label>
              <div className="relative">
                <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2" />
                <input
                  autoFocus
                  className="border-border bg-card focus-visible:border-primary h-11 w-full rounded-lg border pr-3 pl-9 text-sm outline-none"
                  id="venue-search-input"
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search parks and courts"
                  type="search"
                  value={query}
                />
              </div>
              {deferredQuery.trim().length < 2 ? (
                <p className="text-muted-foreground text-xs">
                  Type at least two letters to search.
                </p>
              ) : null}
              {search.isFetching ? (
                <p className="text-muted-foreground text-xs">Searching…</p>
              ) : null}
              {search.data && search.data.length > 0 ? (
                <ul className="border-border bg-card divide-border divide-y overflow-hidden rounded-xl border">
                  {search.data.map((result) => (
                    <li key={result.id}>
                      <button
                        className="hover:bg-muted flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left"
                        onClick={() =>
                          selectVenue({
                            city: result.city,
                            id: result.id,
                            name: result.name,
                            state: result.state,
                          })
                        }
                        type="button"
                      >
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-semibold">
                            {result.name}
                          </span>
                          <span className="text-muted-foreground block truncate text-xs">
                            {venueLine(result) || "Nearby"}
                          </span>
                        </span>
                        <ChevronDown className="text-muted-foreground size-4 shrink-0 -rotate-90" />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
              {search.data && search.data.length === 0 ? (
                <p className="text-muted-foreground text-xs">
                  No parks match that search.
                </p>
              ) : null}
              {autoVenue && changingVenue ? (
                <button
                  className="text-primary text-xs font-semibold hover:underline"
                  onClick={() => {
                    setCustomVenue(null);
                    setChangingVenue(false);
                    setQuery("");
                  }}
                  type="button"
                >
                  Use {autoVenue.name}
                </button>
              ) : null}
            </div>
          ) : null}

          <div>
            <p className="text-muted-foreground text-xs font-semibold tracking-wide uppercase">
              Court number
            </p>
            <div className="mt-2 flex gap-2">
              <input
                aria-label="Court number"
                className={cn(
                  "border-border bg-card focus-visible:border-primary h-14 min-w-0 flex-1 rounded-lg border px-4 text-2xl font-semibold outline-none",
                  courtNotSure && "text-muted-foreground"
                )}
                inputMode="numeric"
                maxLength={3}
                onChange={(event) => {
                  const digits = event.target.value.replaceAll(/\D/gu, "");
                  setCourt(digits);
                  setCourtNotSure(false);
                }}
                placeholder={courtNotSure ? "Not sure" : "3"}
                value={court}
              />
              <button
                aria-pressed={courtNotSure}
                className={cn(
                  "border-border bg-card hover:bg-muted h-14 min-w-28 rounded-lg border px-4 text-sm font-semibold",
                  courtNotSure &&
                    "border-primary bg-primary text-primary-foreground hover:bg-primary"
                )}
                onClick={() => {
                  setCourtNotSure(true);
                  setCourt("");
                }}
                type="button"
              >
                Not sure
              </button>
            </div>
            <p className="text-muted-foreground mt-2 text-xs">
              Your caster will look for you here. You can change it later.
            </p>
          </div>

          <div>
            <p className="text-muted-foreground text-xs font-semibold tracking-wide uppercase">
              What do you want?
            </p>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <ChoiceCard
                label="Record it"
                onSelect={() => {
                  refreshNow();
                  setWanted("record");
                }}
                selected={wanted === "record"}
              />
              <ChoiceCard
                label="Live stream"
                onSelect={() => {
                  refreshNow();
                  setWanted("live");
                }}
                selected={wanted === "live"}
              />
            </div>
          </div>

          <button
            className="bg-primary text-primary-foreground hover:bg-primary/90 h-12 w-full rounded-lg text-sm font-semibold disabled:opacity-50"
            disabled={!venue}
            onClick={goToStep2}
            type="button"
          >
            Next
          </button>
        </section>
      ) : (
        <section className="mt-5 space-y-5">
          <div>
            <div className="grid grid-cols-2 gap-2">
              <ChoiceCard
                description="Usually here in 15 min"
                disabled={!here}
                label="ASAP"
                onSelect={() => {
                  refreshNow();
                  setWhenChoice("asap");
                }}
                selected={when === "asap"}
              />
              <ChoiceCard
                description="Pick a day and time"
                label="Later"
                onSelect={() => {
                  refreshNow();
                  setWhenChoice("later");
                }}
                selected={when === "later"}
              />
            </div>
            {here ? null : (
              <p className="text-muted-foreground mt-2 text-xs">
                ASAP is available once you&apos;re at the park. You can book a
                caster for later now.
              </p>
            )}
            {when === "later" ? (
              <div className="mt-3 space-y-2" data-testid="later-picker">
                <div className="flex gap-1.5">
                  {chips.map((chip) => (
                    <button
                      aria-pressed={laterDate === chip.date}
                      className={cn(
                        "h-9 flex-1 rounded-full border px-2 text-xs font-semibold",
                        laterDate === chip.date
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-border bg-card text-muted-foreground"
                      )}
                      key={chip.key}
                      onClick={() => setLaterDate(chip.date)}
                      type="button"
                    >
                      {chip.label}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <label className="text-muted-foreground text-[11px] font-semibold uppercase">
                    Day
                    <input
                      className="border-border bg-card text-foreground focus-visible:border-primary mt-1 h-11 w-full rounded-lg border px-3 text-sm font-normal outline-none"
                      max={maxDate}
                      min={today}
                      onChange={(event) => setLaterDate(event.target.value)}
                      type="date"
                      value={laterDate}
                    />
                  </label>
                  <label className="text-muted-foreground text-[11px] font-semibold uppercase">
                    Time
                    <input
                      className="border-border bg-card text-foreground focus-visible:border-primary mt-1 h-11 w-full rounded-lg border px-3 text-sm font-normal outline-none"
                      onChange={(event) => setLaterTime(event.target.value)}
                      max="22:59"
                      min="06:00"
                      type="time"
                      value={laterTime}
                    />
                  </label>
                </div>
                {laterError ? (
                  <p className="text-destructive text-xs" role="alert">
                    {laterError}
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>

          <div>
            <p className="text-muted-foreground text-xs font-semibold tracking-wide uppercase">
              How long?
            </p>
            <div className="border-border bg-card mt-2 grid grid-cols-2 gap-1 rounded-xl border p-1">
              {(
                [
                  { key: "hourly", label: "By the hour" },
                  { key: "tournament", label: "Tournament" },
                ] as { key: CasterPackage; label: string }[]
              ).map((option) => (
                <button
                  aria-pressed={length.package === option.key}
                  className={cn(
                    "h-10 rounded-lg text-sm font-semibold transition-colors",
                    length.package === option.key
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:bg-muted"
                  )}
                  key={option.key}
                  onClick={() => setLength({ count: 1, package: option.key })}
                  type="button"
                >
                  {option.label}
                </button>
              ))}
            </div>
            <div className="border-border bg-card mt-2 flex items-center justify-between gap-3 rounded-xl border px-3 py-3">
              <button
                aria-label="Less time"
                className="text-primary hover:bg-muted flex size-10 items-center justify-center rounded-lg disabled:opacity-30"
                disabled={length.count <= 1}
                onClick={() => setLength((value) => adjustLength(value, -1))}
                type="button"
              >
                <Minus className="size-5" />
              </button>
              <div className="min-w-0 flex-1 text-center">
                <p className="text-base font-semibold">{lengthTitle(length)}</p>
                <p className="text-muted-foreground truncate text-xs">
                  {lengthSub(length)}
                </p>
              </div>
              <button
                aria-label="More time"
                className="text-primary hover:bg-muted flex size-10 items-center justify-center rounded-lg disabled:opacity-30"
                disabled={
                  length.count >= (length.package === "tournament" ? 3 : 8)
                }
                onClick={() => setLength((value) => adjustLength(value, 1))}
                type="button"
              >
                <Plus className="size-5" />
              </button>
            </div>
            <p className="text-muted-foreground mt-2 text-xs">
              {length.package === "tournament"
                ? `${formatMoney(TOURNAMENT_BLOCK_CENTS)} for a 4-hour block · running long? Your caster can add a block on site, you approve it.`
                : `${formatMoney(CASTER_HOURLY_CENTS)} an hour · running long? Your caster can add an hour on site, you approve it.`}
            </p>
          </div>

          <div>
            <p className="text-muted-foreground text-xs font-semibold tracking-wide uppercase">
              Tip
            </p>
            <div className="mt-2 grid grid-cols-4 gap-1.5">
              {tipOptions.map((option) => (
                <button
                  aria-pressed={tipShare === option.share}
                  className={cn(
                    "flex min-h-14 flex-col items-center justify-center rounded-lg border px-1 py-2",
                    tipShare === option.share
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-card hover:bg-muted"
                  )}
                  key={option.share}
                  onClick={() => setTipShare(option.share)}
                  type="button"
                >
                  <span className="text-sm font-semibold">{option.share}%</span>
                  <span
                    className={cn(
                      "text-[11px]",
                      tipShare === option.share
                        ? "text-primary-foreground/80"
                        : "text-muted-foreground"
                    )}
                  >
                    {formatMoney(option.cents)}
                  </span>
                </button>
              ))}
              <button
                aria-pressed={tipShare === "other"}
                className={cn(
                  "flex min-h-14 flex-col items-center justify-center rounded-lg border px-1 py-2 text-sm font-semibold",
                  tipShare === "other"
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-card hover:bg-muted"
                )}
                onClick={() => setTipShare("other")}
                type="button"
              >
                Other
              </button>
            </div>
            {tipShare === "other" ? (
              <label className="mt-2 flex items-center gap-2 text-sm">
                <span className="text-muted-foreground">Tip</span>
                <span className="border-border bg-card focus-within:border-primary flex h-10 flex-1 items-center rounded-lg border px-3">
                  <span className="text-muted-foreground">$</span>
                  <input
                    aria-label="Custom tip in dollars"
                    className="h-full w-full bg-transparent px-1 outline-none"
                    inputMode="decimal"
                    onChange={(event) => setOtherTip(event.target.value)}
                    placeholder="0"
                    value={otherTip}
                  />
                </span>
              </label>
            ) : null}
            {otherTipError ? (
              <p className="text-destructive mt-1 text-xs" role="alert">
                Enter a tip from $0 to {formatMoney(MAX_TIP_CENTS)}.
              </p>
            ) : null}
          </div>

          <div className="border-border bg-card flex items-center justify-between gap-3 rounded-xl border p-4">
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold">
                {courtText} · {wanted === "live" ? "Live stream" : "Record it"}{" "}
                · {summaryWhen}
              </p>
              <p className="text-muted-foreground mt-0.5 truncate text-xs">
                {venue?.name ?? "Pick a park"} · {lengthTitle(length)} ·{" "}
                {formatMoney(baseCents)} + {formatMoney(tipCents)} tip
              </p>
            </div>
            <p className="shrink-0 text-2xl font-bold tabular-nums">
              {formatMoney(totalCents)}
            </p>
          </div>

          <div>
            <button
              aria-expanded={notesOpen}
              className="text-muted-foreground flex w-full items-center justify-between py-1 text-xs font-semibold"
              onClick={() => setNotesOpen((open) => !open)}
              type="button"
            >
              Add notes for your caster
              <ChevronDown
                className={cn(
                  "size-4 transition-transform",
                  notesOpen && "rotate-180"
                )}
              />
            </button>
            {notesOpen ? (
              <textarea
                className="border-border bg-card focus-visible:border-primary mt-2 min-h-24 w-full resize-y rounded-lg border p-3 text-sm outline-none"
                maxLength={1000}
                onChange={(event) => setNotes(event.target.value)}
                placeholder="Which court, what you're wearing, or anything else."
                value={notes}
              />
            ) : null}
          </div>

          <div className="border-border bg-background/95 sticky bottom-0 -mx-4 mt-6 border-t px-4 pt-3 pb-2">
            <button
              className="bg-primary text-primary-foreground hover:bg-primary/90 flex h-12 w-full items-center justify-center gap-2 rounded-lg text-base font-semibold disabled:opacity-50"
              disabled={
                busy ||
                otherTipError ||
                (when === "later" && Boolean(laterError))
              }
              onClick={() => void submit()}
              type="button"
            >
              {busy ? "Placing order…" : `Pay ${formatMoney(totalCents)}`}
            </button>
            <p className="text-muted-foreground mt-2 text-center text-[11px]">
              {when === "asap"
                ? "Held until your video arrives · stay at the park until your caster arrives"
                : "Your caster is dispatched when you arrive at the park"}
            </p>
          </div>
        </section>
      )}
    </main>
  );
}
