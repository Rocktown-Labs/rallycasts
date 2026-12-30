import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { useRouter } from "expo-router";
import React, { useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "@/components/safe-area-view";

import { CasterCard } from "@/components/cards";
import { ScreenHeader } from "@/components/header";
import { CASTER_HOURLY_CENTS } from "@/lib/active-mode";
import { authClient } from "@/lib/auth-client";
import { useApplyAsCaster, useCasters, useMyCasterProfile } from "@/lib/hooks";

export default function CastersScreen() {
  const router = useRouter();
  const { data: session } = authClient.useSession();
  const signedIn = Boolean(session?.user);
  const { data: castersData, isLoading: castersLoading } = useCasters();
  const casters = castersData?.casters || [];
  const { data: myCaster } = useMyCasterProfile(signedIn);
  const apply = useApplyAsCaster();

  // Caster application form state
  const [fullName, setFullName] = useState("");
  const [homeCity, setHomeCity] = useState("");
  const [cameraGear, setCameraGear] = useState("");
  const applicationStatus = myCaster?.caster?.status ?? null;
  const isSubmitted = apply.isSuccess || Boolean(applicationStatus);

  const handleApply = () => {
    if (!signedIn) {
      router.push("/sign-in" as never);
      return;
    }
    const displayName = fullName.trim() || session?.user?.name?.trim() || "";
    if (!displayName) {
      Alert.alert("Missing information", "Add the name players will see.");
      return;
    }
    const bio = [
      homeCity.trim() ? `Based in ${homeCity.trim()}.` : null,
      cameraGear.trim() ? `Gear: ${cameraGear.trim()}.` : null,
    ]
      .filter(Boolean)
      .join(" ");
    apply.mutate(
      {
        bio: bio || undefined,
        displayName,
        hourlyRateCents: CASTER_HOURLY_CENTS,
        serviceRadiusMiles: 25,
      },
      {
        onError: (error) =>
          Alert.alert(
            "Could not send your application",
            error instanceof Error ? error.message : "Try again in a moment."
          ),
        onSuccess: () => {
          if (Platform.OS === "ios") {
            void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          }
        },
      }
    );
  };

  const book = (userId: string) => router.push(`/casters/${userId}` as never);

  return (
    <SafeAreaView edges={["top"]} className="flex-1 bg-background">
      <ScreenHeader
        showBack
        title="Casters"
        subtitle="On-court broadcasting & match coverage"
      />

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 40 }}
      >
        {/* Hero banner */}
        <View className="p-4">
          <View className="overflow-hidden rounded-2xl bg-[#005c23] p-5 shadow-md">
            <View className="flex-row items-center gap-1.5 self-start rounded-full bg-[#005c23]/20 px-2.5 py-1">
              <Ionicons name="videocam" size={13} color="#10b981" />
              <Text className="text-[11px] font-bold text-emerald-400">
                On-Demand Court Cameras
              </Text>
            </View>

            <Text className="mt-3 text-2xl font-black tracking-tight text-white">
              Give your matches the coverage they deserve.
            </Text>

            <Text className="mt-2 text-xs leading-relaxed text-gray-200">
              RallyCasts Casters arrive with 4K cameras, stabilized gimbals, and wireless court audio to record, livestream, and generate highlight clips of your pickleball battles.
            </Text>
          </View>
        </View>

        {/* Benefits Grid */}
        <View className="px-4">
          <Text className="mb-3 text-sm font-bold text-foreground">
            Why Players Book Casters
          </Text>

          <View className="flex-row gap-2.5">
            <View className="flex-1 rounded-2xl border border-border/50 bg-surface p-3.5">
              <Ionicons name="film-outline" size={20} color="#10b981" />
              <Text className="mt-2 text-xs font-bold text-foreground">4K Multi-Angle</Text>
              <Text className="mt-0.5 text-[11px] text-muted">Crisp resolution from the kitchen line</Text>
            </View>

            <View className="flex-1 rounded-2xl border border-border/50 bg-surface p-3.5">
              <Ionicons name="mic-outline" size={20} color="#10b981" />
              <Text className="mt-2 text-xs font-bold text-foreground">Court Audio</Text>
              <Text className="mt-0.5 text-[11px] text-muted">Paddle pop & line calls crystal clear</Text>
            </View>

            <View className="flex-1 rounded-2xl border border-border/50 bg-surface p-3.5">
              <Ionicons name="flash-outline" size={20} color="#10b981" />
              <Text className="mt-2 text-xs font-bold text-foreground">Instant Clips</Text>
              <Text className="mt-0.5 text-[11px] text-muted">AI-edited highlights ready in minutes</Text>
            </View>
          </View>
        </View>

        {/* Available Casters List */}
        <View className="mt-6 px-4">
          <View className="mb-3 flex-row items-center justify-between">
            <Text className="text-base font-bold text-foreground">
              Featured Casters
            </Text>
            <Text className="text-xs text-muted">Available for dispatch</Text>
          </View>

          <Pressable
            onPress={() => router.push("/u/casts/new" as never)}
            className="mb-3.5 flex-row items-center justify-center gap-2 rounded-lg bg-[#005c23] py-3 active:opacity-90"
          >
            <Ionicons name="flash-outline" size={16} color="#ffffff" />
            <Text className="text-sm font-bold text-white">Request the next available caster</Text>
          </Pressable>

          {castersLoading ? (
            <ActivityIndicator color="#10b981" />
          ) : casters.length === 0 ? (
            <View className="rounded-xl border border-border/60 bg-surface p-4">
              <Text className="text-sm text-muted">
                No featured casters near you yet. Your request still goes out to every
                caster who covers your park.
              </Text>
            </View>
          ) : (
            casters.map((caster) => (
              <CasterCard
                key={caster.userId}
                caster={caster}
                onBook={() => book(caster.userId)}
              />
            ))
          )}
        </View>

        {/* Caster Sign Up Section */}
        <View className="mt-6 px-4">
          <View className="rounded-xl border border-[#005c23]/30 bg-surface p-5 shadow-sm">
            <View className="flex-row items-center gap-1.5 self-start rounded-full bg-[#005c23]/15 px-2.5 py-1">
              <Ionicons name="sparkles" size={13} color="#005c23" />
              <Text className="text-[11px] font-bold text-[#005c23] dark:text-emerald-400">
                Earn on the Court
              </Text>
            </View>

            <Text className="mt-2.5 text-xl font-bold tracking-tight text-foreground">
              Apply to Become a RallyCaster
            </Text>

            <Text className="mt-1 text-xs leading-relaxed text-muted">
              Bring your camera gear, film local tournaments and matches, and get paid after every job you finish.
            </Text>

            {isSubmitted ? (
              <View className="mt-4 items-center rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-4">
                <Ionicons name="checkmark-circle" size={32} color="#10b981" />
                <Text className="mt-2 text-sm font-bold text-foreground">
                  {applicationStatus === "active" ? "You're a RallyCaster" : "Application sent"}
                </Text>
                <Text className="mt-1 text-center text-xs text-muted">
                  {applicationStatus === "active"
                    ? "You get requests from players near you."
                    : "We review new casters and email you when you're approved."}
                </Text>
              </View>
            ) : (
              <View className="mt-4 gap-3">
                <View>
                  <Text className="mb-1 text-xs font-semibold text-muted">Name players see</Text>
                  <TextInput
                    value={fullName}
                    onChangeText={setFullName}
                    placeholder={session?.user?.name || "e.g. Alex Rivera"}
                    placeholderTextColor="#888888"
                    className="rounded-xl border border-border/60 bg-background px-3.5 py-2.5 text-sm text-foreground"
                  />
                </View>

                <View>
                  <Text className="mb-1 text-xs font-semibold text-muted">Home City & State</Text>
                  <TextInput
                    value={homeCity}
                    onChangeText={setHomeCity}
                    placeholder="e.g. Austin, TX"
                    placeholderTextColor="#888888"
                    className="rounded-xl border border-border/60 bg-background px-3.5 py-2.5 text-sm text-foreground"
                  />
                </View>

                <View>
                  <Text className="mb-1 text-xs font-semibold text-muted">Camera Gear / Phone Setup</Text>
                  <TextInput
                    value={cameraGear}
                    onChangeText={setCameraGear}
                    placeholder="e.g. Sony A7IV or iPhone 16 Pro + Gimbal"
                    placeholderTextColor="#888888"
                    className="rounded-xl border border-border/60 bg-background px-3.5 py-2.5 text-sm text-foreground"
                  />
                </View>

                <Pressable
                  disabled={apply.isPending}
                  onPress={handleApply}
                  className="mt-2 flex-row items-center justify-center gap-2 rounded-lg bg-[#005c23] py-3 active:opacity-90"
                >
                  {apply.isPending ? (
                    <ActivityIndicator color="#ffffff" />
                  ) : (
                    <Ionicons name="paper-plane-outline" size={16} color="#ffffff" />
                  )}
                  <Text className="text-sm font-bold text-white">
                    {signedIn ? "Submit Caster Application" : "Sign in to apply"}
                  </Text>
                </Pressable>
              </View>
            )}
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
