import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@rallycaststv/ui/components/sheet";
import { cn } from "@rallycaststv/ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { CalendarClock, Network } from "lucide-react";
import { useEffect, useState } from "react";

import {
  activeBarText,
  clockOffsetMs,
  formatCountdown,
  isInsideVenue,
  leagueIsOn,
  livePhase,
  sheetKicker,
  venueLine,
} from "@/lib/active-mode";
import type { ActiveModeData } from "@/lib/active-mode";
import { useActiveMode } from "@/lib/hooks/use-active-mode";

import {
  AtThisPark,
  CasterTile,
  CasterView,
  ChallengeView,
  FindGameTile,
  GoLiveTile,
  HeatCard,
  ParkTiles,
} from "./park-section";
import type { SheetView } from "./park-section";
import { actionClass, TournamentCard } from "./tournament-section";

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

/** Phones get a bottom sheet; wider screens a side panel. */
const usePhone = () => {
  const query = "(max-width: 767px)";
  const [phone, setPhone] = useState(
    () => typeof window !== "undefined" && window.matchMedia(query).matches
  );
  useEffect(() => {
    const media = window.matchMedia(query);
    const update = () => setPhone(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  return phone;
};

/** "Live" with a red dot, or a countdown to the start. */
const StatusLine = ({ data, now }: { data: ActiveModeData; now: number }) => {
  const { event, league } = data;
  let live = false;
  let text = venueLine(data);
  if (event && event.viewer.state !== "finished") {
    live = livePhase(event, now) === "live";
    text = live
      ? `Live · ${data.venue.name}`
      : `Starts in ${formatCountdown(Date.parse(event.startsAt) - now)} · ${data.venue.name}`;
  } else if (league) {
    live = leagueIsOn(league, now);
    text = live
      ? `Week ${league.sessionNumber} is on · ${data.venue.name}`
      : `Week ${league.sessionNumber} in ${formatCountdown(Date.parse(league.scheduledAt) - now)} · ${data.venue.name}`;
  }
  return (
    <SheetDescription className="flex items-center gap-1.5 text-xs tabular-nums">
      {live ? (
        <span
          className="size-2 shrink-0 rounded-full"
          style={{ backgroundColor: LIVE_RED }}
        />
      ) : null}
      <span className="truncate">{text}</span>
    </SheetDescription>
  );
};

const tileIcon = (Icon: typeof Network) => (
  <span className="bg-primary/15 text-primary flex size-8 items-center justify-center rounded-lg">
    <Icon className="size-4" />
  </span>
);

/** Tournament home: status card with one action, then four tiles. */
const EventHome = ({
  data,
  mode,
  onClose,
  onView,
}: {
  data: ActiveModeData;
  mode: ActiveMode;
  onClose: () => void;
  onView: (view: SheetView) => void;
}) => {
  const { event } = data;
  if (!event) {
    return null;
  }
  const spectating = event.viewer.state === "spectating";
  const tileClass =
    "border-border bg-card hover:bg-muted flex min-h-[5.5rem] flex-col items-start justify-between gap-2 rounded-xl border p-3 text-left transition-colors";
  return (
    <>
      <TournamentCard event={event} mode={mode} onClose={onClose} />
      <div className="mt-3 grid grid-cols-2 gap-2">
        <Link
          className={tileClass}
          onClick={onClose}
          params={{ id: event.id }}
          to="/events/$id/bracket"
        >
          {tileIcon(Network)}
          <span>
            <span className="block text-sm leading-tight font-semibold">
              Bracket
            </span>
            <span className="text-muted-foreground block text-[11px]">
              Standings and results
            </span>
          </span>
        </Link>
        {spectating ? (
          <FindGameTile data={data} mode={mode} />
        ) : (
          <Link
            className={tileClass}
            onClick={onClose}
            params={{ id: event.id }}
            to="/events/$id/matches"
          >
            {tileIcon(CalendarClock)}
            <span>
              <span className="block text-sm leading-tight font-semibold">
                Schedule
              </span>
              <span className="text-muted-foreground block text-[11px]">
                Courts and times
              </span>
            </span>
          </Link>
        )}
        <CasterTile data={data} onOpen={() => onView("caster")} />
        <GoLiveTile onClose={onClose} />
      </div>
      <Link
        className={cn(actionClass(), "mt-3 w-full")}
        onClick={onClose}
        params={{ id: event.id }}
        to="/events/$id"
      >
        Event page
      </Link>
    </>
  );
};

const ParkHome = ({
  data,
  mode,
  now,
  onClose,
  onView,
}: {
  data: ActiveModeData;
  mode: ActiveMode;
  now: number;
  onClose: () => void;
  onView: (view: SheetView) => void;
}) => (
  <>
    <HeatCard data={data} hour={new Date(now).getHours()} />
    <div className="mt-3">
      <ParkTiles data={data} mode={mode} onClose={onClose} onView={onView} />
    </div>
    {data.league ? (
      <Link
        className={cn(actionClass(), "mt-3 w-full")}
        onClick={onClose}
        params={{ id: data.league.id }}
        to="/leagues/$id"
      >
        League night
      </Link>
    ) : (
      <AtThisPark data={data} onClose={onClose} />
    )}
  </>
);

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
}) => {
  const [view, setView] = useState<SheetView>("home");
  const home = () => setView("home");
  return (
    <>
      <SheetHeader className="pr-12 pb-2">
        <p className="text-muted-foreground text-[11px] font-semibold uppercase">
          {sheetKicker(data)}
        </p>
        <SheetTitle className="truncate text-lg leading-tight">
          {data.event?.name ?? data.league?.name ?? data.venue.name}
        </SheetTitle>
        <StatusLine data={data} now={now} />
      </SheetHeader>

      <div className="flex-1 overflow-y-auto px-4 pb-4">
        {view === "challenge" ? (
          <ChallengeView data={data} mode={mode} onBack={home} />
        ) : null}
        {view === "caster" ? (
          <CasterView data={data} mode={mode} now={now} onBack={home} />
        ) : null}
        {view === "home" && data.event ? (
          <EventHome
            data={data}
            mode={mode}
            onClose={onClose}
            onView={setView}
          />
        ) : null}
        {view === "home" && !data.event ? (
          <ParkHome
            data={data}
            mode={mode}
            now={now}
            onClose={onClose}
            onView={setView}
          />
        ) : null}
        {view === "home" ? (
          <button
            className="text-muted-foreground mt-3 w-full rounded-lg py-2 text-center text-xs hover:underline"
            onClick={() => {
              mode.hideForToday();
              onClose();
            }}
            type="button"
          >
            Hide me for today
          </button>
        ) : null}
      </div>
    </>
  );
};

/**
 * Active Mode for web: a slim rounded bar above the mobile bottom nav
 * (bottom right on desktop) while the player is inside a park's geofence.
 * Being inside is the check-in; walking out takes it away.
 */
export default function ActiveModeBar() {
  const mode = useActiveMode();
  const phone = usePhone();
  const [open, setOpen] = useState(false);
  const data = isInsideVenue(mode.data) ? mode.data : null;
  const counting = Boolean(data && (data.event || data.league) && !mode.hidden);
  const now = useServerNow(data?.serverTime, counting || open);

  if (!data || mode.hidden) {
    return null;
  }

  const text = activeBarText(data, now);

  return (
    <Sheet
      onOpenChange={setOpen}
      open={open}
      swipeDirection={phone ? "down" : "right"}
    >
      <button
        aria-haspopup="dialog"
        aria-label={`${text.title}, ${text.subtitle}. Open Active Mode`}
        className="border-border bg-card fixed inset-x-3 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-30 flex items-center gap-3 rounded-2xl border px-4 py-3 text-left shadow-sm md:inset-x-auto md:right-6 md:bottom-6 md:w-80"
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
      <SheetContent
        className={phone ? undefined : "w-[92vw] max-w-sm"}
        side={phone ? "bottom" : "right"}
      >
        {phone ? (
          <span
            aria-hidden
            className="bg-muted-foreground/30 mx-auto mt-2 h-1 w-10 shrink-0 rounded-full"
          />
        ) : null}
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
