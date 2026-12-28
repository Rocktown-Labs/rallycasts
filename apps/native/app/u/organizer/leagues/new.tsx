import React from "react";
import { SafeAreaView } from "@/components/safe-area-view";

import { LeagueWizard } from "@/components/leagues/league-wizard";

export default function NewOrganizerLeagueScreen() {
  return (
    <SafeAreaView edges={["bottom"]} className="flex-1 bg-background">
      <LeagueWizard />
    </SafeAreaView>
  );
}
