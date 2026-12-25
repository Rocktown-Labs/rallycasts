import { Stack, useLocalSearchParams } from "expo-router";
import React, { useEffect, useRef } from "react";
import { ActivityIndicator, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { SignIn } from "@/components/sign-in";
import { PrimaryButton, SectionCard } from "@/components/leagues/ops-ui";
import { authClient } from "@/lib/auth-client";
import {
  usePlayerCheckIn,
  useSubmitPlayerCheckIn,
} from "@/lib/hooks/use-league-operations";
import { formatSessionWhen, leagueOpsErrorMessage } from "@/lib/league-ops";

/**
 * Player check-in from a QR code or a link. Opens at /leagues/check-in/:token.
 * Signed-out players sign in right here, so the token stays on screen and the
 * check-in runs as soon as the session turns signed-in.
 */
export default function PlayerCheckInScreen() {
  const { token } = useLocalSearchParams<{ token: string }>();
  const tokenValue = token ?? "";
  const { data: sessionData, isPending: sessionPending } = authClient.useSession();

  const detail = usePlayerCheckIn(tokenValue);
  const submit = useSubmitPlayerCheckIn(tokenValue);
  // Keyed by token: a new token on the mounted screen gets its own attempt.
  const autoTokenRef = useRef<string | null>(null);

  const data = detail.data;
  const viewer = data?.viewer;
  const session = data?.session;
  const signedIn = Boolean(sessionData?.user);
  const onRoster = viewer?.rosterStatus === "active";
  // A withdrawn player may check in again, matching the web check-in list.
  const checkedIn = Boolean(viewer?.checkIn) && viewer?.checkIn?.status !== "withdrawn";
  const opensAt = data?.opensAt ? new Date(data.opensAt) : null;
  const notOpenYet = opensAt !== null && opensAt.getTime() > Date.now() && !checkedIn;
  const closed = session ? session.status !== "active" && session.status !== "check_in" : false;
  const canCheckIn = signedIn && onRoster && !checkedIn && !closed && !notOpenYet;

  useEffect(() => {
    if (autoTokenRef.current === tokenValue || !canCheckIn) {
      return;
    }
    autoTokenRef.current = tokenValue;
    submit.mutate("link");
  }, [canCheckIn, tokenValue, submit]);

  if (detail.isLoading || sessionPending) {
    return (
      <Shell>
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator color="#005c23" />
        </View>
      </Shell>
    );
  }

  if (detail.error) {
    const message = leagueOpsErrorMessage(
      detail.error,
      "This check-in isn't available right now."
    );
    return (
      <Shell>
        <SectionCard title="Check-in unavailable" subtitle={message} />
      </Shell>
    );
  }

  if (!data || !session) {
    return null;
  }

  const when = formatSessionWhen(session.scheduledAt, null);

  return (
    <Shell>
      <SectionCard title={data.league.name} subtitle={`${session.title || `Session ${session.sessionNumber}`} · ${when}`}>
        {!signedIn ? (
          <>
            <Text className="mb-3 text-sm text-foreground">Sign in to check in to this night.</Text>
            <SignIn returnPath={`/leagues/check-in/${encodeURIComponent(tokenValue)}`} />
          </>
        ) : closed ? (
          <Text className="text-sm text-foreground">This session is closed.</Text>
        ) : notOpenYet && opensAt ? (
          <Text className="text-sm text-foreground">
            Check-in opens {formatSessionWhen(opensAt.toISOString(), null)}.
          </Text>
        ) : !onRoster ? (
          <Text className="text-sm text-foreground">
            Your account isn't on this league's roster yet. Talk to the organizer or use the join link.
          </Text>
        ) : checkedIn ? (
          <Text className="text-sm font-semibold text-foreground">
            You're checked in{session.currentRound > 0 ? ` for Round ${session.currentRound}` : ""}.
          </Text>
        ) : (
          <>
            <Text className="mb-3 text-sm text-foreground">{session.checkedInCount} checked in so far.</Text>
            <PrimaryButton label="Check in" loading={submit.isPending} onPress={() => submit.mutate("link")} />
            {submit.error ? (
              <Text className="mt-2 text-xs text-red-400">
                {leagueOpsErrorMessage(submit.error, "Check-in failed. Try again.")}
              </Text>
            ) : null}
          </>
        )}
      </SectionCard>
    </Shell>
  );
}

const Shell = ({ children }: { children: React.ReactNode }) => (
  <SafeAreaView edges={["bottom"]} className="flex-1 bg-background">
    <Stack.Screen options={{ title: "Check in" }} />
    <View className="flex-1 p-4">{children}</View>
  </SafeAreaView>
);
