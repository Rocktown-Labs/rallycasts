import React from "react";
import { SafeAreaView } from "@/components/safe-area-view";

import { EventWizard } from "@/components/event-wizard/event-wizard";

export default function NewTournamentScreen() {
  return (
    <SafeAreaView edges={["bottom"]} className="flex-1 bg-background">
      <EventWizard />
    </SafeAreaView>
  );
}
