import React from "react";
import { KeyboardAvoidingView, Platform } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { CastingBookingForm } from "@/components/casting/booking-form";
import { ScreenHeader } from "@/components/header";

/** Request the next available caster, like /u/casts/new on web. */
export default function NewCastingRequestScreen() {
  return (
    <SafeAreaView edges={["top"]} className="flex-1 bg-background">
      <ScreenHeader showBack title="Request a caster" subtitle="Next available caster near you" />
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        className="flex-1"
      >
        <CastingBookingForm />
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
