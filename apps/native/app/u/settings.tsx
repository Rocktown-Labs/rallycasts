import { useRouter } from "expo-router";
import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { ScreenHeader } from "@/components/header";
import { authClient } from "@/lib/auth-client";
import { useDebouncedValue, useProfile, useUpdateProfile, useUsernameAvailable } from "@/lib/hooks";
import {
  profileFormError,
  profileFormFrom,
  profilePatch,
  SKILL_LEVELS,
  usernameError,
  type ProfileForm,
} from "@/lib/profile-form";

const inputClass =
  "rounded-lg border border-border/60 bg-background px-3.5 py-2.5 text-sm text-foreground";

function Section({ children, title }: { children: React.ReactNode; title: string }) {
  return (
    <View className="mb-4 rounded-xl border border-border/60 bg-surface p-4">
      <Text className="mb-3 text-sm font-bold text-foreground">{title}</Text>
      {children}
    </View>
  );
}

function Field({ children, label }: { children: React.ReactNode; label: string }) {
  return (
    <View className="mb-3">
      <Text className="mb-1 text-xs font-semibold text-muted">{label}</Text>
      {children}
    </View>
  );
}

function ToggleRow({
  description,
  label,
  onChange,
  value,
}: {
  description: string;
  label: string;
  onChange: (value: boolean) => void;
  value: boolean;
}) {
  return (
    <View className="mb-3 flex-row items-center justify-between gap-3">
      <View className="flex-1">
        <Text className="text-sm font-semibold text-foreground">{label}</Text>
        <Text className="text-[11px] text-muted">{description}</Text>
      </View>
      <Switch
        accessibilityLabel={label}
        value={value}
        onValueChange={onChange}
        trackColor={{ false: "#3f3f46", true: "#005c23" }}
      />
    </View>
  );
}

/** Profile settings, the phone version of /u/settings. */
export default function SettingsScreen() {
  const router = useRouter();
  const { data: session } = authClient.useSession();
  const { data: profileData, isLoading } = useProfile();
  const update = useUpdateProfile();
  const profile = profileData?.profile;
  const [original, setOriginal] = useState<ProfileForm | null>(null);
  const [form, setForm] = useState<ProfileForm | null>(null);

  useEffect(() => {
    if (profile && !original) {
      const initial = profileFormFrom({ ...profile, name: profile.name ?? session?.user?.name });
      setOriginal(initial);
      setForm(initial);
    }
  }, [original, profile, session?.user?.name]);

  const debouncedUsername = useDebouncedValue(form?.username ?? "", 400);
  const usernameProblem = form ? usernameError(form.username) : null;
  const availability = useUsernameAvailable(
    usernameProblem ? "" : debouncedUsername,
    original?.username
  );
  const usernameTaken = availability.data === false;

  if (!session?.user) {
    return (
      <SafeAreaView edges={["top"]} className="flex-1 bg-background">
        <ScreenHeader showBack title="Settings" />
        <View className="m-4 rounded-xl border border-border/60 bg-surface p-5">
          <Text className="text-sm text-muted">Sign in to edit your profile.</Text>
          <Pressable
            onPress={() => router.push("/sign-in" as never)}
            className="mt-4 items-center rounded-lg bg-[#005c23] py-2.5 active:opacity-90"
          >
            <Text className="text-sm font-bold text-white">Sign in</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  if (isLoading || !form || !original) {
    return (
      <SafeAreaView edges={["top"]} className="flex-1 bg-background">
        <ScreenHeader showBack title="Settings" />
        <ActivityIndicator className="mt-10" color="#10b981" />
      </SafeAreaView>
    );
  }

  const set = <K extends keyof ProfileForm>(key: K, value: ProfileForm[K]) =>
    setForm((prev) => (prev ? { ...prev, [key]: value } : prev));
  const patch = profilePatch(form, original);
  const dirty = Object.keys(patch).length > 0;
  // A new username waits for the availability check before it can be saved.
  const checkingUsername =
    form.username.trim().length >= 3 &&
    form.username.trim().toLowerCase() !== (original.username ?? "").trim().toLowerCase() &&
    !usernameProblem &&
    !availability.isError &&
    (debouncedUsername !== form.username || availability.data === undefined);
  const blocked = !dirty || update.isPending || checkingUsername;

  const save = () => {
    const problem = profileFormError(form);
    if (checkingUsername) {
      return;
    }
    if (problem || usernameTaken) {
      Alert.alert("Check your profile", problem ?? "That username is taken.");
      return;
    }
    update.mutate(patch, {
      onError: (error) =>
        Alert.alert("Could not save", error instanceof Error ? error.message : "Try again."),
      onSuccess: () => {
        setOriginal(form);
        Alert.alert("Saved", "Your profile is up to date.");
      },
    });
  };

  return (
    <SafeAreaView edges={["top"]} className="flex-1 bg-background">
      <ScreenHeader showBack title="Settings" subtitle="Your public profile" />
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        className="flex-1"
      >
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, paddingBottom: 48 }}>
          <Section title="Public profile">
            <Field label="Name">
              <TextInput
                accessibilityLabel="Name"
                value={form.name}
                onChangeText={(value) => set("name", value)}
                maxLength={100}
                className={inputClass}
              />
            </Field>
            <Field label="Username">
              <TextInput
                accessibilityLabel="Username"
                value={form.username}
                onChangeText={(value) => set("username", value)}
                autoCapitalize="none"
                autoCorrect={false}
                maxLength={30}
                className={inputClass}
              />
              <Text className={`mt-1 text-[11px] ${usernameProblem || usernameTaken ? "text-red-400" : "text-muted"}`}>
                {usernameProblem ??
                  (usernameTaken
                    ? "That username is taken."
                    : checkingUsername
                      ? "Checking..."
                      : availability.data === true
                        ? "Available"
                      : `rallycasts.com/players/${form.username.trim() || "you"}`)}
              </Text>
            </Field>
            <Field label="Bio">
              <TextInput
                accessibilityLabel="Bio"
                value={form.bio}
                onChangeText={(value) => set("bio", value)}
                multiline
                maxLength={1000}
                textAlignVertical="top"
                className={`${inputClass} min-h-20`}
              />
            </Field>
          </Section>

          <Section title="Home court">
            <Field label="Court or park">
              <TextInput
                accessibilityLabel="Home court"
                value={form.homeCourtName}
                onChangeText={(value) => set("homeCourtName", value)}
                maxLength={200}
                className={inputClass}
              />
            </Field>
            <View className="flex-row gap-2">
              <View className="flex-1">
                <Field label="City">
                  <TextInput
                    accessibilityLabel="City"
                    value={form.homeCity}
                    onChangeText={(value) => set("homeCity", value)}
                    maxLength={120}
                    className={inputClass}
                  />
                </Field>
              </View>
              <View className="w-24">
                <Field label="State">
                  <TextInput
                    accessibilityLabel="State"
                    value={form.homeState}
                    onChangeText={(value) => set("homeState", value)}
                    autoCapitalize="characters"
                    maxLength={80}
                    className={inputClass}
                  />
                </Field>
              </View>
            </View>
          </Section>

          <Section title="Rating">
            <View className="flex-row flex-wrap gap-2">
              {SKILL_LEVELS.map((level) => {
                const active = form.skillLevel === level.value;
                return (
                  <Pressable
                    key={level.value}
                    onPress={() => set("skillLevel", level.value)}
                    className={`rounded-full border px-3.5 py-2 ${active ? "border-[#005c23] bg-[#005c23]" : "border-border/60 bg-background"}`}
                  >
                    <Text className={`text-xs font-semibold ${active ? "text-white" : "text-foreground"}`}>
                      {level.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </Section>

          <Section title="Community roles">
            <ToggleRow
              label="Player"
              description="Join tournaments, leagues and challenges"
              value={form.isPlayer}
              onChange={(value) => set("isPlayer", value)}
            />
            <ToggleRow
              label="Organizer"
              description="Run events for your organization"
              value={form.isOrganizer}
              onChange={(value) => set("isOrganizer", value)}
            />
            <ToggleRow
              label="Caster"
              description="Record and stream matches for pay"
              value={form.isCaster}
              onChange={(value) => set("isCaster", value)}
            />
          </Section>

          <Section title="Notifications">
            <ToggleRow
              label="Email updates"
              description="Match reminders and results by email"
              value={form.emailNotificationsEnabled}
              onChange={(value) => set("emailNotificationsEnabled", value)}
            />
          </Section>

          <Pressable
            disabled={blocked}
            onPress={save}
            className={`items-center rounded-lg bg-[#005c23] py-3.5 active:opacity-90 ${blocked ? "opacity-50" : ""}`}
          >
            {update.isPending ? (
              <ActivityIndicator color="#ffffff" />
            ) : (
              <Text className="text-sm font-bold text-white">{dirty ? "Save changes" : "Saved"}</Text>
            )}
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
