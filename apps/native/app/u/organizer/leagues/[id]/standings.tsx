import { Stack, useLocalSearchParams } from "expo-router";
import React, { useState } from "react";
import {
  ActivityIndicator,
  Modal,
  ScrollView,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import {
  EmptyNote,
  Field,
  GhostButton,
  Pill,
  PrimaryButton,
  SectionCard,
  StatusLine,
} from "@/components/leagues/ops-ui";
import { StepDeltaBadge } from "@/components/leagues/step-delta";
import { useLeague } from "@/lib/hooks/use-leagues";
import {
  type LeagueStandingRow,
  useAdjustLadderStep,
  useLeagueStandingsView,
  useRecomputeStandings,
} from "@/lib/hooks/use-league-operations";
import { leagueOpsErrorMessage } from "@/lib/league-ops";

export default function OrganizerStandingsScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const leagueId = id ?? "";

  const [divisionId, setDivisionId] = useState<string | null>(null);
  const [eligibleOnly, setEligibleOnly] = useState(false);
  const [status, setStatus] = useState<{
    message: string;
    tone: "error" | "info";
  } | null>(null);
  const [adjustTarget, setAdjustTarget] = useState<LeagueStandingRow | null>(
    null
  );
  const [stepInput, setStepInput] = useState("");

  const league = useLeague(leagueId);
  const standingsQuery = useLeagueStandingsView(leagueId, {
    divisionId,
    includeIneligible: !eligibleOnly,
  });
  const recompute = useRecomputeStandings(leagueId);
  const adjustStep = useAdjustLadderStep(leagueId);

  const isLadder = league.data?.league.containerType === "ladder";
  const stepFloor = league.data?.league.ladderStepFloor ?? 10;
  const divisions = standingsQuery.data?.divisions ?? [];
  const rows = standingsQuery.data?.standings ?? [];

  const handleRecompute = () => {
    recompute.mutate(undefined, {
      onError: (err) =>
        setStatus({ message: leagueOpsErrorMessage(err), tone: "error" }),
      onSuccess: () =>
        setStatus({ message: "Standings recomputed.", tone: "info" }),
    });
  };

  const handleSaveStep = () => {
    if (!adjustTarget) {
      return;
    }
    const parsed = Number.parseInt(stepInput.trim(), 10);
    if (Number.isNaN(parsed) || parsed < 1 || parsed > stepFloor) {
      setStatus({
        message: `Step must be between 1 and ${stepFloor}.`,
        tone: "error",
      });
      return;
    }
    adjustStep.mutate(
      { step: parsed, userId: adjustTarget.subjectId },
      {
        onError: (err) =>
          setStatus({ message: leagueOpsErrorMessage(err), tone: "error" }),
        onSuccess: () => {
          setAdjustTarget(null);
          setStatus({
            message: `${adjustTarget.displayName} moved to Step ${parsed}.`,
            tone: "info",
          });
        },
      }
    );
  };

  if (league.isLoading || standingsQuery.isLoading) {
    return (
      <SafeAreaView
        edges={["bottom"]}
        className="flex-1 items-center justify-center bg-background"
      >
        <ActivityIndicator color="#005c23" />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView edges={["bottom"]} className="flex-1 bg-background">
      <Stack.Screen
        options={{ title: isLadder ? "Ladder & Steps" : "Standings" }}
      />
      <ScrollView
        contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
        showsVerticalScrollIndicator={false}
      >
        <StatusLine message={status?.message ?? null} tone={status?.tone} />

        <SectionCard
          title={isLadder ? "Ladder steps" : "Season standings"}
          subtitle={
            standingsQuery.data?.live
              ? "Includes live active session scores."
              : "Persisted season standings."
          }
        >
          <View className="mb-3 flex-row flex-wrap gap-2">
            <Pill
              active={!eligibleOnly}
              label="All players"
              onPress={() => setEligibleOnly(false)}
            />
            <Pill
              active={eligibleOnly}
              label="Eligible only"
              onPress={() => setEligibleOnly(true)}
            />
          </View>

          {divisions.length > 0 ? (
            <View className="mb-3 flex-row flex-wrap gap-2">
              <Pill
                active={divisionId === null}
                label="All divisions"
                onPress={() => setDivisionId(null)}
              />
              {divisions.map((div) => (
                <Pill
                  key={div.id}
                  active={divisionId === div.id}
                  label={div.name}
                  onPress={() => setDivisionId(div.id)}
                />
              ))}
            </View>
          ) : null}

          <PrimaryButton
            label="Recompute standings"
            loading={recompute.isPending}
            onPress={handleRecompute}
          />
        </SectionCard>

        {rows.length === 0 ? (
          <EmptyNote>No standings rows yet.</EmptyNote>
        ) : (
          rows.map((row) => (
            <View
              key={row.id}
              className={`mb-2.5 rounded-2xl border border-border bg-surface p-3.5 ${
                row.eligible ? "" : "opacity-65"
              }`}
            >
              <View className="flex-row items-center justify-between gap-2">
                <View className="flex-1 flex-row items-center gap-2.5">
                  <Text className="w-7 text-sm font-black text-muted">
                    #{row.rank}
                  </Text>
                  <View className="flex-1">
                    <Text className="text-sm font-bold text-foreground">
                      {row.displayName}
                    </Text>
                    <Text className="text-xs text-muted">
                      {row.matchesWon}W–{row.matchesLost}L ·{" "}
                      {Math.round(row.winPct * 100)}% · Diff{" "}
                      {row.pointDiff >= 0 ? `+${row.pointDiff}` : row.pointDiff}{" "}
                      · {Math.round(row.participationPct)}% part.
                    </Text>
                  </View>
                </View>

                {isLadder ? (
                  <StepDeltaBadge
                    ladderStep={row.ladderStep}
                    previousStep={row.previousStep}
                    stepDelta={row.stepDelta}
                  />
                ) : !row.eligible ? (
                  <View className="rounded border border-border px-2 py-0.5">
                    <Text className="text-[10px] font-semibold text-muted">
                      Ineligible
                    </Text>
                  </View>
                ) : null}
              </View>

              {isLadder && row.subjectType === "user" ? (
                <View className="mt-2.5 flex-row justify-end">
                  <GhostButton
                    label="Adjust step"
                    onPress={() => {
                      setAdjustTarget(row);
                      setStepInput(String(row.ladderStep ?? 1));
                    }}
                  />
                </View>
              ) : null}
            </View>
          ))
        )}
      </ScrollView>

      <Modal
        animationType="slide"
        onRequestClose={() => setAdjustTarget(null)}
        transparent
        visible={Boolean(adjustTarget)}
      >
        <View className="flex-1 justify-end bg-black/70">
          <View className="rounded-t-3xl border-t border-border bg-surface p-5">
            <Text className="text-base font-bold text-foreground">
              Adjust ladder step
            </Text>
            <Text className="mt-1 mb-4 text-xs text-muted">
              {adjustTarget?.displayName} · Step 1 is top, Step {stepFloor} is
              bottom.
            </Text>

            <Field
              keyboardType="number-pad"
              label={`New step (1–${stepFloor})`}
              onChangeText={setStepInput}
              placeholder="1"
              value={stepInput}
            />

            <View className="flex-row gap-2">
              <View className="flex-1">
                <GhostButton
                  label="Cancel"
                  onPress={() => setAdjustTarget(null)}
                />
              </View>
              <View className="flex-1">
                <PrimaryButton
                  label="Save step"
                  loading={adjustStep.isPending}
                  onPress={handleSaveStep}
                />
              </View>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}
