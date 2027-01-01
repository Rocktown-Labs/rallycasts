import { useLocalSearchParams } from "expo-router";
import React from "react";
import { SafeAreaView } from "@/components/safe-area-view";

import { CastingBookingForm } from "@/components/casting/booking-form";

/** 2-step on-demand casting request wizard, matching /u/casts/new on web. */
export default function NewCastingRequestScreen() {
  const params = useLocalSearchParams<{
    atPark?: string;
    venueId?: string;
    venueName?: string;
  }>();

  return (
    <SafeAreaView edges={["top"]} className="flex-1 bg-background">
      <CastingBookingForm
        initial={{
          atPark: params.atPark === "1",
          venueId: typeof params.venueId === "string" ? params.venueId : undefined,
          venueName: typeof params.venueName === "string" ? params.venueName : undefined,
        }}
      />
    </SafeAreaView>
  );
}
