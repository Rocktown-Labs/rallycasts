import React from "react";
import { SafeAreaView } from "react-native-safe-area-context";

import { LeagueWizard } from "@/components/leagues/league-wizard";

export default function NewOrganizerLeagueScreen() {
  return (
    <SafeAreaView edges={["bottom"]} className="flex-1 bg-background">
      <LeagueWizard />
    </SafeAreaView>
  );
}
