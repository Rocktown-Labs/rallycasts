import React, { useEffect, useState } from "react";
import {
  Alert,
  Modal,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";

import { GhostButton, PrimaryButton } from "@/components/leagues/ops-ui";
import { type ScoreRules, validateMatchGames } from "@/lib/league-ops";

export interface ScoreEntryMatchup {
  bestOf?: number;
  games?: { a: number; b: number }[];
  id: string;
  pointTarget?: number;
  sideALabel: string;
  sideBLabel: string;
  winBy?: number;
}

export function ScoreEntrySheet({
  errorMessage,
  matchup,
  onClose,
  onSubmit,
  pending = false,
  visible,
}: {
  errorMessage?: string | null;
  matchup: ScoreEntryMatchup | null;
  onClose: () => void;
  onSubmit: (payload: {
    forfeitWinner?: "a" | "b";
    games?: { a: number; b: number }[];
  }) => void;
  pending?: boolean;
  visible: boolean;
}) {
  const rules: ScoreRules = {
    bestOf: (matchup?.bestOf === 3 || matchup?.bestOf === 5 ? matchup.bestOf : 1) as 1 | 3 | 5,
    pointTarget: matchup?.pointTarget ?? 11,
    winBy: matchup?.winBy ?? 2,
  };
  const winsNeeded = Math.ceil(rules.bestOf / 2);

  const [mode, setMode] = useState<"forfeit" | "games">("games");
  const [games, setGames] = useState<{ a: string; b: string }[]>([{ a: "", b: "" }]);
  const [forfeitWinner, setForfeitWinner] = useState<"a" | "b">("a");

  useEffect(() => {
    if (!visible || !matchup) {
      return;
    }
    setMode("games");
    setForfeitWinner("a");
    if (matchup.games && matchup.games.length > 0) {
      setGames(
        matchup.games.map((g) => ({
          a: String(g.a),
          b: String(g.b),
        }))
      );
    } else {
      setGames(
        Array.from({ length: winsNeeded }, () => ({ a: "", b: "" }))
      );
    }
  }, [matchup, visible, winsNeeded]);

  if (!matchup) {
    return null;
  }

  const parsedGames = games.map((g) => ({
    a: Number.parseInt(g.a.trim(), 10),
    b: Number.parseInt(g.b.trim(), 10),
  }));
  const allFilled = games.every(
    (g) => g.a.trim().length > 0 && g.b.trim().length > 0
  );
  const computeValidation = () => {
    if (mode === "forfeit") {
      return { message: null, valid: true };
    }
    if (!allFilled) {
      return {
        message: `Enter scores to ${rules.pointTarget} (win by ${rules.winBy}).`,
        valid: false,
      };
    }
    return validateMatchGames(parsedGames, rules);
  };
  const validation = computeValidation();

  const updateGame = (index: number, side: "a" | "b", value: string) => {
    const clean = value.replaceAll(/[^0-9]/gu, "");
    setGames((prev) =>
      prev.map((row, idx) => (idx === index ? { ...row, [side]: clean } : row))
    );
  };

  const handleSave = () => {
    if (mode === "forfeit") {
      const winnerName =
        forfeitWinner === "a" ? matchup.sideALabel : matchup.sideBLabel;
      Alert.alert(
        "Record forfeit?",
        `Award the match to ${winnerName} (${rules.pointTarget}–0 per game)?`,
        [
          { style: "cancel", text: "Cancel" },
          {
            onPress: () => onSubmit({ forfeitWinner }),
            style: "destructive",
            text: "Record forfeit",
          },
        ]
      );
      return;
    }
    if (!validation.valid) {
      return;
    }
    onSubmit({ games: parsedGames });
  };

  return (
    <Modal
      animationType="slide"
      onRequestClose={onClose}
      transparent
      visible={visible}
    >
      <View className="flex-1 justify-end bg-black/70">
        <View className="max-h-[85%] rounded-t-3xl border-t border-border bg-surface p-5">
          <View className="mb-3 flex-row items-center justify-between">
            <View className="flex-1 pr-3">
              <Text className="text-base font-bold text-foreground">
                Enter match score
              </Text>
              <Text className="text-xs text-muted">
                Best of {rules.bestOf} · To {rules.pointTarget} · Win by{" "}
                {rules.winBy}
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              onPress={onClose}
              className="rounded-lg border border-border bg-background px-3 py-1.5"
            >
              <Text className="text-xs font-semibold text-foreground">Close</Text>
            </Pressable>
          </View>

          <ScrollView showsVerticalScrollIndicator={false}>
            <View className="mb-4 flex-row gap-2">
              <Pressable
                accessibilityRole="button"
                onPress={() => setMode("games")}
                className={`flex-1 items-center rounded-xl border py-2 ${
                  mode === "games"
                    ? "border-[#005c23] bg-[#005c23]"
                    : "border-border bg-background"
                }`}
              >
                <Text
                  className={`text-xs font-bold ${
                    mode === "games" ? "text-white" : "text-foreground"
                  }`}
                >
                  Game scores
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() => setMode("forfeit")}
                className={`flex-1 items-center rounded-xl border py-2 ${
                  mode === "forfeit"
                    ? "border-[#005c23] bg-[#005c23]"
                    : "border-border bg-background"
                }`}
              >
                <Text
                  className={`text-xs font-bold ${
                    mode === "forfeit" ? "text-white" : "text-foreground"
                  }`}
                >
                  Forfeit
                </Text>
              </Pressable>
            </View>

            {mode === "games" ? (
              <View className="mb-4 gap-3">
                {games.map((game, index) => (
                  <View
                    key={`game-${index + 1}`}
                    className="rounded-2xl border border-border bg-background p-3"
                  >
                    <Text className="mb-2 text-xs font-bold text-muted">
                      Game {index + 1}
                    </Text>
                    <View className="flex-row items-center gap-3">
                      <View className="flex-1">
                        <Text
                          numberOfLines={1}
                          className="mb-1 text-xs font-semibold text-foreground"
                        >
                          {matchup.sideALabel}
                        </Text>
                        <TextInput
                          accessibilityLabel={`Game ${index + 1} ${matchup.sideALabel}`}
                          keyboardType="number-pad"
                          maxLength={2}
                          onChangeText={(val) => updateGame(index, "a", val)}
                          placeholder="11"
                          placeholderTextColor="#71717a"
                          value={game.a}
                          className="rounded-xl border border-border bg-surface px-3 py-2.5 text-center text-base font-bold text-foreground"
                        />
                      </View>
                      <Text className="pt-5 text-sm font-bold text-muted">–</Text>
                      <View className="flex-1">
                        <Text
                          numberOfLines={1}
                          className="mb-1 text-xs font-semibold text-foreground"
                        >
                          {matchup.sideBLabel}
                        </Text>
                        <TextInput
                          accessibilityLabel={`Game ${index + 1} ${matchup.sideBLabel}`}
                          keyboardType="number-pad"
                          maxLength={2}
                          onChangeText={(val) => updateGame(index, "b", val)}
                          placeholder="9"
                          placeholderTextColor="#71717a"
                          value={game.b}
                          className="rounded-xl border border-border bg-surface px-3 py-2.5 text-center text-base font-bold text-foreground"
                        />
                      </View>
                    </View>
                  </View>
                ))}

                {rules.bestOf > 1 ? (
                  <View className="flex-row gap-2">
                    {games.length < rules.bestOf ? (
                      <View className="flex-1">
                        <GhostButton
                          label="+ Add game"
                          onPress={() =>
                            setGames((prev) => [...prev, { a: "", b: "" }])
                          }
                        />
                      </View>
                    ) : null}
                    {games.length > winsNeeded ? (
                      <View className="flex-1">
                        <GhostButton
                          label="Remove last game"
                          onPress={() =>
                            setGames((prev) => prev.slice(0, -1))
                          }
                        />
                      </View>
                    ) : null}
                  </View>
                ) : null}
              </View>
            ) : (
              <View className="mb-4 gap-2">
                <Text className="text-xs text-muted">
                  Winner receives {rules.pointTarget}–0 per game ({winsNeeded}{" "}
                  game{winsNeeded > 1 ? "s" : ""}).
                </Text>
                {(
                  [
                    ["a", matchup.sideALabel],
                    ["b", matchup.sideBLabel],
                  ] as const
                ).map(([side, label]) => (
                  <Pressable
                    key={side}
                    accessibilityRole="button"
                    onPress={() => setForfeitWinner(side)}
                    className={`rounded-xl border px-3.5 py-3 ${
                      forfeitWinner === side
                        ? "border-[#005c23] bg-[#005c23]"
                        : "border-border bg-background"
                    }`}
                  >
                    <Text
                      className={`text-xs font-bold ${
                        forfeitWinner === side ? "text-white" : "text-foreground"
                      }`}
                    >
                      Winner: {label}
                    </Text>
                  </Pressable>
                ))}
              </View>
            )}

            {validation.message ? (
              <Text className="mb-3 text-xs text-muted">
                {validation.message}
              </Text>
            ) : null}
            {errorMessage ? (
              <Text className="mb-3 text-xs text-red-400">{errorMessage}</Text>
            ) : null}

            <PrimaryButton
              disabled={!validation.valid}
              label={mode === "forfeit" ? "Record forfeit" : "Save score"}
              loading={pending}
              onPress={handleSave}
            />
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}
