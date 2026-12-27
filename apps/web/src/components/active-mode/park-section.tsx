import { cn } from "@rallycaststv/ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";

import {
  busyLevel,
  busyNowLabel,
  casterAvailability,
  casterNeedsPayment,
  casterOptions,
  casterStatusLabel,
  emptyPlaceNote,
  feeLabel,
  formatMoney,
  hiddenPlayersNote,
  hourLabel,
  leagueWhen,
  MATCH_MODES,
  matchupLabel,
  peakHourLabel,
} from "@/lib/active-mode";
import type {
  ActiveModeData,
  CasterPackage,
  MatchMode,
} from "@/lib/active-mode";
import type { useActiveMode } from "@/lib/hooks/use-active-mode";

import { actionClass } from "./tournament-section";

type ActiveMode = ReturnType<typeof useActiveMode>;

const LEVEL_OPACITY = [0.08, 0.3, 0.5, 0.75, 1] as const;

/**
 * Busy hours for today's weekday as 24 flat green cells, with today's hour
 * outlined. Anonymous counts only; nobody is named here.
 */
export const BusyHours = ({ busy, hour }: { busy: number[]; hour: number }) => {
  const peak = peakHourLabel(busy);
  return (
    <section className="mt-6" data-testid="busy-hours">
      <h3 className="text-sm font-bold">How busy it gets</h3>
      <p className="text-muted-foreground mt-1 text-xs">
        {busyNowLabel(busy, hour)}
        {peak ? ` · ${peak}` : ""}
      </p>
      <div
        aria-hidden
        className="mt-2 grid gap-0.5"
        style={{ gridTemplateColumns: "repeat(24, minmax(0, 1fr))" }}
      >
        {busy.map((value, index) => (
          <span
            className={cn(
              "h-6",
              index === hour && "outline-foreground outline outline-1"
            )}
            // oxlint-disable-next-line no-array-index-key -- One cell per hour.
            key={index}
            style={{
              backgroundColor: "#005c23",
              opacity: LEVEL_OPACITY[busyLevel(value)],
            }}
          />
        ))}
      </div>
      {/* Each label sits over the first of its six hourly cells. */}
      <div className="text-muted-foreground mt-1 grid grid-cols-4 text-[10px]">
        <span>{hourLabel(0)}</span>
        <span>{hourLabel(6)}</span>
        <span>{hourLabel(12)}</span>
        <span>{hourLabel(18)}</span>
      </div>
    </section>
  );
};

/** "Looking for a game" switch: shows the player by name for 45 minutes. */
export const LookingToggle = ({
  data,
  mode,
}: {
  data: ActiveModeData;
  mode: ActiveMode;
}) => {
  const [matchMode, setMatchMode] = useState<MatchMode>("doubles");
  const on = Boolean(data.viewerLookingUntil);
  const toggle = () =>
    mode.setLooking.mutate(
      { matchMode, on: !on },
      {
        onError: (error) => toast.error(error.message || "Could not update"),
        onSuccess: () =>
          toast.success(
            on
              ? "You're off the list"
              : "Players here can see you're looking for a game"
          ),
      }
    );
  return (
    <section
      className="border-border bg-card mt-4 border p-3"
      data-testid="looking-toggle"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold">
            {on ? "You're looking for a game" : "Looking for a game?"}
          </p>
          <p className="text-muted-foreground text-xs">
            {on
              ? `Until ${new Date(data.viewerLookingUntil ?? "").toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}. Players here see your name.`
              : "Players here see your name for 45 minutes."}
          </p>
        </div>
        <button
          className={actionClass(!on)}
          disabled={mode.setLooking.isPending}
          onClick={toggle}
          type="button"
        >
          {on ? "Stop" : "I'm looking"}
        </button>
      </div>
      {on ? null : (
        <div className="mt-2 flex gap-2">
          {MATCH_MODES.map((option) => (
            <button
              aria-pressed={matchMode === option.value}
              className={cn(
                "border px-3 py-1 text-xs font-semibold",
                matchMode === option.value
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border"
              )}
              key={option.value}
              onClick={() => setMatchMode(option.value)}
              type="button"
            >
              {option.label}
            </button>
          ))}
        </div>
      )}
    </section>
  );
};

export const HiddenPlayersNote = ({ data }: { data: ActiveModeData }) => {
  const note = hiddenPlayersNote(
    data.playersHereCount,
    data.playersHere.length
  );
  return note ? (
    <p className="text-muted-foreground mt-2 text-xs">{note}</p>
  ) : null;
};

/** Leagues that play here and what's coming up in the next 30 days. */
export const HereAtThisPark = ({
  data,
  onClose,
}: {
  data: ActiveModeData;
  onClose: () => void;
}) => {
  const { leagues, upcoming } = data.place;
  return (
    <section className="mt-6" data-testid="here-at-this-park">
      <h3 className="text-sm font-bold">Here at {data.venue.name}</h3>
      {leagues.length === 0 && upcoming.length === 0 ? (
        <p className="text-muted-foreground mt-2 text-xs">
          {emptyPlaceNote(Boolean(data.event))}
        </p>
      ) : null}
      {leagues.length > 0 ? (
        <ul className="mt-2">
          {leagues.map((league) => (
            <li className="border-border border-t py-2" key={league.id}>
              <Link
                className="flex items-center justify-between gap-3"
                onClick={onClose}
                params={{ id: league.id }}
                to="/leagues/$id"
              >
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold">
                    {league.name}
                  </span>
                  <span className="text-muted-foreground block text-xs">
                    League · {matchupLabel(league.matchupType)} ·{" "}
                    {leagueWhen(league.dayOfWeek, league.startTime)} ·{" "}
                    {feeLabel(league.entryFeeCents)}
                  </span>
                </span>
                <span className="shrink-0 text-xs font-semibold">
                  {league.joined ? "Joined" : "View"}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
      {upcoming.length > 0 ? (
        <>
          <p className="text-muted-foreground mt-3 text-xs font-semibold">
            Coming up
          </p>
          <ul className="mt-1">
            {upcoming.map((item) => (
              <li className="border-border border-t py-2" key={item.id}>
                <Link
                  className="flex items-center justify-between gap-3"
                  onClick={onClose}
                  params={{ id: item.id }}
                  to="/events/$id"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold">
                      {item.name}
                    </span>
                    <span className="text-muted-foreground block text-xs">
                      {new Date(item.startsAt).toLocaleString([], {
                        day: "numeric",
                        hour: "numeric",
                        minute: "2-digit",
                        month: "short",
                        weekday: "short",
                      })}{" "}
                      · {feeLabel(item.entryFeeCents)}
                    </span>
                  </span>
                  <span className="shrink-0 text-xs font-semibold">View</span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
};

/** Request a caster in a few taps: pick a package, send, then pay. */
export const CasterSection = ({
  data,
  mode,
  now,
}: {
  data: ActiveModeData;
  mode: ActiveMode;
  now: number;
}) => {
  const [picking, setPicking] = useState(false);
  const [choice, setChoice] = useState<CasterPackage | null>(null);
  const options = casterOptions(data.casterQuote, data.event, now);
  const selected = options.find((option) => option.id === choice) ?? options[0];
  const job = data.caster;

  const pay = (jobId: string) =>
    mode.payCaster.mutate(jobId, {
      onError: (error) => toast.error(error.message || "Payment unavailable"),
      onSuccess: (url) => {
        if (url) {
          window.location.assign(url);
        }
      },
    });
  const send = () => {
    if (!selected) {
      return;
    }
    mode.requestCaster.mutate(
      {
        eventId: data.event?.id,
        matchId:
          selected.id === "match" ? data.event?.nextMatch?.id : undefined,
        package: selected.id,
      },
      {
        onError: (error) => toast.error(error.message || "Request not sent"),
        onSuccess: (result) => {
          setPicking(false);
          if (casterNeedsPayment(result.job)) {
            pay(result.job.id);
          } else {
            toast.success("Request sent to casters nearby");
          }
        },
      }
    );
  };

  if (job) {
    return (
      <section
        className="border-border bg-card mt-4 border p-3"
        data-testid="caster-status"
      >
        <p className="text-sm font-semibold">{casterStatusLabel(job)}</p>
        <p className="text-muted-foreground text-xs">
          {job.requestedHours} hr{job.requestedHours === 1 ? "" : "s"}
          {job.priceCents > 0 ? ` · ${formatMoney(job.priceCents)}` : ""}
        </p>
        <div className="mt-2 grid grid-cols-2 gap-2">
          {casterNeedsPayment(job) ? (
            <button
              className={actionClass(true)}
              disabled={mode.payCaster.isPending}
              onClick={() => pay(job.id)}
              type="button"
            >
              Pay {formatMoney(job.priceCents)} to send
            </button>
          ) : null}
          <Link className={actionClass()} to="/u/casts">
            Details
          </Link>
        </div>
      </section>
    );
  }

  return (
    <section
      className="border-border bg-card mt-4 border p-3"
      data-testid="caster-request"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold">Get this filmed</p>
          <p className="text-muted-foreground text-xs">
            {casterAvailability(data.casterQuote)}
          </p>
        </div>
        {picking ? null : (
          <button
            className={actionClass()}
            onClick={() => setPicking(true)}
            type="button"
          >
            Request a caster
          </button>
        )}
      </div>
      {picking ? (
        <>
          <div className="mt-3 grid gap-2">
            {options.map((option) => (
              <button
                aria-pressed={selected?.id === option.id}
                className={cn(
                  "flex items-center justify-between border px-3 py-2 text-left text-sm",
                  selected?.id === option.id
                    ? "border-primary"
                    : "border-border"
                )}
                key={option.id}
                onClick={() => setChoice(option.id)}
                type="button"
              >
                <span className="font-semibold">
                  {option.label}
                  <span className="text-muted-foreground font-normal">
                    {" "}
                    · {option.hours} hr{option.hours === 1 ? "" : "s"}
                  </span>
                </span>
                <span className="text-muted-foreground text-xs">
                  {option.priceLabel}
                </span>
              </button>
            ))}
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <button
              className={actionClass()}
              onClick={() => setPicking(false)}
              type="button"
            >
              Cancel
            </button>
            <button
              className={actionClass(true)}
              disabled={
                mode.requestCaster.isPending || mode.payCaster.isPending
              }
              onClick={send}
              type="button"
            >
              {mode.requestCaster.isPending ? "Sending…" : "Send request"}
            </button>
          </div>
        </>
      ) : null}
    </section>
  );
};
