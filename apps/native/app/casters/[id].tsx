import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { useLocalSearchParams } from "expo-router";
import React from "react";
import { ActivityIndicator, KeyboardAvoidingView, Platform, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { CastingBookingForm } from "@/components/casting/booking-form";
import { ScreenHeader } from "@/components/header";
import { useCaster } from "@/lib/hooks";

export default function CasterDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const casterId = typeof id === "string" ? id : "";
  const { data: caster, isLoading } = useCaster(casterId);
  const name = caster?.displayName || "RallyCasts Caster";

  return (
    <SafeAreaView edges={["top"]} className="flex-1 bg-background">
      <ScreenHeader showBack title={caster ? name : "Caster"} subtitle="Book on-court coverage" />
      {isLoading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator color="#10b981" />
        </View>
      ) : caster ? (
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : undefined}
          className="flex-1"
        >
          <View className="mx-4 mt-2 flex-row items-center gap-3.5 rounded-xl border border-border/60 bg-surface p-4">
            {caster.imageUrl ? (
              <Image
                source={{ uri: caster.imageUrl }}
                style={{ borderRadius: 24, height: 48, width: 48 }}
                contentFit="cover"
              />
            ) : (
              <View className="size-12 items-center justify-center rounded-full bg-[#005c23]">
                <Text className="text-base font-bold text-white">
                  {name.charAt(0).toUpperCase()}
                </Text>
              </View>
            )}
            <View className="flex-1">
              <Text className="text-base font-bold text-foreground">{name}</Text>
              <Text className="mt-0.5 text-xs text-muted" numberOfLines={2}>
                {caster.bio || "Records, streams and clips your match."}
              </Text>
              {caster.serviceRadiusMiles ? (
                <View className="mt-1 flex-row items-center gap-1">
                  <Ionicons name="navigate-outline" size={12} color="#10b981" />
                  <Text className="text-[11px] text-muted">
                    Covers {caster.serviceRadiusMiles} miles
                  </Text>
                </View>
              ) : null}
            </View>
          </View>
          <Text className="mx-4 mt-2 text-[11px] text-muted">
            We send your request to {name} first. If they can't make it, the next
            caster nearby gets it.
          </Text>
          <CastingBookingForm caster={caster} />
        </KeyboardAvoidingView>
      ) : (
        <View className="m-4 rounded-xl border border-border/60 bg-surface p-5">
          <Text className="text-base font-bold text-foreground">Caster not found</Text>
          <Text className="mt-1 text-sm text-muted">
            This caster is no longer taking requests. You can still book the next
            available caster.
          </Text>
        </View>
      )}
    </SafeAreaView>
  );
}
