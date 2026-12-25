import { Image } from "expo-image";
import { useRouter } from "expo-router";
import React from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import Animated, { FadeInDown } from "react-native-reanimated";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";

import { SignUp } from "@/components/sign-up";

export default function SignUpScreen() {
  const router = useRouter();

  return (
    <SafeAreaView className="flex-1 bg-background" edges={["top"]} style={{ flex: 1 }}>
      <KeyboardAvoidingView style={{ flex: 1 }}>
        <ScrollView
          contentContainerStyle={{
            flexGrow: 1,
            justifyContent: "center",
            padding: 24,
          }}
          keyboardShouldPersistTaps="handled"
        >
          <Animated.View
            className="items-center"
            entering={FadeInDown.duration(350)}
          >
            <Image
              accessibilityLabel="RallyCasts"
              contentFit="contain"
              source={require("../assets/images/rallycasts-wordmark.png")}
              style={{ height: 40, width: 178 }}
            />
          </Animated.View>

          <Animated.View entering={FadeInDown.delay(80).duration(350)}>
            <Text className="mt-8 text-3xl font-black tracking-tight text-foreground">
              Join the rally
            </Text>
            <Text className="mt-2 text-sm text-muted">
              Create your free account to track matches, find courts near you,
              and book a caster.
            </Text>
          </Animated.View>

          <Animated.View
            className="mt-7"
            entering={FadeInDown.delay(160).duration(350)}
          >
            <SignUp />
          </Animated.View>

          <Animated.View
            className="mt-8 flex-row items-center justify-center gap-1.5"
            entering={FadeInDown.delay(240).duration(350)}
          >
            <Text className="text-xs text-muted">Already have an account?</Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => router.push("/sign-in")}
              className="active:opacity-70"
            >
              <Text className="text-xs font-bold text-[#005c23] dark:text-emerald-400">
                Sign in
              </Text>
            </Pressable>
          </Animated.View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
