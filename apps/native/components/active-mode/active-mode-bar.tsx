import { Image } from "expo-image";
import { useRouter } from "expo-router";
import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { OPS_GREEN } from "@/components/leagues/ops-ui";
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
  type ActiveModeData,
  type ActiveModePlayer,
} from "@/lib/active-mode";
import { useActiveMode } from "@/lib/hooks/use-active-mode";
import { useTabContentInset } from "@/lib/tab-bar-inset";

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
    const timer = setInterval(() => setNow(Date.now() + offset), 1000);
    return () => clearInterval(timer);
  }, [serverTime, tick]);
  return now;
};

const timeLabel = (iso: string) =>
  new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

const QuickAction = ({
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
    className={`min-w-[47%] flex-1 items-center rounded-xl border px-3 py-3 ${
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
      >
        {label}
      </Text>
    )}
  </Pressable>
);

const Countdown = ({ ms }: { ms: number }) => {
  const parts = countdownParts(ms);
  const tiles: Array<[string, string]> = [
    [parts.hours, "hrs"],
    [parts.minutes, "min"],
    [parts.seconds, "sec"],
  ];
  return (
    <View
      accessibilityLabel={`Starts in ${parts.hours} hours ${parts.minutes} minutes`}
      className="mt-3 flex-row gap-2"
    >
      {tiles.map(([value, label]) => (
        <View
          className="flex-1 items-center rounded-xl border border-border bg-background py-2"
          key={label}
        >
          <Text
            className="text-2xl font-bold text-foreground"
            style={{ fontVariant: ["tabular-nums"] }}
          >
            {value}
          </Text>
          <Text className="text-[11px] text-muted">{label}</Text>
        </View>
      ))}
    </View>
  );
};

const PlayerRow = ({
  now,
  onChallenge,
  onOpen,
  player,
}: {
  now: number;
  onChallenge: () => void;
  onOpen: () => void;
  player: ActiveModePlayer;
}) => (
  <View className="flex-row items-center gap-3 border-t border-border py-2.5">
    <Pressable
      accessibilityRole="button"
      className="flex-1 flex-row items-center gap-3"
      onPress={onOpen}
    >
      {player.image ? (
        <Image
          contentFit="cover"
          source={{ uri: player.image }}
          style={{ borderRadius: 18, height: 36, width: 36 }}
        />
      ) : (
        <View className="h-9 w-9 items-center justify-center rounded-full bg-background">
          <Text className="text-xs font-bold text-foreground">
            {initials(player.name)}
          </Text>
        </View>
      )}
      <View className="flex-1">
        <Text className="text-sm font-semibold text-foreground" numberOfLines={1}>
          {player.name}
        </Text>
        <Text className="text-xs text-muted">{hereFor(player.enteredAt, now)}</Text>
      </View>
    </Pressable>
    <Pressable
      accessibilityLabel={`Challenge ${player.name}`}
      accessibilityRole="button"
      className="rounded-full px-3 py-1.5"
      onPress={onChallenge}
      style={{ backgroundColor: OPS_GREEN }}
    >
      <Text className="text-xs font-semibold text-white">Challenge</Text>
    </Pressable>
  </View>
);

const ActiveModeSheet = ({
  data,
  mode,
  now,
  onClose,
}: {
  data: ActiveModeData;
  mode: ReturnType<typeof useActiveMode>;
  now: number;
  onClose: () => void;
}) => {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [target, setTarget] = useState<ActiveModePlayer | null>(null);
  const { event, league, venue } = data;

  const go = (href: string) => {
    onClose();
    router.push(href as never);
  };

  const toggleHere = () => {
    const mutation = data.viewerHere ? mode.checkOut : mode.checkIn;
    mutation.mutate(venue.id, {
      onError: (error) =>
        Alert.alert("Could not update", error instanceof Error ? error.message : ""),
    });
  };

  const sendChallenge = (player: ActiveModePlayer, minutesFromNow: number) => {
    mode.challenge.mutate(
      {
        challengedUserId: player.id,
        minutesFromNow,
        venueId: venue.id,
        venueLabel: venue.name,
      },
      {
        onError: (error) =>
          Alert.alert(
            "Challenge not sent",
            error instanceof Error ? error.message : "Try again in a moment."
          ),
        onSuccess: () => {
          setTarget(null);
          Alert.alert("Challenge sent", `${player.name} will get a notification.`);
        },
      }
    );
  };

  const phase = event ? livePhase(event, now) : null;
  const leagueStarts = league ? Date.parse(league.scheduledAt) : 0;
  const leagueLive = Boolean(league && leagueIsOn(league, now));
  const hereLabel = data.viewerHere ? "Leave" : "I'm here";
  const herePending = mode.checkIn.isPending || mode.checkOut.isPending;

  return (
    <Modal
      animationType="slide"
      onRequestClose={onClose}
      presentationStyle="pageSheet"
      visible
    >
      <View className="flex-1 bg-background">
        <View className="flex-row items-start justify-between border-b border-border px-5 pb-3 pt-5">
          <View className="flex-1 pr-3">
            <Text className="text-xs font-semibold uppercase text-muted">
              {sheetKicker(data)}
            </Text>
            <Text className="mt-0.5 text-xl font-bold text-foreground">
              {event?.name ?? league?.name ?? venue.name}
            </Text>
            <Text className="mt-0.5 text-xs text-muted">
              {venue.name}
              {venue.courtCount ? ` · ${venue.courtCount} courts` : ""}
            </Text>
          </View>
          <Pressable accessibilityRole="button" hitSlop={12} onPress={onClose}>
            <Text className="text-sm font-semibold text-foreground">Done</Text>
          </Pressable>
        </View>

        <ScrollView
          contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
          className="flex-1 px-5"
        >
          {event ? (
            <View className="mt-4 rounded-2xl border border-border bg-surface p-4">
              {registrationLabel(event.viewer) ? (
                <Text className="text-xs font-semibold text-foreground">
                  {registrationLabel(event.viewer)}
                </Text>
              ) : null}
              {phase === "live" ? (
                <View className="mt-1 flex-row items-center gap-2">
                  <View
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: LIVE_RED }}
                  />
                  <Text className="text-sm font-semibold text-foreground">Live now</Text>
                </View>
              ) : (
                <Countdown ms={Date.parse(event.startsAt) - now} />
              )}
              <Text className="mt-3 text-xs text-muted">
                {startsLine(
                  phase ?? "upcoming",
                  timeLabel(event.startsAt),
                  timeLabel(event.checkInOpensAt)
                )}
              </Text>
              {event.nextMatch ? (
                <View className="mt-3 rounded-xl border border-border bg-background p-3">
                  <Text className="text-xs text-muted">
                    {phase === "live" ? "Your next match" : "Your first match"}
                  </Text>
                  <Text className="mt-0.5 text-sm font-semibold text-foreground">
                    vs {event.nextMatch.opponentLabel ?? "TBD"}
                  </Text>
                  <Text className="text-xs text-muted">
                    Round {event.nextMatch.round}
                    {event.nextMatch.courtLabel ? ` · ${event.nextMatch.courtLabel}` : ""}
                  </Text>
                </View>
              ) : null}
            </View>
          ) : league ? (
            <View className="mt-4 rounded-2xl border border-border bg-surface p-4">
              <Text className="text-xs font-semibold text-foreground">
                Week {league.sessionNumber}
              </Text>
              {leagueLive ? (
                <Text className="mt-1 text-sm font-semibold text-foreground">
                  On now
                </Text>
              ) : (
                <Countdown ms={leagueStarts - now} />
              )}
              <Text className="mt-3 text-xs text-muted">
                Starts {timeLabel(league.scheduledAt)}
              </Text>
            </View>
          ) : null}

          <View className="mt-4 flex-row flex-wrap gap-2">
            <QuickAction
              label={hereLabel}
              loading={herePending}
              onPress={toggleHere}
              primary={!data.viewerHere}
            />
            {event ? (
              <>
                {event.eventType === "tournament" ? (
                  <QuickAction
                    label="Bracket"
                    onPress={() => go(`/events/${event.id}/bracket`)}
                  />
                ) : null}
                <QuickAction label="Event" onPress={() => go(`/events/${event.id}`)} />
              </>
            ) : league ? (
              <QuickAction label="League" onPress={() => go(`/leagues/${league.id}`)} />
            ) : (
              <QuickAction label="Events" onPress={() => go("/(tabs)/events")} />
            )}
            <QuickAction label="Park page" onPress={() => go(`/venues/${venue.id}`)} />
          </View>

          <Text className="mt-6 text-sm font-bold text-foreground">
            Players here · {data.playersHereCount}
          </Text>
          {data.playersHere.length === 0 ? (
            <Text className="mt-2 text-xs text-muted">
              {EMPTY_PLAYERS_HINT}
            </Text>
          ) : (
            <View className="mt-2">
              {data.playersHere.map((player) => (
                <View key={player.id}>
                  <PlayerRow
                    now={now}
                    onChallenge={() => setTarget(player)}
                    onOpen={() =>
                      player.username ? go(`/players/${player.username}`) : undefined
                    }
                    player={player}
                  />
                  {target?.id === player.id ? (
                    <View className="mb-2 rounded-xl border border-border bg-surface p-3">
                      <Text className="text-xs text-muted">
                        Play {player.name} here, singles:
                      </Text>
                      <View className="mt-2 flex-row flex-wrap gap-2">
                        {CHALLENGE_DELAYS.map((option) => (
                          <Pressable
                            accessibilityRole="button"
                            className="rounded-lg px-3 py-2"
                            disabled={mode.challenge.isPending}
                            key={option.minutes}
                            onPress={() => sendChallenge(player, option.minutes)}
                            style={{ backgroundColor: OPS_GREEN }}
                          >
                            <Text className="text-xs font-semibold text-white">
                              {option.label}
                            </Text>
                          </Pressable>
                        ))}
                        <Pressable
                          accessibilityRole="button"
                          className="rounded-lg border border-border px-3 py-2"
                          onPress={() => setTarget(null)}
                        >
                          <Text className="text-xs font-semibold text-foreground">
                            Cancel
                          </Text>
                        </Pressable>
                      </View>
                    </View>
                  ) : null}
                </View>
              ))}
            </View>
          )}

          <Pressable
            accessibilityRole="button"
            className="mt-6 items-center py-2"
            onPress={() => {
              void mode.hideForToday();
              onClose();
            }}
          >
            <Text className="text-xs text-muted">Hide for today</Text>
          </Pressable>
        </ScrollView>
      </View>
    </Modal>
  );
};

/**
 * Active Mode bar: a slim card above the tab bar that appears when the player
 * is inside a park's geofence. Tapping it opens quick actions for the park,
 * or for the tournament or league night happening there.
 */
export const ActiveModeBar = () => {
  const mode = useActiveMode();
  const [open, setOpen] = useState(false);
  const bottom = useTabContentInset();
  const data = isInsideVenue(mode.data) ? mode.data : null;
  const counting = Boolean(
    data && (data.event || data.league) && !mode.hidden
  );
  const now = useServerNow(data?.serverTime, counting || open);

  if (!data || mode.hidden) {
    return null;
  }

  const text = activeBarText(data, now);

  return (
    <>
      <Pressable
        accessibilityHint="Opens quick actions for this park"
        accessibilityLabel={`${text.title}, ${text.subtitle}`}
        accessibilityRole="button"
        className="absolute left-3 right-3 flex-row items-center gap-3 rounded-2xl border border-border bg-surface px-4 py-3"
        onPress={() => setOpen(true)}
        style={{ bottom: bottom - 16 }}
      >
        <View
          className="h-2 w-2 rounded-full"
          style={{ backgroundColor: text.dot === "live" ? LIVE_RED : OPS_GREEN }}
        />
        <View className="flex-1">
          <Text className="text-sm font-semibold text-foreground" numberOfLines={1}>
            {text.title}
          </Text>
          <Text
            className="text-xs text-muted"
            numberOfLines={1}
            style={{ fontVariant: ["tabular-nums"] }}
          >
            {text.subtitle}
          </Text>
        </View>
        <View className="rounded-full px-3 py-1.5" style={{ backgroundColor: OPS_GREEN }}>
          <Text className="text-xs font-semibold text-white">Open</Text>
        </View>
      </Pressable>
      {open ? (
        <ActiveModeSheet data={data} mode={mode} now={now} onClose={() => setOpen(false)} />
      ) : null}
    </>
  );
};
