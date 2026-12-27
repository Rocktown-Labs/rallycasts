import * as WebBrowser from "expo-web-browser";
import React, { useState } from "react";
import { ActivityIndicator, Alert, Pressable, Text, View } from "react-native";

import { OPS_GREEN } from "@/components/leagues/ops-ui";
import {
  buildScoreSubmission,
  busyLevel,
  busyNowLabel,
  casterAvailability,
  casterNeedsPayment,
  casterOptions,
  casterStatusLabel,
  confirmSubmission,
  feeLabel,
  formatMoney,
  hiddenPlayersNote,
  hourLabel,
  leagueWhen,
  MATCH_MODES,
  matchupLabel,
  peakHourLabel,
  scheduleRowLabel,
  tournamentCard,
  type ActiveModeData,
  type ActiveModeEvent,
  type ActiveModeNextMatch,
  type CasterPackage,
  type MatchMode,
} from "@/lib/active-mode";
import type { useActiveMode } from "@/lib/hooks/use-active-mode";

type ActiveMode = ReturnType<typeof useActiveMode>;

const LEVEL_OPACITY = [0.08, 0.3, 0.5, 0.75, 1] as const;

const errorText = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback;

const timeLabel = (iso: string) =>
  new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

const hoursText = (hours: number) => `${hours} hr${hours === 1 ? "" : "s"}`;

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

const Chip = ({
  label,
  onPress,
  selected,
}: {
  label: string;
  onPress: () => void;
  selected: boolean;
}) => (
  <Pressable
    accessibilityRole="button"
    accessibilityState={{ selected }}
    className={`rounded-lg border px-3 py-1.5 ${
      selected ? "border-[#005c23] bg-[#005c23]" : "border-border"
    }`}
    onPress={onPress}
  >
    <Text
      className={`text-xs font-semibold ${
        selected ? "text-white" : "text-foreground"
      }`}
    >
      {label}
    </Text>
  </Pressable>
);

const SectionTitle = ({ children }: { children: React.ReactNode }) => (
  <Text className="mt-6 text-sm font-bold text-foreground">{children}</Text>
);

const Row = ({
  left,
  onPress,
  right,
  sub,
}: {
  left: string;
  onPress?: () => void;
  right?: string;
  sub?: string;
}) => (
  <Pressable
    accessibilityRole={onPress ? "button" : undefined}
    className="flex-row items-center gap-3 border-t border-border py-2"
    disabled={!onPress}
    onPress={onPress}
  >
    <View className="flex-1">
      <Text className="text-sm font-semibold text-foreground" numberOfLines={1}>
        {left}
      </Text>
      {sub ? (
        <Text className="text-xs text-muted" numberOfLines={1}>
          {sub}
        </Text>
      ) : null}
    </View>
    {right ? (
      <Text
        className="text-xs font-semibold text-foreground"
        style={{ fontVariant: ["tabular-nums"] }}
      >
        {right}
      </Text>
    ) : null}
  </Pressable>
);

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
        className="h-10 w-10 items-center justify-center"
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
        className="h-10 w-10 items-center justify-center"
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
    <View className="mt-3 rounded-xl border border-border bg-background p-3">
      <Text className="text-xs font-semibold text-foreground">Final score</Text>
      <View className="mt-2 flex-row gap-2">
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

/** The state-driven card: where the player stands and the one thing to do. */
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
  const { losses, wins } = event.viewer.record;

  const checkIn = () =>
    mode.eventCheckIn.mutate(event.id, {
      onError: (error) =>
        Alert.alert("Check-in failed", errorText(error, "Try again.")),
    });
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
  if (card.action === "check_in") {
    primary = (
      <QuickAction
        label={card.actionLabel ?? "Check in"}
        loading={mode.eventCheckIn.isPending}
        onPress={checkIn}
        primary
      />
    );
  } else if (card.action === "report_score" && match) {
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
  } else if (card.action === "bracket") {
    primary = (
      <QuickAction
        label={card.actionLabel ?? "See bracket"}
        onPress={() => go(`/events/${event.id}/bracket`)}
        primary
      />
    );
  }

  return (
    <View className="mt-3 rounded-2xl border border-border bg-surface p-4">
      <Text className="text-base font-bold text-foreground">{card.title}</Text>
      {card.detail ? (
        <Text className="mt-1 text-sm text-muted">{card.detail}</Text>
      ) : null}
      {wins + losses > 0 || event.viewer.rank ? (
        <Text
          className="mt-2 text-xs font-semibold text-foreground"
          style={{ fontVariant: ["tabular-nums"] }}
        >
          {wins}–{losses}
          {event.viewer.rank ? ` · #${event.viewer.rank} in standings` : ""}
        </Text>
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

/** My matches, courts in use and the top of the standings. */
export const TournamentDetails = ({
  event,
  go,
}: {
  event: ActiveModeEvent;
  go: (href: string) => void;
}) => (
  <>
    {event.schedule.length > 0 ? (
      <>
        <SectionTitle>Your matches</SectionTitle>
        <View className="mt-2">
          {event.schedule.map((row) => (
            <Row
              key={row.id}
              left={`R${row.round} vs ${row.opponentLabel ?? "TBD"}`}
              right={
                row.scheduledAt && !row.score && row.status === "scheduled"
                  ? timeLabel(row.scheduledAt)
                  : scheduleRowLabel(row)
              }
            />
          ))}
        </View>
      </>
    ) : null}
    {event.courts.length > 0 ? (
      <>
        <SectionTitle>On the courts</SectionTitle>
        <View className="mt-2">
          {event.courts.map((court) => (
            <Row
              key={court.matchId}
              left={`${court.sideOne} vs ${court.sideTwo}`}
              right={court.status === "in_progress" ? "Playing" : "Next"}
              sub={court.mine ? `${court.courtLabel} · You` : court.courtLabel}
            />
          ))}
        </View>
      </>
    ) : null}
    {event.standings.length > 0 ? (
      <>
        <SectionTitle>Standings</SectionTitle>
        <View className="mt-2">
          {event.standings.map((row) => (
            <Row
              key={row.userId}
              left={`${row.rank}. ${row.name}`}
              right={`${row.wins}–${row.losses}`}
            />
          ))}
        </View>
      </>
    ) : null}
    <View className="mt-3 flex-row gap-2">
      <QuickAction
        label={
          event.bracketType === "round_robin" ? "Full standings" : "Bracket"
        }
        onPress={() => go(`/events/${event.id}/bracket`)}
      />
      <QuickAction
        label="Schedule"
        onPress={() => go(`/events/${event.id}`)}
      />
    </View>
  </>
);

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
        onError: (error) =>
          Alert.alert("Could not update", errorText(error, "Try again.")),
      }
    );
  return (
    <View className="mt-4 rounded-2xl border border-border bg-surface p-3">
      <Text className="text-sm font-semibold text-foreground">
        {on ? "You're looking for a game" : "Looking for a game?"}
      </Text>
      <Text className="mt-0.5 text-xs text-muted">
        {on
          ? `Until ${timeLabel(data.viewerLookingUntil ?? "")}. Players here see your name.`
          : "Players here see your name for 45 minutes."}
      </Text>
      <View className="mt-2 flex-row flex-wrap items-center gap-2">
        {on
          ? null
          : MATCH_MODES.map((option) => (
              <Chip
                key={option.value}
                label={option.label}
                onPress={() => setMatchMode(option.value)}
                selected={matchMode === option.value}
              />
            ))}
      </View>
      <View className="mt-2 flex-row">
        <QuickAction
          label={on ? "Stop looking" : "I'm looking"}
          loading={mode.setLooking.isPending}
          onPress={toggle}
          primary={!on}
        />
      </View>
    </View>
  );
};

export const HiddenPlayersNote = ({ data }: { data: ActiveModeData }) => {
  const note = hiddenPlayersNote(
    data.playersHereCount,
    data.playersHere.length
  );
  return note ? <Text className="mt-2 text-xs text-muted">{note}</Text> : null;
};

/** 24 flat green cells for today's weekday, current hour outlined. */
export const BusyHours = ({ busy, hour }: { busy: number[]; hour: number }) => {
  const peak = peakHourLabel(busy);
  return (
    <>
      <SectionTitle>How busy it gets</SectionTitle>
      <Text className="mt-1 text-xs text-muted">
        {busyNowLabel(busy, hour)}
        {peak ? ` · ${peak}` : ""}
      </Text>
      <View className="mt-2 flex-row gap-0.5">
        {busy.map((value, index) => (
          <View
            className="h-6 flex-1"
            // oxlint-disable-next-line no-array-index-key -- One cell per hour.
            key={index}
            style={{
              backgroundColor: OPS_GREEN,
              borderColor: "#ffffff",
              borderWidth: index === hour ? 1 : 0,
              opacity: LEVEL_OPACITY[busyLevel(value)],
            }}
          />
        ))}
      </View>
      <View className="mt-1 flex-row justify-between">
        {[6, 12, 18, 23].map((label) => (
          <Text className="text-[10px] text-muted" key={label}>
            {hourLabel(label)}
          </Text>
        ))}
      </View>
    </>
  );
};

/** Leagues that play here and what's coming up in the next 30 days. */
export const HereAtThisPark = ({
  data,
  go,
}: {
  data: ActiveModeData;
  go: (href: string) => void;
}) => {
  const { leagues, upcoming } = data.place;
  return (
    <>
      <SectionTitle>Here at {data.venue.name}</SectionTitle>
      {leagues.length === 0 && upcoming.length === 0 ? (
        <Text className="mt-2 text-xs text-muted">
          No leagues or events here yet.
        </Text>
      ) : null}
      <View className="mt-2">
        {leagues.map((league) => (
          <Row
            key={league.id}
            left={league.name}
            onPress={() => go(`/leagues/${league.id}`)}
            right={league.joined ? "Joined" : "View"}
            sub={`League · ${matchupLabel(league.matchupType)} · ${leagueWhen(
              league.dayOfWeek,
              league.startTime
            )} · ${feeLabel(league.entryFeeCents)}`}
          />
        ))}
      </View>
      {upcoming.length > 0 ? (
        <>
          <Text className="mt-3 text-xs font-semibold text-muted">
            Coming up
          </Text>
          <View className="mt-1">
            {upcoming.map((item) => (
              <Row
                key={item.id}
                left={item.name}
                onPress={() => go(`/events/${item.id}`)}
                right="View"
                sub={`${new Date(item.startsAt).toLocaleString([], {
                  day: "numeric",
                  hour: "numeric",
                  minute: "2-digit",
                  month: "short",
                  weekday: "short",
                })} · ${feeLabel(item.entryFeeCents)}`}
              />
            ))}
          </View>
        </>
      ) : null}
    </>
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
  const selected =
    options.find((option) => option.id === choice) ?? options[0];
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
        onError: (error) =>
          Alert.alert("Request not sent", errorText(error, "Try again.")),
        onSuccess: (result) => {
          setPicking(false);
          if (casterNeedsPayment(result.job)) {
            pay(result.job.id);
          }
        },
      }
    );
  };

  if (job) {
    return (
      <View className="mt-4 rounded-2xl border border-border bg-surface p-3">
        <Text className="text-sm font-semibold text-foreground">
          {casterStatusLabel(job)}
        </Text>
        <Text className="text-xs text-muted">
          {hoursText(job.requestedHours)}
          {job.priceCents > 0 ? ` · ${formatMoney(job.priceCents)}` : ""}
        </Text>
        {casterNeedsPayment(job) ? (
          <View className="mt-2 flex-row">
            <QuickAction
              label={`Pay ${formatMoney(job.priceCents)} to send`}
              loading={mode.payCaster.isPending}
              onPress={() => pay(job.id)}
              primary
            />
          </View>
        ) : null}
      </View>
    );
  }

  return (
    <View className="mt-4 rounded-2xl border border-border bg-surface p-3">
      <Text className="text-sm font-semibold text-foreground">
        Get this filmed
      </Text>
      <Text className="text-xs text-muted">
        {casterAvailability(data.casterQuote)}
      </Text>
      {picking ? (
        <>
          <View className="mt-3 gap-2">
            {options.map((option) => (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: selected?.id === option.id }}
                className={`flex-row items-center justify-between rounded-xl border px-3 py-2.5 ${
                  selected?.id === option.id
                    ? "border-[#005c23]"
                    : "border-border"
                }`}
                key={option.id}
                onPress={() => setChoice(option.id)}
              >
                <Text className="text-sm font-semibold text-foreground">
                  {option.label}
                  <Text className="font-normal text-muted">
                    {` · ${hoursText(option.hours)}`}
                  </Text>
                </Text>
                <Text className="text-xs text-muted">{option.priceLabel}</Text>
              </Pressable>
            ))}
          </View>
          <View className="mt-2 flex-row gap-2">
            <QuickAction label="Cancel" onPress={() => setPicking(false)} />
            <QuickAction
              label="Send request"
              loading={mode.requestCaster.isPending || mode.payCaster.isPending}
              onPress={send}
              primary
            />
          </View>
        </>
      ) : (
        <View className="mt-2 flex-row">
          <QuickAction
            label="Request a caster"
            onPress={() => setPicking(true)}
          />
        </View>
      )}
    </View>
  );
};
