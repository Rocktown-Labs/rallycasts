import React from "react";
import { Text, View } from "react-native";

import { formatStepDelta } from "@/lib/league-ops";

export function StepDeltaBadge({
  ladderStep,
  previousStep,
  stepDelta,
}: {
  ladderStep: number | null;
  previousStep: number | null;
  stepDelta: number | null;
}) {
  const info = formatStepDelta({ ladderStep, previousStep, stepDelta });
  if (!info) {
    return null;
  }

  const isPositive = info.direction === "up" || info.direction === "top";

  return (
    <View
      className={`rounded-md border px-2 py-0.5 ${
        isPositive
          ? "border-[#005c23] bg-[#005c23]/15"
          : "border-border bg-background"
      }`}
    >
      <Text
        className={`text-[11px] font-bold ${
          isPositive ? "text-emerald-400" : "text-muted"
        }`}
      >
        {info.text}
      </Text>
    </View>
  );
}
