import { useRouter } from "expo-router";
import React, { useEffect, useState } from "react";
import { Modal, Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { OPS_GREEN } from "@/components/leagues/ops-ui";
import {
  activeBarText,
  clockOffsetMs,
  formatCountdown,
  isInsideVenue,
  leagueIsOn,
  livePhase,
  sheetKicker,
  venueLine,
  type ActiveModeData,
} from "@/lib/active-mode";
import { useActiveMode } from "@/lib/hooks/use-active-mode";
import { useTabContentInset } from "@/lib/tab-bar-inset";

import {
  AtThisPark,
  CasterView,
  ChallengeView,
  EventTiles,
  HeatCard,
  ParkTiles,
  QuickAction,
  TournamentCard,
  type SheetView,
} from "./active-mode-sections";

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

/** "Live" with a red dot, or a countdown to the start. */
const statusLine = (data: ActiveModeData, now: number) => {
  const { event, league, venue } = data;
  if (event && event.viewer.state !== "finished") {
    const live = livePhase(event, now) === "live";
    return {
      live,
      text: live
        ? `Live · ${venue.name}`
        : `Starts in ${formatCountdown(Date.parse(event.startsAt) - now)} · ${venue.name}`,
    };
  }
  if (league) {
    const live = leagueIsOn(league, now);
    return {
      live,
      text: live
        ? `Week ${league.sessionNumber} is on · ${venue.name}`
        : `Week ${league.sessionNumber} in ${formatCountdown(
            Date.parse(league.scheduledAt) - now
          )} · ${venue.name}`,
    };
  }
  return { live: false, text: venueLine(data) };
};

/**
 * A short bottom sheet, not a full page: header, one status card and four
 * tiles. Challenge and caster open in place with a back arrow.
 */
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
  const [view, setView] = useState<SheetView>("home");
  const { event, league, venue } = data;
  const status = statusLine(data, now);
  const home = () => setView("home");

  const go = (href: string) => {
    onClose();
    router.push(href as never);
  };

  return (
    <Modal
      animationType="slide"
      onRequestClose={onClose}
      presentationStyle="overFullScreen"
      transparent
      visible
    >
      <View className="flex-1 justify-end">
        <Pressable
          accessibilityLabel="Close"
          accessibilityRole="button"
          className="absolute inset-0 bg-black/50"
          onPress={onClose}
        />
        <View
          className="rounded-t-3xl border-t border-border bg-background"
          style={{ maxHeight: "85%", paddingBottom: insets.bottom + 12 }}
        >
          <View className="items-center pt-2">
            <View className="h-1 w-10 rounded-full bg-border" />
          </View>
          <View className="flex-row items-start justify-between px-5 pb-3 pt-3">
            <View className="flex-1 pr-3">
              <Text className="text-[11px] font-semibold uppercase text-muted">
                {sheetKicker(data)}
              </Text>
              <Text
                className="mt-0.5 text-lg font-bold text-foreground"
                numberOfLines={1}
              >
                {event?.name ?? league?.name ?? venue.name}
              </Text>
              <View className="mt-0.5 flex-row items-center gap-1.5">
                {status.live ? (
                  <View
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: LIVE_RED }}
                  />
                ) : null}
                <Text
                  className="flex-1 text-xs text-muted"
                  numberOfLines={1}
                  style={{ fontVariant: ["tabular-nums"] }}
                >
                  {status.text}
                </Text>
              </View>
            </View>
            <Pressable accessibilityRole="button" hitSlop={12} onPress={onClose}>
              <Text className="text-sm font-semibold text-foreground">Done</Text>
            </Pressable>
          </View>

          <ScrollView
            className="px-5"
            contentContainerStyle={{ paddingBottom: 8 }}
            keyboardShouldPersistTaps="handled"
          >
            {view === "challenge" ? (
              <ChallengeView data={data} mode={mode} onBack={home} />
            ) : null}
            {view === "caster" ? (
              <CasterView data={data} mode={mode} onBack={home} />
            ) : null}
            {view === "home" && event ? (
              <>
                <TournamentCard event={event} go={go} mode={mode} />
                <View className="mt-3">
                  <EventTiles
                    data={data}
                    event={event}
                    go={go}
                    mode={mode}
                    onView={setView}
                  />
                </View>
                <View className="mt-3 flex-row">
                  <QuickAction
                    label="Event page"
                    onPress={() => go(`/events/${event.id}`)}
                  />
                </View>
              </>
            ) : null}
            {view === "home" && !event ? (
              <>
                <HeatCard data={data} hour={new Date(now).getHours()} />
                <View className="mt-3">
                  <ParkTiles data={data} go={go} mode={mode} onView={setView} />
                </View>
                {league ? (
                  <View className="mt-3 flex-row">
                    <QuickAction
                      label="League night"
                      onPress={() => go(`/leagues/${league.id}`)}
                    />
                  </View>
                ) : (
                  <AtThisPark data={data} go={go} />
                )}
                <View className="mt-3 flex-row gap-2">
                  <QuickAction
                    label="Park page"
                    onPress={() => go(`/venues/${data.venue.id}`)}
                  />
                  <QuickAction
                    label="Hide me today"
                    onPress={() => {
                      void mode.hideForToday();
                      onClose();
                    }}
                  />
                </View>
              </>
            ) : null}
            {view === "home" && event ? (
              <Pressable
                accessibilityRole="button"
                className="mt-3 items-center rounded-lg py-2"
                onPress={() => {
                  void mode.hideForToday();
                  onClose();
                }}
              >
                <Text className="text-xs text-muted">Hide me for today</Text>
              </Pressable>
            ) : null}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
};

/**
 * Active Mode bar: a slim card above the tab bar that appears when the player
 * is inside a park's geofence. Being inside is the check-in; walking out
 * takes it away. Tapping it opens quick actions for the park, or for the
 * tournament or league night happening there.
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
