import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import * as WebBrowser from "expo-web-browser";
import React, { useState } from "react";
import { ActivityIndicator, Alert, Pressable, Text, View } from "react-native";

import { OPS_GREEN } from "@/components/leagues/ops-ui";
import { defaultLiveTitle, goLiveHref } from "@/lib/go-live";
import {
  buildScoreSubmission,
  busyLevel,
  busyNowLabel,
  casterAvailability,
  casterTileSub,
  casterNeedsPayment,
  CASTER_HOURLY_CENTS,
  CASTER_MAX_HOURS,
  casterPrice,
  TOURNAMENT_BLOCK_CENTS,
  TOURNAMENT_BLOCK_HOURS,
  TOURNAMENT_BLOCK_SAVINGS_CENTS,
  casterStatusLabel,
  CHALLENGE_DELAYS,
  confirmSubmission,
  feeLabel,
  formatMoney,
  heatCaption,
  hourLabel,
  initials,
  leagueWhen,
  MATCH_MODES,
  playerTag,
  recordLine,
  tournamentCard,
  type ActiveModeData,
  type ActiveModeEvent,
  type ActiveModeNextMatch,
  type ActiveModePlayer,
  type CasterPackage,
  type MatchMode,
} from "@/lib/active-mode";
import type { useActiveMode } from "@/lib/hooks/use-active-mode";
import { formatDateAndTime, formatTimeOfDay } from "@/lib/time-format";

type ActiveMode = ReturnType<typeof useActiveMode>;
type IconName = React.ComponentProps<typeof Ionicons>["name"];

export type SheetView = "home" | "challenge" | "caster";

const LEVEL_OPACITY = [0.1, 0.3, 0.5, 0.75, 1] as const;

const errorText = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback;

const timeLabel = (iso: string) =>
  formatTimeOfDay(iso);

const hoursText = (hours: number) => `${hours} hr${hours === 1 ? "" : "s"}`;

/** Rounded button. Never square. */
export const QuickAction = ({
  label,
  loading = false,
  onPress,
  primary = false,
}: {
  label: string;
  loading?: boolean;
  onPress: () => void;
  primary?: boolean;
}) => (
  <Pressable
    accessibilityRole="button"
    className={`h-11 flex-1 items-center justify-center rounded-lg border px-3 ${
      primary ? "border-[#005c23] bg-[#005c23]" : "border-border bg-background"
    }`}
    disabled={loading}
    onPress={onPress}
  >
    {loading ? (
      <ActivityIndicator color={primary ? "#ffffff" : undefined} size="small" />
    ) : (
      <Text
        className={`text-sm font-semibold ${
          primary ? "text-white" : "text-foreground"
        }`}
        numberOfLines={1}
      >
        {label}
      </Text>
    )}
  </Pressable>
);

const Avatar = ({ player, size = 28 }: { player: ActiveModePlayer; size?: number }) =>
  player.image ? (
    <Image
      contentFit="cover"
      source={{ uri: player.image }}
      style={{ borderRadius: size / 2, height: size, width: size }}
    />
  ) : (
    <View
      className="items-center justify-center rounded-full border border-border/60 bg-surface-secondary"
      style={{ height: size, width: size }}
    >
      <Text className="text-[10px] font-bold text-foreground">
        {initials(player.name)}
      </Text>
    </View>
  );

/* ---------- Tournament ---------- */

const Stepper = ({
  label,
  onChange,
  value,
}: {
  label: string;
  onChange: (value: number) => void;
  value: number;
}) => (
  <View className="flex-1 items-center rounded-xl border border-border bg-background p-2">
    <Text className="text-[11px] text-muted" numberOfLines={1}>
      {label}
    </Text>
    <View className="mt-1 w-full flex-row items-center justify-between">
      <Pressable
        accessibilityLabel={`${label} minus one`}
        accessibilityRole="button"
        className="h-10 w-10 items-center justify-center rounded-lg"
        onPress={() => onChange(Math.max(0, value - 1))}
      >
        <Text className="text-xl font-bold text-foreground">−</Text>
      </Pressable>
      <Text
        className="text-2xl font-bold text-foreground"
        style={{ fontVariant: ["tabular-nums"] }}
      >
        {value}
      </Text>
      <Pressable
        accessibilityLabel={`${label} plus one`}
        accessibilityRole="button"
        className="h-10 w-10 items-center justify-center rounded-lg"
        onPress={() => onChange(Math.min(99, value + 1))}
      >
        <Text className="text-xl font-bold text-foreground">+</Text>
      </Pressable>
    </View>
  </View>
);

const ScoreForm = ({
  eventId,
  match,
  mode,
  onDone,
}: {
  eventId: string;
  match: ActiveModeNextMatch;
  mode: ActiveMode;
  onDone: () => void;
}) => {
  const [mine, setMine] = useState(11);
  const [theirs, setTheirs] = useState(7);
  const send = () => {
    const score = buildScoreSubmission(match, mine, theirs);
    if ("error" in score) {
      Alert.alert("Check the score", score.error);
      return;
    }
    mode.reportScore.mutate(
      { eventId, matchId: match.id, score },
      {
        onError: (error) =>
          Alert.alert("Score not sent", errorText(error, "Try again.")),
        onSuccess: () => {
          Alert.alert(
            "Score sent",
            `${match.opponentLabel ?? "Your opponent"} confirms it.`
          );
          onDone();
        },
      }
    );
  };
  return (
    <View className="mt-3">
      <View className="flex-row gap-2">
        <Stepper label="You" onChange={setMine} value={mine} />
        <Stepper
          label={match.opponentLabel ?? "Opponent"}
          onChange={setTheirs}
          value={theirs}
        />
      </View>
      <View className="mt-2 flex-row gap-2">
        <QuickAction label="Cancel" onPress={onDone} />
        <QuickAction
          label="Send score"
          loading={mode.reportScore.isPending}
          onPress={send}
          primary
        />
      </View>
    </View>
  );
};

/**
 * The one card for a tournament: where the player stands, their next match
 * and the one thing to do now. Arriving at the park already checked them in.
 */
export const TournamentCard = ({
  event,
  go,
  mode,
}: {
  event: ActiveModeEvent;
  go: (href: string) => void;
  mode: ActiveMode;
}) => {
  const card = tournamentCard(event);
  const match = event.nextMatch;
  const [scoring, setScoring] = useState(false);
  const record = recordLine(event);
  const chips =
    match && event.viewer.state !== "finished"
      ? [
          match.courtLabel,
          `Round ${match.round}`,
          match.scheduledAt && match.status === "scheduled"
            ? timeLabel(match.scheduledAt)
            : null,
        ].filter((chip): chip is string => Boolean(chip))
      : [];

  const confirm = () => {
    const score = match ? confirmSubmission(match) : null;
    if (!(match && score)) {
      return;
    }
    mode.reportScore.mutate(
      { eventId: event.id, matchId: match.id, score },
      {
        onError: (error) =>
          Alert.alert("Not confirmed", errorText(error, "Try again.")),
      }
    );
  };

  let primary: React.ReactNode = null;
  if (card.action === "report_score" && match) {
    primary = (
      <QuickAction
        label={card.actionLabel ?? "Report score"}
        onPress={() => setScoring(true)}
        primary
      />
    );
  } else if (card.action === "confirm_score" && match) {
    primary = (
      <>
        <QuickAction label="That's wrong" onPress={() => setScoring(true)} />
        <QuickAction
          label={card.actionLabel ?? "Confirm"}
          loading={mode.reportScore.isPending}
          onPress={confirm}
          primary
        />
      </>
    );
  } else if (card.action === "bracket" && event.viewer.state === "finished") {
    primary = (
      <QuickAction
        label={card.actionLabel ?? "See bracket"}
        onPress={() => go(`/events/${event.id}/bracket`)}
        primary
      />
    );
  }

  return (
    <View className="rounded-xl border border-border bg-surface p-4">
      <Text className="text-base font-bold text-foreground">{card.title}</Text>
      {card.detail ? (
        <Text className="mt-1 text-sm text-muted">{card.detail}</Text>
      ) : null}
      {chips.length > 0 || record ? (
        <View className="mt-2 flex-row flex-wrap items-center gap-1.5">
          {chips.map((chip) => (
            <View className="rounded-full border border-border/60 bg-surface-secondary px-2.5 py-1" key={chip}>
              <Text className="text-xs font-semibold text-foreground">{chip}</Text>
            </View>
          ))}
          {record ? (
            <Text
              className="px-1 text-xs text-muted"
              style={{ fontVariant: ["tabular-nums"] }}
            >
              {record}
            </Text>
          ) : null}
        </View>
      ) : null}
      {scoring && match ? (
        <ScoreForm
          eventId={event.id}
          match={match}
          mode={mode}
          onDone={() => setScoring(false)}
        />
      ) : null}
      {!scoring && primary ? (
        <View className="mt-3 flex-row gap-2">{primary}</View>
      ) : null}
    </View>
  );
};

/* ---------- Park ---------- */

/**
 * Live count of players inside the geofence plus today's busy strip.
 * Strangers are a number only; friends and players looking show as faces.
 */
export const HeatCard = ({ data, hour }: { data: ActiveModeData; hour: number }) => {
  const busy = data.place.busyByHour;
  const named = data.playersHere.slice(0, 4);
  return (
    <View className="rounded-xl border border-border bg-surface p-4">
      <View className="flex-row items-end justify-between gap-3">
        <View className="flex-1">
          <View className="flex-row items-baseline gap-2">
            {data.playersHereCount > 0 ? (
              <Text
                className="text-3xl font-bold text-foreground"
                style={{ fontVariant: ["tabular-nums"] }}
              >
                {data.playersHereCount}
              </Text>
            ) : null}
            <Text className="text-sm font-semibold text-foreground">
              {heatCaption(data.playersHereCount)}
            </Text>
          </View>
          <Text className="mt-1 text-xs text-muted">{busyNowLabel(busy, hour)}</Text>
        </View>
        {named.length > 0 ? (
          <View className="flex-row">
            {named.map((player, index) => (
              <View key={player.id} style={{ marginLeft: index === 0 ? 0 : -8 }}>
                <Avatar player={player} />
              </View>
            ))}
          </View>
        ) : null}
      </View>
      <View className="mt-3 flex-row gap-0.5">
        {busy.map((value, index) => (
          <View
            // oxlint-disable-next-line no-array-index-key -- One cell per hour.
            key={index}
            style={{
              backgroundColor: OPS_GREEN,
              borderColor: "#ffffff",
              borderRadius: 3,
              borderWidth: index === hour ? 1 : 0,
              flex: 1,
              height: 10,
              opacity: LEVEL_OPACITY[busyLevel(value)],
            }}
          />
        ))}
      </View>
      <View className="mt-1 flex-row">
        {[0, 6, 12, 18].map((label) => (
          <Text className="flex-1 text-[10px] text-muted" key={label}>
            {hourLabel(label)}
          </Text>
        ))}
      </View>
    </View>
  );
};

const TileIcon = ({ name }: { name: IconName }) => (
  <View
    className="h-8 w-8 items-center justify-center rounded-lg"
    style={{ backgroundColor: OPS_GREEN }}
  >
    <Ionicons color="#ffffff" name={name} size={16} />
  </View>
);

/** One action tile in the 2x2 grid. */
export const Tile = ({
  icon,
  label,
  onPress,
  selected = false,
  sub,
  trailing,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  selected?: boolean;
  sub: string;
  trailing?: React.ReactNode;
}) => (
  <Pressable
    accessibilityLabel={`${label}. ${sub}`}
    accessibilityRole="button"
    accessibilityState={{ selected }}
    className={`min-h-[92px] flex-1 justify-between rounded-xl border p-3 ${
      selected ? "border-[#005c23] bg-[#005c23]/20" : "border-border bg-surface"
    }`}
    onPress={onPress}
    style={{ flexBasis: "47%" }}
  >
    <View className="flex-row items-start justify-between">
      <TileIcon name={icon} />
      {trailing}
    </View>
    <View className="mt-2">
      <Text className="text-sm font-semibold text-foreground" numberOfLines={1}>
        {label}
      </Text>
      <Text className="text-[11px] text-muted" numberOfLines={1}>
        {sub}
      </Text>
    </View>
  </Pressable>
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
        onError: (error) =>
          Alert.alert("Could not update", errorText(error, "Try again.")),
      }
    );
  return (
    <Tile
      icon="search"
      label={on ? "Looking for a game" : "Find a game"}
      onPress={toggle}
      selected={on}
      sub={
        on
          ? `Until ${timeLabel(data.viewerLookingUntil ?? "")} · tap to stop`
          : `Show you want ${matchMode}`
      }
      trailing={
        on ? null : (
          <View className="flex-row rounded-full border border-border p-0.5">
            {MATCH_MODES.map((option) => (
              <Pressable
                accessibilityLabel={option.label}
                accessibilityRole="button"
                accessibilityState={{ selected: matchMode === option.value }}
                className={`rounded-full px-2 py-0.5 ${
                  matchMode === option.value ? "bg-[#005c23]" : ""
                }`}
                hitSlop={6}
                key={option.value}
                onPress={() => setMatchMode(option.value)}
              >
                <Text
                  className={`text-[10px] font-semibold ${
                    matchMode === option.value ? "text-white" : "text-muted"
                  }`}
                >
                  {option.label.slice(0, 1)}
                </Text>
              </Pressable>
            ))}
          </View>
        )
      }
    />
  );
};

export const CasterTile = ({
  data,
  go,
  onOpen,
}: {
  data: ActiveModeData;
  go: (href: string) => void;
  onOpen: () => void;
}) => (
  <Tile
    icon="videocam"
    label={data.caster ? casterStatusLabel(data.caster) : "Get recorded"}
    onPress={() => {
      if (data.caster) {
        go(`/u/casts/${data.caster.id}`);
        return;
      }
      onOpen();
    }}
    sub={data.caster ? "Tap for details" : casterTileSub(data.casterQuote)}
  />
);

/** Streams the phone camera to Mux, titled for the park or event. */
export const GoLiveTile = ({
  data,
  go,
}: {
  data: ActiveModeData;
  go: (href: string) => void;
}) => (
  <Tile
    icon="radio"
    label="Go live"
    onPress={() =>
      go(
        goLiveHref({
          eventId: data.event?.id,
          title: defaultLiveTitle(data.event?.name ?? data.venue.name),
        })
      )
    }
    sub="Stream from your phone"
  />
);

/** Six equal park actions: find a game, challenge, get recorded, go live, log a match, upload video. */
export const ParkTiles = ({
  data,
  go,
  mode,
  onView,
}: {
  data: ActiveModeData;
  go: (href: string) => void;
  mode: ActiveMode;
  onView: (view: SheetView) => void;
}) => {
  const count = data.playersHere.length;
  const requestHref = `/u/casts/new?venueId=${encodeURIComponent(data.venue.id)}&venueName=${encodeURIComponent(data.venue.name)}&atPark=1`;
  return (
    <View className="flex-row flex-wrap gap-2">
      <FindGameTile data={data} mode={mode} />
      <Tile
        icon="flash"
        label="Challenge"
        onPress={() => onView("challenge")}
        sub={
          count > 0
            ? `${count} player${count === 1 ? "" : "s"} you can ask`
            : "Friends and players looking"
        }
      />
      <CasterTile data={data} go={go} onOpen={() => go(requestHref)} />
      <GoLiveTile data={data} go={go} />
      <Tile
        icon="add-circle-outline"
        label="Log a match"
        onPress={() => go("/u/matches")}
        sub="Score + who you played"
      />
      <Tile
        icon="cloud-upload-outline"
        label="Upload video"
        onPress={() => go("/u/upload")}
        sub="From your camera roll"
      />
    </View>
  );
};

/** Tournament tiles: bracket, schedule (or find a game), get recorded, go live. */
export const EventTiles = ({
  data,
  event,
  go,
  mode,
  onView,
}: {
  data: ActiveModeData;
  event: ActiveModeEvent;
  go: (href: string) => void;
  mode: ActiveMode;
  onView: (view: SheetView) => void;
}) => (
  <View className="flex-row flex-wrap gap-2">
    <Tile
      icon="git-network-outline"
      label="Bracket"
      onPress={() => go(`/events/${event.id}/bracket`)}
      sub="Standings and results"
    />
    {event.viewer.state === "spectating" ? (
      <FindGameTile data={data} mode={mode} />
    ) : (
      <Tile
        icon="calendar-outline"
        label="Schedule"
        onPress={() => go(`/events/${event.id}`)}
        sub="Courts and times"
      />
    )}
    <CasterTile data={data} go={go} onOpen={() => onView("caster")} />
    <GoLiveTile data={data} go={go} />
  </View>
);

const BackHeader = ({ onBack, title }: { onBack: () => void; title: string }) => (
  <View className="mb-3 flex-row items-center gap-2">
    <Pressable
      accessibilityLabel="Back"
      accessibilityRole="button"
      className="h-9 w-9 items-center justify-center rounded-lg"
      hitSlop={8}
      onPress={onBack}
    >
      <Ionicons color="#ffffff" name="chevron-back" size={20} />
    </Pressable>
    <Text className="text-base font-bold text-foreground">{title}</Text>
  </View>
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
        onError: (error) =>
          Alert.alert("Challenge not sent", errorText(error, "Try again.")),
        onSuccess: () => setSentTo(player.id),
      }
    );
  return (
    <View>
      <BackHeader onBack={onBack} title="Challenge someone here" />
      {data.playersHere.length === 0 ? (
        <View className="rounded-xl border border-border p-4">
          <Text className="text-sm text-muted">
            No friends or players looking for a game here right now. Tap Find a
            game so others can challenge you.
          </Text>
        </View>
      ) : (
        <View className="gap-2">
          {data.playersHere.map((player) => (
            <View
              className="rounded-xl border border-border bg-surface p-3"
              key={player.id}
            >
              <View className="flex-row items-center gap-3">
                <Avatar player={player} size={32} />
                <View className="flex-1">
                  <Text
                    className="text-sm font-semibold text-foreground"
                    numberOfLines={1}
                  >
                    {player.name}
                  </Text>
                  <Text className="text-xs text-muted" numberOfLines={1}>
                    {playerTag(player)}
                  </Text>
                </View>
              </View>
              {sentTo === player.id ? (
                <Text className="mt-2 text-xs font-semibold text-foreground">
                  Challenge sent
                </Text>
              ) : (
                <View className="mt-2 flex-row gap-1.5">
                  {CHALLENGE_DELAYS.map((option) => (
                    <Pressable
                      accessibilityRole="button"
                      className="h-9 flex-1 items-center justify-center rounded-full border border-border"
                      disabled={mode.challenge.isPending}
                      key={option.minutes}
                      onPress={() => send(player, option.minutes)}
                    >
                      <Text className="text-xs font-semibold text-foreground">
                        {option.label}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              )}
            </View>
          ))}
        </View>
      )}
    </View>
  );
};

/**
 * Request a caster: by the hour, or the tournament block at events (picked
 * first there). Pay up front, like a ride; the caster is paid out later.
 */
export const CasterView = ({
  data,
  mode,
  onBack,
}: {
  data: ActiveModeData;
  mode: ActiveMode;
  onBack: () => void;
}) => {
  const [choice, setChoice] = useState<CasterPackage>(
    data.event ? "tournament" : "hourly"
  );
  const [hours, setHours] = useState(1);
  const price = casterPrice(choice, hours);
  const job = data.caster;

  const pay = (jobId: string) =>
    mode.payCaster.mutate(jobId, {
      onError: (error) =>
        Alert.alert("Payment unavailable", errorText(error, "Try again.")),
      onSuccess: (url) => {
        if (url) {
          void WebBrowser.openBrowserAsync(url);
        }
      },
    });
  const send = () =>
    mode.requestCaster.mutate(
      {
        eventId: data.event?.id,
        hours: price.hours,
        matchId: data.event?.nextMatch?.id,
        package: choice,
      },
      {
        onError: (error) =>
          Alert.alert("Request not sent", errorText(error, "Try again.")),
        onSuccess: (result) => {
          if (casterNeedsPayment(result.job)) {
            pay(result.job.id);
          }
        },
      }
    );
  const step = (delta: number) => {
    setChoice("hourly");
    setHours((value) =>
      Math.min(CASTER_MAX_HOURS, Math.max(1, value + delta))
    );
  };

  if (job) {
    return (
      <View>
        <BackHeader onBack={onBack} title="Your caster" />
        <View className="rounded-xl border border-border bg-surface p-4">
          <Text className="text-sm font-semibold text-foreground">
            {casterStatusLabel(job)}
          </Text>
          <Text className="text-xs text-muted">
            {hoursText(job.requestedHours)}
            {job.priceCents > 0 ? ` · ${formatMoney(job.priceCents)}` : ""}
          </Text>
          {casterNeedsPayment(job) ? (
            <View className="mt-3 flex-row">
              <QuickAction
                label={`Pay ${formatMoney(job.priceCents)} to send`}
                loading={mode.payCaster.isPending}
                onPress={() => pay(job.id)}
                primary
              />
            </View>
          ) : null}
        </View>
      </View>
    );
  }

  return (
    <View>
      <BackHeader onBack={onBack} title="Request a caster" />
      <Text className="mb-2 text-xs text-muted">
        {casterAvailability(data.casterQuote)}
      </Text>
      <View className="gap-2">
        <View
          className={`min-h-12 flex-row items-center justify-between rounded-xl border px-3 py-2 ${
            choice === "hourly"
              ? "border-[#005c23] bg-[#005c23]/20"
              : "border-border"
          }`}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: choice === "hourly" }}
            className="flex-1"
            onPress={() => setChoice("hourly")}
          >
            <Text className="text-sm font-semibold text-foreground">
              By the hour
            </Text>
            <Text className="text-xs text-muted">
              {formatMoney(CASTER_HOURLY_CENTS)}/hr
            </Text>
          </Pressable>
          <View className="flex-row items-center">
            <Pressable
              accessibilityLabel="One hour less"
              accessibilityRole="button"
              className="h-9 w-9 items-center justify-center rounded-lg"
              disabled={hours <= 1}
              onPress={() => step(-1)}
            >
              <Text className="text-lg font-bold text-foreground">−</Text>
            </Pressable>
            <Text className="w-12 text-center text-sm font-semibold text-foreground">
              {hours} hr
            </Text>
            <Pressable
              accessibilityLabel="One hour more"
              accessibilityRole="button"
              className="h-9 w-9 items-center justify-center rounded-lg"
              disabled={hours >= CASTER_MAX_HOURS}
              onPress={() => step(1)}
            >
              <Text className="text-lg font-bold text-foreground">+</Text>
            </Pressable>
          </View>
        </View>
        {data.event ? (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: choice === "tournament" }}
            className={`min-h-12 flex-row items-center justify-between rounded-xl border px-3 py-2 ${
              choice === "tournament"
                ? "border-[#005c23] bg-[#005c23]/20"
                : "border-border"
            }`}
            onPress={() => setChoice("tournament")}
          >
            <View>
              <Text className="text-sm font-semibold text-foreground">
                {`Tournament block · ${TOURNAMENT_BLOCK_HOURS} hrs`}
              </Text>
              <Text className="text-xs text-muted">
                {`Save ${formatMoney(TOURNAMENT_BLOCK_SAVINGS_CENTS)}`}
              </Text>
            </View>
            <Text className="text-sm font-semibold text-foreground">
              {formatMoney(TOURNAMENT_BLOCK_CENTS)}
            </Text>
          </Pressable>
        ) : null}
      </View>
      <View className="mt-3 flex-row">
        <QuickAction
          label={`Pay ${formatMoney(price.priceCents)} and send`}
          loading={mode.requestCaster.isPending || mode.payCaster.isPending}
          onPress={send}
          primary
        />
      </View>
      <Text className="mt-2 text-center text-[11px] text-muted">
        You pay now. Your caster is paid after the job.
      </Text>
    </View>
  );
};

/**
 * Up to two leagues or events at this park, then the park page for the
 * rest. Leagues first: they are the reason to come back every week.
 */
export const AtThisPark = ({
  data,
  go,
}: {
  data: ActiveModeData;
  go: (href: string) => void;
}) => {
  const rows = [
    ...data.place.leagues.map((league) => ({
      href: `/leagues/${league.id}`,
      icon: "trophy-outline" as IconName,
      id: league.id,
      name: league.name,
      sub: `${leagueWhen(league.dayOfWeek, league.startTime)} · ${
        league.joined ? "Joined" : feeLabel(league.entryFeeCents)
      }`,
    })),
    ...data.place.upcoming
      .filter((item) => item.id !== data.event?.id)
      .map((item) => ({
        href: `/events/${item.id}`,
        icon: "calendar-outline" as IconName,
        id: item.id,
        name: item.name,
        sub: `${formatDateAndTime(item.startsAt)} · ${feeLabel(item.entryFeeCents)}`,
      })),
  ].slice(0, 2);
  return (
    <View className="mt-3">
      {rows.length > 0 ? (
        <View className="overflow-hidden rounded-xl border border-border bg-surface">
          {rows.map((row, index) => (
            <Pressable
              accessibilityRole="button"
              className={`flex-row items-center gap-3 px-3 py-2.5 ${
                index > 0 ? "border-t border-border" : ""
              }`}
              key={row.id}
              onPress={() => go(row.href)}
            >
              <Ionicons color="#9ca3af" name={row.icon} size={16} />
              <View className="flex-1">
                <Text
                  className="text-sm font-semibold text-foreground"
                  numberOfLines={1}
                >
                  {row.name}
                </Text>
                <Text className="text-xs text-muted" numberOfLines={1}>
                  {row.sub}
                </Text>
              </View>
              <Ionicons color="#9ca3af" name="chevron-forward" size={16} />
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
};
