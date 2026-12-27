import { Button } from "@rallycaststv/ui/components/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@rallycaststv/ui/components/sheet";
import { cn } from "@rallycaststv/ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import {
  activeBarText,
  CHALLENGE_DELAYS,
  clockOffsetMs,
  countdownParts,
  EMPTY_PLAYERS_HINT,
  hereFor,
  initials,
  isInsideVenue,
  leagueIsOn,
  livePhase,
  registrationLabel,
  sheetKicker,
  startsLine,
} from "@/lib/active-mode";
import type {
  ActiveModeData,
  ActiveModeEvent,
  ActiveModeLeague,
  ActiveModePlayer,
} from "@/lib/active-mode";
import { useActiveMode } from "@/lib/hooks/use-active-mode";

type ActiveMode = ReturnType<typeof useActiveMode>;

const LIVE_RED = "#da3633";

/** Device time corrected to the server clock, ticking once a second. */
const useServerNow = (serverTime: string | undefined, tick: boolean) => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const offset = serverTime ? clockOffsetMs(serverTime, Date.now()) : 0;
    setNow(Date.now() + offset);
    if (!tick) {
      return;
    }
    const timer = window.setInterval(() => setNow(Date.now() + offset), 1000);
    return () => window.clearInterval(timer);
  }, [serverTime, tick]);
  return now;
};

const timeLabel = (iso: string) =>
  new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

const actionClass = (primary = false) =>
  cn(
    "flex h-10 items-center justify-center border px-3 text-sm font-semibold",
    primary
      ? "border-primary bg-primary text-primary-foreground"
      : "border-border bg-background text-foreground hover:bg-muted"
  );

const Countdown = ({ ms }: { ms: number }) => {
  const parts = countdownParts(ms);
  const tiles = [
    [parts.hours, "hrs"],
    [parts.minutes, "min"],
    [parts.seconds, "sec"],
  ] as const;
  return (
    <div
      aria-label={`Starts in ${parts.hours} hours ${parts.minutes} minutes`}
      className="mt-3 grid grid-cols-3 gap-2"
    >
      {tiles.map(([value, label]) => (
        <div
          className="border-border bg-background border py-2 text-center"
          key={label}
        >
          <div className="text-2xl font-bold tabular-nums">{value}</div>
          <div className="text-muted-foreground text-[11px]">{label}</div>
        </div>
      ))}
    </div>
  );
};

const LiveDot = () => (
  <p className="mt-1 flex items-center gap-2 text-sm font-semibold">
    <span
      className="size-2 rounded-full"
      style={{ backgroundColor: LIVE_RED }}
    />
    Live now
  </p>
);

const EventCard = ({ event, now }: { event: ActiveModeEvent; now: number }) => {
  const phase = livePhase(event, now);
  const registration = registrationLabel(event.viewer);
  const match = event.nextMatch;
  return (
    <section className="border-border bg-card border p-4">
      {registration ? (
        <p className="text-xs font-semibold">{registration}</p>
      ) : null}
      {phase === "live" ? (
        <LiveDot />
      ) : (
        <Countdown ms={Date.parse(event.startsAt) - now} />
      )}
      <p className="text-muted-foreground mt-3 text-xs">
        {startsLine(
          phase,
          timeLabel(event.startsAt),
          timeLabel(event.checkInOpensAt)
        )}
      </p>
      {match ? (
        <div className="border-border bg-background mt-3 border p-3">
          <p className="text-muted-foreground text-xs">
            {phase === "live" ? "Your next match" : "Your first match"}
          </p>
          <p className="mt-0.5 text-sm font-semibold">
            vs {match.opponentLabel ?? "TBD"}
          </p>
          <p className="text-muted-foreground text-xs">
            Round {match.round}
            {match.courtLabel ? ` · ${match.courtLabel}` : ""}
          </p>
        </div>
      ) : null}
    </section>
  );
};

const LeagueCard = ({
  league,
  now,
}: {
  league: ActiveModeLeague;
  now: number;
}) => (
  <section className="border-border bg-card border p-4">
    <p className="text-xs font-semibold">Week {league.sessionNumber}</p>
    {leagueIsOn(league, now) ? (
      <p className="mt-1 text-sm font-semibold">On now</p>
    ) : (
      <Countdown ms={Date.parse(league.scheduledAt) - now} />
    )}
    <p className="text-muted-foreground mt-3 text-xs">
      Starts {timeLabel(league.scheduledAt)}
    </p>
  </section>
);

const ContextLinks = ({
  data,
  onClose,
}: {
  data: ActiveModeData;
  onClose: () => void;
}) => {
  const { event, league } = data;
  if (event) {
    return (
      <>
        {event.eventType === "tournament" ? (
          <Link
            className={actionClass()}
            onClick={onClose}
            params={{ id: event.id }}
            to="/events/$id/bracket"
          >
            Bracket
          </Link>
        ) : null}
        <Link
          className={actionClass()}
          onClick={onClose}
          params={{ id: event.id }}
          to="/events/$id"
        >
          Event
        </Link>
      </>
    );
  }
  if (league) {
    return (
      <Link
        className={actionClass()}
        onClick={onClose}
        params={{ id: league.id }}
        to="/leagues/$id"
      >
        League
      </Link>
    );
  }
  return (
    <Link className={actionClass()} onClick={onClose} to="/events">
      Events
    </Link>
  );
};

const QuickActions = ({
  data,
  mode,
  onClose,
}: {
  data: ActiveModeData;
  mode: ActiveMode;
  onClose: () => void;
}) => {
  const pending = mode.checkIn.isPending || mode.checkOut.isPending;
  const toggleHere = () => {
    const mutation = data.viewerHere ? mode.checkOut : mode.checkIn;
    mutation.mutate(data.venue.id, {
      onError: (error) => toast.error(error.message || "Could not update"),
    });
  };
  const hereLabel = data.viewerHere ? "Leave" : "I'm here";
  return (
    <div className="mt-4 grid grid-cols-2 gap-2">
      <button
        className={actionClass(!data.viewerHere)}
        disabled={pending}
        onClick={toggleHere}
        type="button"
      >
        {pending ? "Saving…" : hereLabel}
      </button>
      <ContextLinks data={data} onClose={onClose} />
      <Link
        className={actionClass()}
        onClick={onClose}
        params={{ id: data.venue.id }}
        to="/venues/$id"
      >
        Park page
      </Link>
    </div>
  );
};

const PlayerRow = ({
  data,
  mode,
  now,
  onClose,
  player,
}: {
  data: ActiveModeData;
  mode: ActiveMode;
  now: number;
  onClose: () => void;
  player: ActiveModePlayer;
}) => {
  const [picking, setPicking] = useState(false);
  const send = (minutesFromNow: number) => {
    mode.challenge.mutate(
      {
        challengedUserId: player.id,
        minutesFromNow,
        venueId: data.venue.id,
        venueLabel: data.venue.name,
      },
      {
        onError: (error) => toast.error(error.message || "Challenge not sent"),
        onSuccess: () => {
          setPicking(false);
          toast.success(`Challenge sent to ${player.name}`);
        },
      }
    );
  };
  return (
    <li className="border-border border-t py-2.5">
      <div className="flex items-center gap-3">
        {player.image ? (
          <img
            alt=""
            className="size-9 rounded-full object-cover"
            src={player.image}
          />
        ) : (
          <span className="bg-muted flex size-9 items-center justify-center rounded-full text-xs font-bold">
            {initials(player.name)}
          </span>
        )}
        <div className="min-w-0 flex-1">
          {player.username ? (
            <Link
              className="block truncate text-sm font-semibold hover:underline"
              onClick={onClose}
              params={{ username: player.username }}
              to="/players/$username"
            >
              {player.name}
            </Link>
          ) : (
            <p className="truncate text-sm font-semibold">{player.name}</p>
          )}
          <p className="text-muted-foreground text-xs">
            {hereFor(player.enteredAt, now)}
          </p>
        </div>
        <Button onClick={() => setPicking(true)} size="sm">
          Challenge
        </Button>
      </div>
      {picking ? (
        <div className="border-border bg-card mt-2 border p-3">
          <p className="text-muted-foreground text-xs">
            Play {player.name} here, singles:
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {CHALLENGE_DELAYS.map((option) => (
              <Button
                disabled={mode.challenge.isPending}
                key={option.minutes}
                onClick={() => send(option.minutes)}
                size="sm"
              >
                {option.label}
              </Button>
            ))}
            <Button
              onClick={() => setPicking(false)}
              size="sm"
              variant="outline"
            >
              Cancel
            </Button>
          </div>
        </div>
      ) : null}
    </li>
  );
};

const ActiveModePanel = ({
  data,
  mode,
  now,
  onClose,
}: {
  data: ActiveModeData;
  mode: ActiveMode;
  now: number;
  onClose: () => void;
}) => (
  <>
    <SheetHeader className="border-border border-b pr-12">
      <p className="text-muted-foreground text-xs font-semibold uppercase">
        {sheetKicker(data)}
      </p>
      <SheetTitle className="text-lg">
        {data.event?.name ?? data.league?.name ?? data.venue.name}
      </SheetTitle>
      <SheetDescription className="text-xs">
        {data.venue.name}
        {data.venue.courtCount ? ` · ${data.venue.courtCount} courts` : ""}
      </SheetDescription>
    </SheetHeader>

    <div className="flex-1 overflow-y-auto p-4">
      {data.event ? <EventCard event={data.event} now={now} /> : null}
      {!data.event && data.league ? (
        <LeagueCard league={data.league} now={now} />
      ) : null}
      <QuickActions data={data} mode={mode} onClose={onClose} />

      <h3 className="mt-6 text-sm font-bold">
        Players here · {data.playersHereCount}
      </h3>
      {data.playersHere.length === 0 ? (
        <p className="text-muted-foreground mt-2 text-xs">
          {EMPTY_PLAYERS_HINT}
        </p>
      ) : (
        <ul className="mt-2">
          {data.playersHere.map((player) => (
            <PlayerRow
              data={data}
              key={player.id}
              mode={mode}
              now={now}
              onClose={onClose}
              player={player}
            />
          ))}
        </ul>
      )}

      <button
        className="text-muted-foreground mt-6 w-full py-2 text-center text-xs hover:underline"
        onClick={() => {
          mode.hideForToday();
          onClose();
        }}
        type="button"
      >
        Hide for today
      </button>
    </div>
  </>
);

/**
 * Active Mode bar for web: a slim card above the mobile bottom nav (bottom
 * right on desktop) shown while the player is inside a park's geofence.
 */
export default function ActiveModeBar() {
  const mode = useActiveMode();
  const [open, setOpen] = useState(false);
  const data = isInsideVenue(mode.data) ? mode.data : null;
  const counting = Boolean(data && (data.event || data.league) && !mode.hidden);
  const now = useServerNow(data?.serverTime, counting || open);

  if (!data || mode.hidden) {
    return null;
  }

  const text = activeBarText(data, now);

  return (
    <Sheet onOpenChange={setOpen} open={open}>
      <button
        aria-haspopup="dialog"
        aria-label={`${text.title}, ${text.subtitle}. Open quick actions`}
        className="border-border bg-card fixed inset-x-3 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-30 flex items-center gap-3 border px-4 py-3 text-left md:inset-x-auto md:right-6 md:bottom-6 md:w-80"
        data-testid="active-mode-bar"
        onClick={() => setOpen(true)}
        type="button"
      >
        <span
          className="size-2 shrink-0 rounded-full"
          style={{
            backgroundColor: text.dot === "live" ? LIVE_RED : "var(--primary)",
          }}
        />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold">
            {text.title}
          </span>
          <span className="text-muted-foreground block truncate text-xs tabular-nums">
            {text.subtitle}
          </span>
        </span>
        <span className="bg-primary text-primary-foreground rounded-full px-3 py-1.5 text-xs font-semibold">
          Open
        </span>
      </button>
      <SheetContent className="w-[92vw] max-w-sm" side="right">
        {open ? (
          <ActiveModePanel
            data={data}
            mode={mode}
            now={now}
            onClose={() => setOpen(false)}
          />
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
