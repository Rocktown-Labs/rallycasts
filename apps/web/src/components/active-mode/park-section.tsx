import { cn } from "@rallycaststv/ui/lib/utils";
import { Link } from "@tanstack/react-router";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Radio,
  Swords,
  Trophy,
  Upload,
  UserSearch,
  Video,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import {
  busyLevel,
  busyNowLabel,
  CHALLENGE_DELAYS,
  feeLabel,
  heatCaption,
  hourLabel,
  initials,
  leagueWhen,
  MATCH_MODES,
  playerTag,
} from "@/lib/active-mode";
import type {
  ActiveModeData,
  ActiveModePlayer,
  MatchMode,
} from "@/lib/active-mode";
import type { useActiveMode } from "@/lib/hooks/use-active-mode";
import { formatDateAndTime, formatTimeOfDay } from "@/lib/time-format";

import { actionClass } from "./tournament-section";

type ActiveMode = ReturnType<typeof useActiveMode>;

export type SheetView = "home" | "challenge";

const LEVEL_OPACITY = [0.1, 0.3, 0.5, 0.75, 1] as const;
const PARK_GREEN = "#005c23";

const timeLabel = (iso: string) => formatTimeOfDay(iso);

const Avatar = ({ player }: { player: ActiveModePlayer }) =>
  player.image ? (
    <img
      alt=""
      className="border-card size-7 rounded-full border-2 object-cover"
      src={player.image}
    />
  ) : (
    <span className="border-card bg-muted flex size-7 items-center justify-center rounded-full border-2 text-[10px] font-bold">
      {initials(player.name)}
    </span>
  );

/**
 * Live count of players inside the geofence plus today's busy strip.
 * Strangers are a number only; friends and players looking show as faces.
 */
export const HeatCard = ({
  data,
  hour,
}: {
  data: ActiveModeData;
  hour: number;
}) => {
  const busy = data.place.busyByHour;
  const named = data.playersHere.slice(0, 4);
  return (
    <section
      className="border-border bg-card rounded-xl border p-4"
      data-testid="heat-card"
    >
      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-baseline gap-2">
            {data.playersHereCount > 0 ? (
              <span className="text-3xl leading-none font-bold tabular-nums">
                {data.playersHereCount}
              </span>
            ) : null}
            <span className="text-sm font-semibold">
              {heatCaption(data.playersHereCount)}
            </span>
          </p>
          <p className="text-muted-foreground mt-1 text-xs">
            {busyNowLabel(busy, hour)}
          </p>
        </div>
        {named.length > 0 ? (
          <div className="flex shrink-0 -space-x-2" aria-hidden>
            {named.map((player) => (
              <Avatar key={player.id} player={player} />
            ))}
          </div>
        ) : null}
      </div>
      <div
        aria-hidden
        className="mt-3 grid gap-0.5"
        data-testid="busy-hours"
        style={{ gridTemplateColumns: "repeat(24, minmax(0, 1fr))" }}
      >
        {busy.map((value, index) => (
          <span
            className={cn(
              "h-2.5 rounded-sm",
              index === hour && "outline-foreground outline outline-1"
            )}
            // oxlint-disable-next-line no-array-index-key -- One cell per hour.
            key={index}
            style={{
              backgroundColor: PARK_GREEN,
              opacity: LEVEL_OPACITY[busyLevel(value)],
            }}
          />
        ))}
      </div>
      <div className="text-muted-foreground mt-1 grid grid-cols-4 text-[10px]">
        <span>{hourLabel(0)}</span>
        <span>{hourLabel(6)}</span>
        <span>{hourLabel(12)}</span>
        <span>{hourLabel(18)}</span>
      </div>
    </section>
  );
};

const tileClass =
  "border-border bg-card hover:bg-muted flex min-w-0 min-h-[5.5rem] flex-col items-start justify-between gap-2 rounded-xl border p-3 text-left transition-colors disabled:opacity-60";

const TileBody = ({
  icon: Icon,
  label,
  sub,
}: {
  icon: LucideIcon;
  label: string;
  sub: string;
}) => (
  <>
    <span className="bg-primary/15 text-primary flex size-8 items-center justify-center rounded-lg">
      <Icon className="size-4" />
    </span>
    <span className="w-full min-w-0">
      <span className="block truncate text-sm leading-tight font-semibold">
        {label}
      </span>
      <span className="text-muted-foreground block truncate text-[11px]">
        {sub}
      </span>
    </span>
  </>
);

export const Tile = ({
  icon,
  label,
  onClick,
  sub,
}: {
  icon: LucideIcon;
  label: string;
  onClick: () => void;
  sub: string;
}) => (
  <button className={tileClass} onClick={onClick} type="button">
    <TileBody icon={icon} label={label} sub={sub} />
  </button>
);

/** One tap to show up as looking for a game; one tap to stop. */
export const FindGameTile = ({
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
            on ? "You're off the list" : "Players here can see you want a game"
          ),
      }
    );
  return (
    <div
      className={cn(
        tileClass,
        "relative",
        on && "border-primary bg-primary/10 hover:bg-primary/10"
      )}
      data-testid="looking-toggle"
    >
      <button
        aria-pressed={on}
        className="absolute inset-0 rounded-xl"
        disabled={mode.setLooking.isPending}
        onClick={toggle}
        type="button"
      >
        <span className="sr-only">
          {on ? "Stop looking for a game" : `Find a ${matchMode} game`}
        </span>
      </button>
      <span className="pointer-events-none flex w-full items-start justify-between">
        <span className="bg-primary/15 text-primary flex size-8 items-center justify-center rounded-lg">
          <UserSearch className="size-4" />
        </span>
        {on ? null : (
          <span className="pointer-events-auto relative flex gap-0.5 rounded-full border p-0.5">
            {MATCH_MODES.map((option) => (
              <button
                aria-pressed={matchMode === option.value}
                className={cn(
                  "rounded-full px-1.5 py-0.5 text-[10px] font-semibold",
                  matchMode === option.value
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground"
                )}
                key={option.value}
                onClick={() => setMatchMode(option.value)}
                type="button"
              >
                {option.label.slice(0, 1)}
                <span className="sr-only">{option.label.slice(1)}</span>
              </button>
            ))}
          </span>
        )}
      </span>
      <span className="pointer-events-none min-w-0">
        <span className="block text-sm leading-tight font-semibold">
          {on ? "Looking for a game" : "Find a game"}
        </span>
        <span className="text-muted-foreground block truncate text-[11px]">
          {on
            ? `Until ${timeLabel(data.viewerLookingUntil ?? "")} · tap to stop`
            : `Show you want ${matchMode}`}
        </span>
      </span>
    </div>
  );
};

/** A tile for every link-shaped park action. */
export const LinkTile = ({
  icon,
  label,
  onClose,
  sub,
  to,
}: {
  icon: LucideIcon;
  label: string;
  onClose: () => void;
  sub: string;
  to: "/u/casts/new" | "/u/matches" | "/u/studio/live" | "/u/studio/upload";
}) => (
  <Link className={tileClass} onClick={onClose} to={to}>
    <TileBody icon={icon} label={label} sub={sub} />
  </Link>
);

/** Book a caster to record or live stream your match. */
export const GetRecordedTile = ({ onClose }: { onClose: () => void }) => (
  <LinkTile
    icon={Video}
    label="Get recorded"
    onClose={onClose}
    sub="Book a caster nearby"
    to="/u/casts/new"
  />
);

export const GoLiveTile = ({ onClose }: { onClose: () => void }) => (
  <LinkTile
    icon={Radio}
    label="Go live"
    onClose={onClose}
    sub="Stream from your phone"
    to="/u/studio/live"
  />
);

export const LogMatchTile = ({ onClose }: { onClose: () => void }) => (
  <LinkTile
    icon={ClipboardList}
    label="Log a match"
    onClose={onClose}
    sub="Track scores and results"
    to="/u/matches"
  />
);

export const UploadVideoTile = ({ onClose }: { onClose: () => void }) => (
  <LinkTile
    icon={Upload}
    label="Upload video"
    onClose={onClose}
    sub="Add footage from your phone"
    to="/u/studio/upload"
  />
);

/** Six equal park actions: find a game, challenge, get recorded, go live, log, upload. */
export const ParkTiles = ({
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
  const challengeable = data.playersHere.length;
  return (
    <div className="grid grid-cols-2 gap-2" data-testid="park-tiles">
      <FindGameTile data={data} mode={mode} />
      <Tile
        icon={Swords}
        label="Challenge"
        onClick={() => onView("challenge")}
        sub={
          challengeable > 0
            ? `${challengeable} player${challengeable === 1 ? "" : "s"} you can ask`
            : "Friends and players looking"
        }
      />
      <GetRecordedTile onClose={onClose} />
      <GoLiveTile onClose={onClose} />
      <LogMatchTile onClose={onClose} />
      <UploadVideoTile onClose={onClose} />
    </div>
  );
};

const BackHeader = ({
  onBack,
  title,
}: {
  onBack: () => void;
  title: string;
}) => (
  <div className="mb-3 flex items-center gap-2">
    <button
      aria-label="Back"
      className="hover:bg-muted flex size-9 items-center justify-center rounded-lg"
      onClick={onBack}
      type="button"
    >
      <ChevronLeft className="size-5" />
    </button>
    <h3 className="text-base font-bold">{title}</h3>
  </div>
);

/** Two taps: pick a player, pick when. Only friends and players looking. */
export const ChallengeView = ({
  data,
  mode,
  onBack,
}: {
  data: ActiveModeData;
  mode: ActiveMode;
  onBack: () => void;
}) => {
  const [sentTo, setSentTo] = useState<string | null>(null);
  const send = (player: ActiveModePlayer, minutesFromNow: number) =>
    mode.challenge.mutate(
      {
        challengedUserId: player.id,
        matchMode: player.lookingFor ?? "singles",
        minutesFromNow,
        venueId: data.venue.id,
        venueLabel: data.venue.name,
      },
      {
        onError: (error) => toast.error(error.message || "Challenge not sent"),
        onSuccess: () => {
          setSentTo(player.id);
          toast.success(`Challenge sent to ${player.name}`);
        },
      }
    );
  return (
    <div data-testid="challenge-view">
      <BackHeader onBack={onBack} title="Challenge someone here" />
      {data.playersHere.length === 0 ? (
        <p className="border-border text-muted-foreground rounded-xl border p-4 text-sm">
          No friends or players looking for a game here right now. Tap Find a
          game so others can challenge you.
        </p>
      ) : (
        <ul className="grid gap-2">
          {data.playersHere.map((player) => (
            <li
              className="border-border bg-card rounded-xl border p-3"
              key={player.id}
            >
              <div className="flex items-center gap-3">
                <Avatar player={player} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold">
                    {player.name}
                  </p>
                  <p className="text-muted-foreground truncate text-xs">
                    {playerTag(player)}
                  </p>
                </div>
              </div>
              {sentTo === player.id ? (
                <p className="text-primary mt-2 text-xs font-semibold">
                  Challenge sent
                </p>
              ) : (
                <div className="mt-2 flex gap-1.5">
                  {CHALLENGE_DELAYS.map((option) => (
                    <button
                      className="border-border hover:bg-muted h-9 flex-1 rounded-full border text-xs font-semibold disabled:opacity-60"
                      disabled={mode.challenge.isPending}
                      key={option.minutes}
                      onClick={() => send(player, option.minutes)}
                      type="button"
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

/**
 * Up to two leagues or events at this park, then the park page for the
 * rest. Leagues first: they are the reason to come back every week.
 */
export const AtThisPark = ({
  data,
  onClose,
  onHide,
}: {
  data: ActiveModeData;
  onClose: () => void;
  onHide: () => void;
}) => {
  const rows = [
    ...data.place.leagues.map((league) => ({
      icon: Trophy,
      id: league.id,
      kind: "league" as const,
      name: league.name,
      sub: `${leagueWhen(league.dayOfWeek, league.startTime)} · ${league.joined ? "Joined" : feeLabel(league.entryFeeCents)}`,
    })),
    ...data.place.upcoming
      .filter((item) => item.id !== data.event?.id)
      .map((item) => ({
        icon: CalendarDays,
        id: item.id,
        kind: "event" as const,
        name: item.name,
        sub: `${formatDateAndTime(item.startsAt)} · ${feeLabel(item.entryFeeCents)}`,
      })),
  ].slice(0, 2);
  return (
    <section className="mt-4" data-testid="here-at-this-park">
      {rows.length > 0 ? (
        <ul className="border-border bg-card divide-border divide-y rounded-xl border">
          {rows.map((row) => (
            <li key={row.id}>
              <Link
                className="flex items-center gap-3 px-3 py-2.5"
                onClick={onClose}
                params={{ id: row.id }}
                to={row.kind === "league" ? "/leagues/$id" : "/events/$id"}
              >
                <row.icon className="text-muted-foreground size-4 shrink-0" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold">
                    {row.name}
                  </span>
                  <span className="text-muted-foreground block truncate text-xs">
                    {row.sub}
                  </span>
                </span>
                <ChevronRight className="text-muted-foreground size-4 shrink-0" />
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="mt-2 grid grid-cols-2 gap-2">
        <Link
          className={actionClass()}
          onClick={onClose}
          params={{ id: data.venue.id }}
          to="/venues/$id"
        >
          Park page
        </Link>
        <button className={actionClass()} onClick={onHide} type="button">
          Hide me today
        </button>
      </div>
    </section>
  );
};
