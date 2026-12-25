import React from "react";
import { ActivityIndicator, Pressable, Text, TextInput, View } from "react-native";

/** Flat dark surfaces and solid #005c23 only. No gradients, no neon accents. */

export const OPS_GREEN = "#005c23";

export const SectionCard = ({
  children,
  title,
  subtitle,
}: {
  children?: React.ReactNode;
  subtitle?: string;
  title: string;
}) => (
  <View className="mb-4 rounded-2xl border border-border bg-surface p-4">
    <Text className="text-base font-bold text-foreground">{title}</Text>
    {subtitle ? (
      <Text className="mt-1 text-xs text-muted">{subtitle}</Text>
    ) : null}
    <View className="mt-3">{children}</View>
  </View>
);

export const Pill = ({
  active = false,
  label,
  onPress,
}: {
  active?: boolean;
  label: string;
  onPress?: () => void;
}) => (
  <Pressable
    accessibilityRole={onPress ? "button" : "text"}
    accessibilityState={{ selected: active }}
    disabled={!onPress}
    onPress={onPress}
    className={`rounded-full border px-3 py-1.5 ${
      active ? "border-[#005c23] bg-[#005c23]" : "border-border bg-background"
    }`}
  >
    <Text
      className={`text-xs font-semibold ${
        active ? "text-white" : "text-foreground"
      }`}
    >
      {label}
    </Text>
  </Pressable>
);

export const PrimaryButton = ({
  disabled = false,
  label,
  loading = false,
  onPress,
}: {
  disabled?: boolean;
  label: string;
  loading?: boolean;
  onPress: () => void;
}) => (
  <Pressable
    accessibilityRole="button"
    disabled={disabled || loading}
    onPress={onPress}
    className={`items-center rounded-xl bg-[#005c23] px-4 py-3 ${
      disabled || loading ? "opacity-50" : ""
    }`}
  >
    {loading ? (
      <ActivityIndicator color="#ffffff" />
    ) : (
      <Text className="text-sm font-bold text-white">{label}</Text>
    )}
  </Pressable>
);

export const GhostButton = ({
  destructive = false,
  disabled = false,
  label,
  onPress,
}: {
  destructive?: boolean;
  disabled?: boolean;
  label: string;
  onPress: () => void;
}) => (
  <Pressable
    accessibilityRole="button"
    disabled={disabled}
    onPress={onPress}
    className={`items-center rounded-xl border border-border bg-background px-3 py-2 ${
      disabled ? "opacity-50" : ""
    }`}
  >
    <Text
      className={`text-xs font-semibold ${
        destructive ? "text-red-400" : "text-foreground"
      }`}
    >
      {label}
    </Text>
  </Pressable>
);

export const Field = ({
  autoCapitalize = "sentences",
  keyboardType,
  label,
  onChangeText,
  placeholder,
  value,
}: {
  autoCapitalize?: "none" | "sentences" | "words";
  keyboardType?: "default" | "number-pad" | "decimal-pad";
  label: string;
  onChangeText: (value: string) => void;
  placeholder?: string;
  value: string;
}) => (
  <View className="mb-3">
    <Text className="mb-1 text-xs font-semibold text-muted">{label}</Text>
    <TextInput
      accessibilityLabel={label}
      autoCapitalize={autoCapitalize}
      className="rounded-xl border border-border bg-background px-3 py-2.5 text-sm text-foreground"
      keyboardType={keyboardType}
      onChangeText={onChangeText}
      placeholder={placeholder}
      placeholderTextColor="#8a8f98"
      value={value}
    />
  </View>
);

export const EmptyNote = ({ children }: { children: React.ReactNode }) => (
  <Text className="py-4 text-center text-sm text-muted">{children}</Text>
);

export const StatusLine = ({
  message,
  tone = "info",
}: {
  message: string | null;
  tone?: "error" | "info";
}) =>
  message ? (
    <Text
      accessibilityLiveRegion="polite"
      className={`mb-3 text-xs ${
        tone === "error" ? "text-red-400" : "text-muted"
      }`}
    >
      {message}
    </Text>
  ) : null;
