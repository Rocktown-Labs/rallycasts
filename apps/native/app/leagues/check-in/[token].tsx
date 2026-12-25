import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import React, { useEffect, useRef } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { PrimaryButton, SectionCard } from "@/components/leagues/ops-ui";
import { authClient } from "@/lib/auth-client";
import {
  usePlayerCheckIn,
  useSubmitPlayerCheckIn,
} from "@/lib/hooks/use-league-operations";
import { formatSessionWhen, leagueOpsErrorMessage } from "@/lib/league-ops";

/**
 * Player check-in from a QR code or a link. Opens at /leagues/check-in/:token.
 * Signed-out players are sent to sign in and come back to this page.
 */
export default function PlayerCheckInScreen() {
  const router = useRouter();
  const { token } = useLocalSearchParams<{ token: string }>();
  const tokenValue = token ?? "";
  const { data: sessionData, isPending: sessionPending } = authClient.useSession();

  const detail = usePlayerCheckIn(tokenValue);
  const submit = useSubmitPlayerCheckIn(tokenValue);
  // Auto check-in runs once per token, so a re-render can't submit it twice.
  const autoTried = useRef(false);

  const viewer = detail.data?.viewer;
  const signedIn = Boolean(sessionData?.user);
  const onRoster = viewer?.rosterStatus === "active";
  const alreadyIn = Boolean(viewer?.checkIn);

  useEffect(() => {
    if (autoTried.current || !detail.data || !signedIn || !onRoster || alreadyIn) {
      return;
    }
    autoTried.current = true;
    submit.mutate("link");
  }, [detail.data, signedIn, onRoster, alreadyIn, submit]);

  const goSignIn = () => router.push("/sign-in");

  if (detail.isLoading || sessionPending) {
    return (
      <SafeAreaView edges={["bottom"]} className="flex-1 items-center justify-center bg-background">
        <Stack.Screen options={{ title: "Check in" }} />
        <ActivityIndicator color="#005c23" />
      </SafeAreaView>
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

  const data = detail.data;
  if (!data) {
    return null;
  }
  const session = data.session;
  const opensAt = data.opensAt ? new Date(data.opensAt) : null;
  const notOpenYet = opensAt !== null && opensAt.getTime() > Date.now() && !alreadyIn;
  const closed = session.status !== "active" && session.status !== "check_in";

  return (
    <Shell>
      <SectionCard
        title={data.league.name}
        subtitle={`${session.title || `Session ${session.sessionNumber}`} · ${formatSessionWhen(session.scheduledAt, null)}`}
      >
        {!signedIn ? (
          <>
            <Text className="mb-3 text-sm text-foreground">Sign in to check in to this night.</Text>
            <PrimaryButton label="Sign in to check in" onPress={goSignIn} />
          </>
        ) : closed ? (
          <Text className="text-sm text-foreground">This session is closed.</Text>
        ) : notOpenYet ? (
          <Text className="text-sm text-foreground">
            Check-in opens {formatSessionWhen(opensAt.toISOString(), null)}.
          </Text>
        ) : !onRoster ? (
          <Text className="text-sm text-foreground">
            Your account isn't on this league's roster yet. Talk to the organizer or use the join link.
          </Text>
        ) : alreadyIn ? (
          <Text className="text-sm font-semibold text-foreground">
            You're checked in{session.currentRound > 0 ? ` for Round ${session.currentRound}` : ""}.
          </Text>
        ) : (
          <>
            <Text className="mb-3 text-sm text-foreground">
              {session.checkedInCount} checked in so far.
            </Text>
            <PrimaryButton
              label="Check in"
              loading={submit.isPending}
              onPress={() => submit.mutate("link")}
            />
            {submit.error ? (
              <Text className="mt-2 text-xs text-red-400">
                {leagueOpsErrorMessage(submit.error, "Check-in failed. Try again.")}
              </Text>
            ) : null}
          </>
        )}
      </SectionCard>
      {signedIn ? (
        <Pressable accessibilityRole="button" onPress={() => router.back()} className="items-center py-3">
          <Text className="text-xs text-muted">Back</Text>
        </Pressable>
      ) : null}
    </Shell>
  );
}

const Shell = ({ children }: { children: React.ReactNode }) => (
  <SafeAreaView edges={["bottom"]} className="flex-1 bg-background">
    <Stack.Screen options={{ title: "Check in" }} />
    <View className="flex-1 p-4">{children}</View>
  </SafeAreaView>
);
