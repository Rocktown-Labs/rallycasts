import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  Text,
  TextInput,
  View,
} from "react-native";
import Animated, { FadeInDown } from "react-native-reanimated";

import { authClient } from "@/lib/auth-client";

type Step = "email" | "otp" | "password";
type Pending = null | "otp-send" | "otp-verify" | "password" | "social";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function getErrorMessage(error: unknown): string {
  if (typeof error === "string" && error) {
    return error;
  }
  if (error && typeof error === "object") {
    const record = error as { message?: unknown; statusText?: unknown };
    if (typeof record.message === "string" && record.message) {
      return record.message;
    }
    if (typeof record.statusText === "string" && record.statusText) {
      return record.statusText;
    }
  }
  return "Something went wrong. Please try again.";
}

function SocialButton({
  icon,
  label,
  onPress,
  pending,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  pending: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={pending}
      onPress={onPress}
      className="flex-row items-center justify-center gap-2 rounded-xl border border-border/60 bg-surface py-3 active:opacity-80"
    >
      <Ionicons name={icon} size={16} className="text-foreground" />
      <Text className="text-sm font-semibold text-foreground">{label}</Text>
    </Pressable>
  );
}

function SignIn({ returnPath = "/" }: { returnPath?: string } = {}) {
  const router = useRouter();
  // Where to land after signing in. The player check-in page passes its own
  // URL so the token survives the sign-in.
  const finishSignIn = useCallback(() => {
    router.replace(returnPath as never);
  }, [returnPath, router]);
  const [step, setStep] = useState<Step>("email");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [otp, setOtp] = useState("");
  const [pending, setPending] = useState<Pending>(null);
  const [error, setError] = useState<string | null>(null);
  const otpInputRef = useRef<TextInput>(null);
  const submittedOtpRef = useRef("");

  const trimmedEmail = email.trim();
  const canContinue =
    EMAIL_PATTERN.test(trimmedEmail) && pending === null;

  const handleSendOtp = useCallback(async () => {
    if (!EMAIL_PATTERN.test(trimmedEmail)) {
      setError("Enter a valid email address");
      return;
    }
    setPending("otp-send");
    setError(null);
    const { error: otpError } = await authClient.emailOtp.sendVerificationOtp(
      { email: trimmedEmail, type: "sign-in" }
    );
    setPending(null);
    if (otpError) {
      setError(getErrorMessage(otpError));
      return;
    }
    setStep("otp");
    setOtp("");
    setTimeout(() => otpInputRef.current?.focus(), 150);
  }, [trimmedEmail]);

  const handleVerifyOtp = useCallback(async () => {
    const code = otp.trim();
    if (code.length !== 6) {
      setError("Enter the 6-digit code from your email");
      return;
    }
    setPending("otp-verify");
    setError(null);
    const { error: verifyError } = await authClient.signIn.emailOtp({
      email: trimmedEmail,
      otp: code,
    });
    setPending(null);
    if (verifyError) {
      submittedOtpRef.current = "";
      setOtp("");
      setError(getErrorMessage(verifyError));
      return;
    }
    finishSignIn();
  }, [otp, finishSignIn, trimmedEmail]);

  useEffect(() => {
    const code = otp.trim();
    if (
      step === "otp" &&
      code.length === 6 &&
      submittedOtpRef.current !== code &&
      pending === null
    ) {
      submittedOtpRef.current = code;
      void handleVerifyOtp();
    }
    if (code.length < 6) {
      submittedOtpRef.current = "";
    }
  }, [handleVerifyOtp, otp, pending, step]);

  const handlePasswordSignIn = useCallback(async () => {
    if (!EMAIL_PATTERN.test(trimmedEmail)) {
      setError("Enter a valid email address");
      return;
    }
    if (password.length < 1) {
      setError("Enter your password");
      return;
    }
    setPending("password");
    setError(null);
    const { error: passwordError } = await authClient.signIn.email({
      email: trimmedEmail,
      password,
    });
    setPending(null);
    if (passwordError) {
      setError(getErrorMessage(passwordError));
      return;
    }
    finishSignIn();
  }, [password, finishSignIn, trimmedEmail]);

  const handleSocial = useCallback(
    async (provider: "github" | "google") => {
      setPending("social");
      setError(null);
      const { error: socialError } = await authClient.signIn.social({
        callbackURL: returnPath,
        provider,
      });
      setPending(null);
      if (socialError) {
        setError(getErrorMessage(socialError));
        return;
      }
      finishSignIn();
    },
    [finishSignIn, returnPath]
  );

  return (
    <View className="gap-4">
      {error ? (
        <View className="rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-3">
          <Text className="text-xs font-medium text-red-500">{error}</Text>
        </View>
      ) : null}

      {step === "email" ? (
        <Animated.View entering={FadeInDown.duration(300)} className="gap-4">
          <TextInput
            autoCapitalize="none"
            autoComplete="email"
            className="rounded-xl border border-border/60 bg-surface px-4 py-3.5 text-sm text-foreground"
            onChangeText={setEmail}
            keyboardType="email-address"
            placeholder="Email address"
            placeholderTextColor="#888888"
            textContentType="emailAddress"
            value={email}
          />

          <Pressable
            accessibilityRole="button"
            disabled={!canContinue}
            onPress={() => void handleSendOtp()}
            className="items-center justify-center rounded-xl bg-[#005c23] py-3.5 active:opacity-80 disabled:opacity-40"
          >
            {pending === "otp-send" ? (
              <ActivityIndicator color="#10b981" />
            ) : (
              <Text className="text-sm font-bold text-white">
                Continue with a code
              </Text>
            )}
          </Pressable>

          <Pressable
            accessibilityRole="button"
            onPress={() => {
              setError(null);
              setStep("password");
            }}
            className="items-center py-1 active:opacity-70"
          >
            <Text className="text-xs font-semibold text-muted">
              Use a password instead
            </Text>
          </Pressable>
        </Animated.View>
      ) : null}

      {step === "password" ? (
        <Animated.View entering={FadeInDown.duration(300)} className="gap-4">
          <TextInput
            autoCapitalize="none"
            autoComplete="email"
            className="rounded-xl border border-border/60 bg-surface px-4 py-3.5 text-sm text-foreground"
            onChangeText={setEmail}
            keyboardType="email-address"
            placeholder="Email address"
            placeholderTextColor="#888888"
            textContentType="emailAddress"
            value={email}
          />
          <TextInput
            autoComplete="password"
            className="rounded-xl border border-border/60 bg-surface px-4 py-3.5 text-sm text-foreground"
            onChangeText={setPassword}
            onSubmitEditing={() => void handlePasswordSignIn()}
            placeholder="Password"
            placeholderTextColor="#888888"
            returnKeyType="go"
            secureTextEntry
            textContentType="password"
            value={password}
          />

          <Pressable
            accessibilityRole="button"
            disabled={pending !== null}
            onPress={() => void handlePasswordSignIn()}
            className="items-center justify-center rounded-xl bg-[#005c23] py-3.5 active:opacity-80 disabled:opacity-40"
          >
            {pending === "password" ? (
              <ActivityIndicator color="#10b981" />
            ) : (
              <Text className="text-sm font-bold text-white">
                Sign in
              </Text>
            )}
          </Pressable>

          <Pressable
            accessibilityRole="button"
            onPress={() => {
              setError(null);
              setStep("email");
            }}
            className="items-center py-1 active:opacity-70"
          >
            <Text className="text-xs font-semibold text-muted">
              Sign in with a code instead
            </Text>
          </Pressable>
        </Animated.View>
      ) : null}

      {step === "otp" ? (
        <Animated.View entering={FadeInDown.duration(300)} className="gap-4">
          <Text className="text-center text-xs text-muted">
            We sent a 6-digit code to{"\n"}
            <Text className="font-semibold text-foreground">
              {trimmedEmail}
            </Text>
          </Text>

          <TextInput
            autoFocus
            className="rounded-xl border border-border/60 bg-surface px-4 py-4 text-center text-2xl font-bold tracking-[12px] text-foreground"
            keyboardType="number-pad"
            maxLength={6}
            onChangeText={(value) => setOtp(value.replace(/\D/g, ""))}
            placeholder="••••••"
            placeholderTextColor="#888888"
            ref={otpInputRef}
            textContentType="oneTimeCode"
            value={otp}
          />

          <Pressable
            accessibilityRole="button"
            disabled={otp.trim().length !== 6 || pending !== null}
            onPress={() => void handleVerifyOtp()}
            className="items-center justify-center rounded-xl bg-[#005c23] py-3.5 active:opacity-80 disabled:opacity-40"
          >
            {pending === "otp-verify" ? (
              <ActivityIndicator color="#10b981" />
            ) : (
              <Text className="text-sm font-bold text-white">
                Verify & sign in
              </Text>
            )}
          </Pressable>

          <View className="flex-row items-center justify-center gap-4">
            <Pressable
              accessibilityRole="button"
              disabled={pending !== null}
              onPress={() => void handleSendOtp()}
              className="active:opacity-70"
            >
              <Text className="text-xs font-semibold text-muted">
                Resend code
              </Text>
            </Pressable>
            <View className="h-3 w-px bg-border" />
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setError(null);
                setOtp("");
                setStep("email");
              }}
              className="active:opacity-70"
            >
              <Text className="text-xs font-semibold text-muted">
                Change email
              </Text>
            </Pressable>
          </View>
        </Animated.View>
      ) : null}

      {step !== "otp" ? (
        <Animated.View entering={FadeInDown.delay(100).duration(300)}>
          <View className="flex-row items-center gap-3 py-1">
            <View className="h-px flex-1 bg-border/60" />
            <Text className="text-[10px] font-bold uppercase tracking-wider text-muted">
              or continue with
            </Text>
            <View className="h-px flex-1 bg-border/60" />
          </View>

          <View className="mt-3 flex-row gap-3">
            <View className="flex-1">
              <SocialButton
                icon="logo-google"
                label="Google"
                onPress={() => void handleSocial("google")}
                pending={pending !== null}
              />
            </View>
            <View className="flex-1">
              <SocialButton
                icon="logo-github"
                label="GitHub"
                onPress={() => void handleSocial("github")}
                pending={pending !== null}
              />
            </View>
          </View>
        </Animated.View>
      ) : null}
    </View>
  );
}

export { SignIn };
