import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { useLocalSearchParams, useRouter } from "expo-router";
import React, { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";

import { readApiJson } from "@/lib/api";
import { apiClient } from "@/lib/api-client";
import {
  CAPACITY_PRESETS,
  MIN_CAPACITY,
  type WizardBracketType,
  type WizardEventType,
  type WizardStep,
  bracketPreviewText,
  bracketTypeLabels,
  eventTypeLabels,
  feeBreakdown,
  formatCents,
  normalizeCourtLabels,
  parseCapacity,
  parseEntryFeeCents,
  roundRobinMath,
  singleEliminationMath,
  supportsUnlimitedCapacity,
} from "@/lib/event-wizard";
import { useCreateEvent } from "@/lib/hooks/use-events";
import { useMyManagerOrganizations } from "@/lib/hooks/use-leagues";

interface LocationCandidate {
  googlePlaceId?: string;
  label: string;
  subtitle?: string;
  venueId?: string;
}

const FORMAT_CARDS: Array<{
  description: string;
  eventType: WizardEventType;
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
}> = [
  {
    description: "Single-elimination or round-robin draw with live brackets.",
    eventType: "tournament",
    icon: "trophy-outline",
    title: "Tournament",
  },
  {
    description: "Multi-week seasons, ladders, and weekly matchups.",
    eventType: "league",
    icon: "calendar-outline",
    title: "League",
  },
  {
    description: "Casual drop-in court sessions with flexible player count.",
    eventType: "open_play",
    icon: "people-outline",
    title: "Open play",
  },
  {
    description: "Skills, drills, and coached sessions.",
    eventType: "clinic",
    icon: "school-outline",
    title: "Clinic",
  },
];

function nextSaturdayAtNine(): string {
  const date = new Date();
  const daysUntilSat = (6 - date.getDay() + 7) % 7 || 7;
  date.setDate(date.getDate() + daysUntilSat);
  date.setHours(9, 0, 0, 0);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function parseStartDate(raw: string): Date | null {
  const normalized = raw.trim().replace(" ", "T");
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function EventWizard() {
  const router = useRouter();
  const { orgId } = useLocalSearchParams<{ orgId?: string }>();
  const {
    data: orgsData,
    error: orgsError,
    isLoading: orgsLoading,
    refetch: refetchOrgs,
  } = useMyManagerOrganizations();
  const createEvent = useCreateEvent();

  const organizations = orgsData?.organizations ?? [];
  const [step, setStep] = useState<WizardStep>(1);
  const [organizationId, setOrganizationId] = useState("");
  const [eventType, setEventType] = useState<WizardEventType>("tournament");
  const [bracketType, setBracketType] =
    useState<WizardBracketType>("single_elimination");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [startsAtInput, setStartsAtInput] = useState(nextSaturdayAtNine);
  const [capacityText, setCapacityText] = useState("16");
  const [unlimited, setUnlimited] = useState(false);
  const [entryFeeText, setEntryFeeText] = useState("0");
  const [courtsText, setCourtsText] = useState("Court 1, Court 2, Center Court");
  const [locationQuery, setLocationQuery] = useState("");
  const [locationResults, setLocationResults] = useState<LocationCandidate[]>([]);
  const [searchingLocation, setSearchingLocation] = useState(false);
  const [selectedLocation, setSelectedLocation] =
    useState<LocationCandidate | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (organizationId || organizations.length === 0) {
      return;
    }
    if (
      orgId &&
      organizations.some((item) => item.organization.id === orgId)
    ) {
      setOrganizationId(orgId);
      return;
    }
    if (organizations[0]) {
      setOrganizationId(organizations[0].organization.id);
    }
  }, [orgId, organizationId, organizations]);

  const selectedOrg = useMemo(
    () =>
      organizations.find((item) => item.organization.id === organizationId)
        ?.organization ?? null,
    [organizationId, organizations]
  );

  const allowUnlimited = supportsUnlimitedCapacity(eventType);
  const parsedCapacity =
    allowUnlimited && unlimited ? null : parseCapacity(capacityText);
  const parsedFeeCents = parseEntryFeeCents(entryFeeText);
  const courts = normalizeCourtLabels(courtsText.split(","));

  const handleSelectFormat = (chosen: WizardEventType) => {
    if (Platform.OS === "ios") {
      void Haptics.selectionAsync();
    }
    if (chosen === "league") {
      router.push("/u/organizer/leagues/new" as never);
      return;
    }
    setErrorMessage(null);
    setEventType(chosen);
    if (!supportsUnlimitedCapacity(chosen)) {
      setUnlimited(false);
    }
    if (organizationId) {
      setStep(2);
    } else {
      setErrorMessage("Select a club first.");
    }
  };

  const handleSearchLocations = async () => {
    const q = locationQuery.trim();
    if (!q) {
      return;
    }
    setSearchingLocation(true);
    setErrorMessage(null);
    try {
      const placesRes = await readApiJson<{
        places: Array<{
          formattedAddress?: string;
          name: string;
          placeId: string;
        }>;
      }>(apiClient.api.v1.places.search.$get({ query: { q } }));
      const mapped = (placesRes.places ?? []).map((p) => ({
        googlePlaceId: p.placeId,
        label: p.name,
        subtitle: p.formattedAddress,
      }));
      if (mapped.length > 0) {
        setLocationResults(mapped);
        setSearchingLocation(false);
        return;
      }
    } catch {
      // Fall back to existing saved venues when Google Places is unavailable.
    }

    try {
      const venuesRes = await readApiJson<{
        venues: Array<{
          city?: string | null;
          id: string;
          name: string;
          state?: string | null;
        }>;
      }>(apiClient.api.v1.venues.$get({ query: { q } }));
      setLocationResults(
        (venuesRes.venues ?? []).map((v) => ({
          label: v.name,
          subtitle: [v.city, v.state].filter(Boolean).join(", "),
          venueId: v.id,
        }))
      );
    } catch {
      setLocationResults([]);
    } finally {
      setSearchingLocation(false);
    }
  };

  const validateStep2 = (): boolean => {
    if (!organizationId) {
      setErrorMessage("Choose the club hosting this event.");
      return false;
    }
    if (!name.trim()) {
      setErrorMessage("Enter an event name.");
      return false;
    }
    const startDate = parseStartDate(startsAtInput);
    if (!startDate) {
      setErrorMessage("Enter a valid start date/time (YYYY-MM-DD HH:MM).");
      return false;
    }
    if (startDate.getTime() <= Date.now()) {
      setErrorMessage("Pick a start time in the future.");
      return false;
    }
    if (!(allowUnlimited && unlimited) && parsedCapacity === null) {
      setErrorMessage(
        `Capacity must be a whole number of at least ${MIN_CAPACITY} players.`
      );
      return false;
    }
    setErrorMessage(null);
    return true;
  };

  const handleSubmit = async (status: "draft" | "published") => {
    if (!validateStep2()) {
      return;
    }
    if (parsedFeeCents === null) {
      setErrorMessage("Entry fee must be between $0 and $10,000.");
      return;
    }
    if (status === "published" && !selectedLocation) {
      setErrorMessage("Search and select a venue before publishing.");
      return;
    }
    const startDate = parseStartDate(startsAtInput);
    if (!startDate) {
      setErrorMessage("Invalid start date.");
      return;
    }

    setErrorMessage(null);
    try {
      const result = await createEvent.mutateAsync({
        bracketType,
        capacity: parsedCapacity ?? undefined,
        courtLabels: courts,
        description: description.trim() || undefined,
        entryFeeCents: parsedFeeCents,
        eventType,
        googlePlaceId: selectedLocation?.googlePlaceId,
        name: name.trim(),
        organizationId,
        startsAt: startDate.toISOString(),
        status,
        venueId: selectedLocation?.venueId,
      });

      if (Platform.OS === "ios") {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      }
      router.replace(`/u/organizer/tournaments/${result.event.id}` as never);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Could not create event."
      );
    }
  };

  if (orgsLoading) {
    return (
      <View className="flex-1 items-center justify-center bg-background p-6">
        <ActivityIndicator color="#005c23" />
        <Text className="mt-2 text-sm text-muted">Loading your clubs...</Text>
      </View>
    );
  }

  if (orgsError) {
    return (
      <View className="flex-1 items-center justify-center bg-background p-6">
        <Text className="text-base font-bold text-foreground">
          Could not load clubs
        </Text>
        <Text className="mt-1 text-center text-xs text-muted">
          {orgsError instanceof Error ? orgsError.message : "Try again."}
        </Text>
        <Pressable
          onPress={() => {
            void refetchOrgs();
          }}
          className="mt-4 rounded-xl bg-[#005c23] px-4 py-2.5"
        >
          <Text className="text-xs font-bold text-white">Retry</Text>
        </Pressable>
      </View>
    );
  }

  // Zero-club gate: personal hosting is disabled.
  if (organizations.length === 0) {
    return (
      <View className="flex-1 items-center justify-center bg-background p-6">
        <Ionicons name="business-outline" size={36} color="#005c23" />
        <Text className="mt-3 text-lg font-black text-foreground">
          Club required to host
        </Text>
        <Text className="mt-1.5 text-center text-xs leading-relaxed text-muted">
          Events on RallyCasts are hosted by an organization where you are an
          owner or admin. Create or join a club first.
        </Text>
        <Pressable
          onPress={() => router.push("/u/organizer/organizations" as never)}
          className="mt-5 rounded-xl bg-[#005c23] px-5 py-3"
        >
          <Text className="text-xs font-bold text-white">
            Manage Organizations
          </Text>
        </Pressable>
      </View>
    );
  }

  const fee = parsedFeeCents !== null ? feeBreakdown(parsedFeeCents, parsedCapacity) : null;

  return (
    <ScrollView
      className="flex-1 bg-background"
      showsVerticalScrollIndicator={false}
      contentContainerStyle={{ padding: 16, paddingBottom: 48 }}
    >
      {/* Stepper */}
      <View className="mb-5 flex-row items-center gap-2">
        {([1, 2, 3] as const).map((n) => (
          <View
            key={n}
            className={`h-1.5 flex-1 rounded-full ${
              step >= n ? "bg-[#005c23]" : "bg-surface-secondary"
            }`}
          />
        ))}
      </View>

      {errorMessage ? (
        <View className="mb-4 rounded-xl border border-red-500/40 bg-red-500/10 p-3">
          <Text className="text-xs font-semibold text-red-400">
            {errorMessage}
          </Text>
        </View>
      ) : null}

      {step === 1 ? (
        <View className="gap-5">
          <View>
            <Text className="text-xs font-bold uppercase tracking-wider text-muted">
              Step 1 · Hosting Club
            </Text>
            <View className="mt-2 gap-2">
              {organizations.map(({ organization, role }) => {
                const active = organization.id === organizationId;
                return (
                  <Pressable
                    key={organization.id}
                    onPress={() => setOrganizationId(organization.id)}
                    className={`flex-row items-center justify-between rounded-2xl border p-3.5 ${
                      active
                        ? "border-[#005c23] bg-[#005c23]/15"
                        : "border-border bg-surface"
                    }`}
                  >
                    <View>
                      <Text className="text-sm font-bold text-foreground">
                        {organization.name}
                      </Text>
                      <Text className="text-[11px] capitalize text-muted">
                        {role}
                      </Text>
                    </View>
                    {active ? (
                      <Ionicons name="checkmark-circle" size={20} color="#005c23" />
                    ) : null}
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View>
            <Text className="text-xs font-bold uppercase tracking-wider text-muted">
              Choose Event Format
            </Text>
            <View className="mt-2 gap-2.5">
              {FORMAT_CARDS.map((card) => (
                <Pressable
                  key={card.eventType}
                  onPress={() => handleSelectFormat(card.eventType)}
                  className="flex-row items-center gap-3 rounded-2xl border border-border bg-surface p-4 active:opacity-85"
                >
                  <View className="size-10 items-center justify-center rounded-xl bg-[#005c23]">
                    <Ionicons name={card.icon} size={20} color="#ffffff" />
                  </View>
                  <View className="flex-1">
                    <Text className="text-sm font-bold text-foreground">
                      {card.title}
                    </Text>
                    <Text className="mt-0.5 text-xs text-muted">
                      {card.description}
                    </Text>
                  </View>
                  <Ionicons name="chevron-forward" size={18} color="#9ca3af" />
                </Pressable>
              ))}
            </View>
          </View>
        </View>
      ) : null}

      {step === 2 ? (
        <View className="gap-4">
          <Pressable
            onPress={() => setStep(1)}
            className="flex-row items-center gap-1 self-start py-1"
          >
            <Ionicons name="arrow-back" size={16} color="#9ca3af" />
            <Text className="text-xs font-semibold text-muted">
              Back to format ({eventTypeLabels[eventType]})
            </Text>
          </Pressable>

          <View>
            <Text className="mb-1.5 text-xs font-bold text-foreground">
              Event Name
            </Text>
            <TextInput
              value={name}
              onChangeText={setName}
              placeholder="e.g. Saturday Open 4.0"
              placeholderTextColor="#6b7280"
              className="rounded-xl border border-border bg-surface px-3.5 py-3 text-sm text-foreground"
            />
          </View>

          {eventType === "tournament" ? (
            <View>
              <Text className="mb-1.5 text-xs font-bold text-foreground">
                Bracket Style
              </Text>
              <View className="flex-row gap-2">
                {(["single_elimination", "round_robin"] as const).map((bt) => {
                  const active = bracketType === bt;
                  return (
                    <Pressable
                      key={bt}
                      onPress={() => setBracketType(bt)}
                      className={`flex-1 rounded-xl border p-3 ${
                        active
                          ? "border-[#005c23] bg-[#005c23]"
                          : "border-border bg-surface"
                      }`}
                    >
                      <Text
                        className={`text-center text-xs font-bold ${
                          active ? "text-white" : "text-foreground"
                        }`}
                      >
                        {bracketTypeLabels[bt]}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ) : null}

          <View>
            <Text className="mb-1.5 text-xs font-bold text-foreground">
              Start Date & Time (YYYY-MM-DD HH:MM)
            </Text>
            <TextInput
              value={startsAtInput}
              onChangeText={setStartsAtInput}
              placeholder="2026-10-18 09:00"
              placeholderTextColor="#6b7280"
              className="rounded-xl border border-border bg-surface px-3.5 py-3 text-sm text-foreground"
            />
          </View>

          {/* Location / Venue Picker */}
          <View>
            <Text className="mb-1.5 text-xs font-bold text-foreground">
              Venue / Courts
            </Text>
            <View className="flex-row gap-2">
              <TextInput
                value={locationQuery}
                onChangeText={setLocationQuery}
                placeholder="Search park or club..."
                placeholderTextColor="#6b7280"
                onSubmitEditing={() => {
                  void handleSearchLocations();
                }}
                className="flex-1 rounded-xl border border-border bg-surface px-3.5 py-3 text-sm text-foreground"
              />
              <Pressable
                onPress={() => {
                  void handleSearchLocations();
                }}
                className="items-center justify-center rounded-xl bg-[#005c23] px-4"
              >
                {searchingLocation ? (
                  <ActivityIndicator color="#ffffff" size="small" />
                ) : (
                  <Text className="text-xs font-bold text-white">Search</Text>
                )}
              </Pressable>
            </View>

            {selectedLocation ? (
              <View className="mt-2 flex-row items-center justify-between rounded-xl border border-[#005c23] bg-[#005c23]/15 px-3 py-2.5">
                <View className="flex-1 pr-2">
                  <Text className="text-xs font-bold text-foreground">
                    {selectedLocation.label}
                  </Text>
                  {selectedLocation.subtitle ? (
                    <Text className="text-[11px] text-muted">
                      {selectedLocation.subtitle}
                    </Text>
                  ) : null}
                </View>
                <Pressable onPress={() => setSelectedLocation(null)}>
                  <Ionicons name="close-circle" size={18} color="#9ca3af" />
                </Pressable>
              </View>
            ) : null}

            {locationResults.length > 0 && !selectedLocation ? (
              <View className="mt-2 gap-1.5">
                {locationResults.slice(0, 5).map((item, idx) => (
                  <Pressable
                    key={`${item.venueId ?? item.googlePlaceId ?? idx}`}
                    onPress={() => {
                      setSelectedLocation(item);
                      setLocationResults([]);
                    }}
                    className="rounded-xl border border-border bg-surface px-3 py-2.5"
                  >
                    <Text className="text-xs font-bold text-foreground">
                      {item.label}
                    </Text>
                    {item.subtitle ? (
                      <Text className="text-[11px] text-muted">
                        {item.subtitle}
                      </Text>
                    ) : null}
                  </Pressable>
                ))}
              </View>
            ) : null}
          </View>

          {/* Flexible Capacity */}
          <View>
            <View className="mb-1.5 flex-row items-center justify-between">
              <Text className="text-xs font-bold text-foreground">
                Max Players
              </Text>
              {allowUnlimited ? (
                <Pressable
                  onPress={() => setUnlimited((prev) => !prev)}
                  className={`rounded-full border px-3 py-1 ${
                    unlimited
                      ? "border-[#005c23] bg-[#005c23]"
                      : "border-border bg-surface"
                  }`}
                >
                  <Text
                    className={`text-[11px] font-bold ${
                      unlimited ? "text-white" : "text-muted"
                    }`}
                  >
                    No limit
                  </Text>
                </Pressable>
              ) : null}
            </View>

            <View className="flex-row flex-wrap gap-2">
              {CAPACITY_PRESETS.map((preset) => {
                const active = !unlimited && parsedCapacity === preset;
                return (
                  <Pressable
                    key={preset}
                    disabled={unlimited}
                    onPress={() => setCapacityText(String(preset))}
                    className={`rounded-xl border px-3.5 py-2 ${
                      active
                        ? "border-[#005c23] bg-[#005c23]"
                        : "border-border bg-surface"
                    } ${unlimited ? "opacity-40" : ""}`}
                  >
                    <Text
                      className={`text-xs font-bold ${
                        active ? "text-white" : "text-foreground"
                      }`}
                    >
                      {preset}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {!unlimited ? (
              <View className="mt-2.5 flex-row items-center gap-2">
                <Pressable
                  onPress={() => {
                    const next = Math.max(
                      MIN_CAPACITY,
                      (parsedCapacity ?? MIN_CAPACITY) - 1
                    );
                    setCapacityText(String(next));
                  }}
                  className="size-10 items-center justify-center rounded-xl border border-border bg-surface"
                >
                  <Ionicons name="remove" size={18} color="#9ca3af" />
                </Pressable>
                <TextInput
                  value={capacityText}
                  onChangeText={(val) =>
                    setCapacityText(val.replaceAll(/\D/gu, ""))
                  }
                  keyboardType="number-pad"
                  className="flex-1 rounded-xl border border-border bg-surface py-2.5 text-center text-sm font-bold text-foreground"
                />
                <Pressable
                  onPress={() => {
                    const next = (parsedCapacity ?? MIN_CAPACITY) + 1;
                    setCapacityText(String(next));
                  }}
                  className="size-10 items-center justify-center rounded-xl border border-border bg-surface"
                >
                  <Ionicons name="add" size={18} color="#9ca3af" />
                </Pressable>
              </View>
            ) : null}

            {/* Live Bracket Math */}
            {eventType === "tournament" && parsedCapacity ? (
              <View className="mt-2.5 rounded-xl border border-border bg-surface p-3">
                <Text className="text-xs font-semibold text-foreground">
                  {bracketPreviewText(bracketType, parsedCapacity)}
                </Text>
                {bracketType === "single_elimination" ? (
                  <Text className="mt-1 text-[11px] text-muted">
                    Bracket size {singleEliminationMath(parsedCapacity).bracketSize} ·{" "}
                    {singleEliminationMath(parsedCapacity).byes} first-round byes
                  </Text>
                ) : roundRobinMath(parsedCapacity).advisory ? (
                  <Text className="mt-1 text-[11px] text-muted">
                    Large round robin — consider Single Elimination or splitting
                    courts.
                  </Text>
                ) : null}
              </View>
            ) : null}
          </View>

          <View>
            <Text className="mb-1.5 text-xs font-bold text-foreground">
              Description (optional)
            </Text>
            <TextInput
              value={description}
              onChangeText={setDescription}
              multiline
              numberOfLines={3}
              placeholder="Skill levels, check-in notes, format details..."
              placeholderTextColor="#6b7280"
              className="rounded-xl border border-border bg-surface px-3.5 py-3 text-sm text-foreground"
            />
          </View>

          <Pressable
            onPress={() => {
              if (validateStep2()) {
                setStep(3);
              }
            }}
            className="mt-2 items-center rounded-2xl bg-[#005c23] py-3.5"
          >
            <Text className="text-sm font-bold text-white">
              Continue to Entry Fee & Publish
            </Text>
          </Pressable>
        </View>
      ) : null}

      {step === 3 ? (
        <View className="gap-4">
          <Pressable
            onPress={() => setStep(2)}
            className="flex-row items-center gap-1 self-start py-1"
          >
            <Ionicons name="arrow-back" size={16} color="#9ca3af" />
            <Text className="text-xs font-semibold text-muted">
              Back to details
            </Text>
          </Pressable>

          <View>
            <Text className="mb-1.5 text-xs font-bold text-foreground">
              Entry Fee ($0 – $10,000)
            </Text>
            <TextInput
              value={entryFeeText}
              onChangeText={setEntryFeeText}
              keyboardType="decimal-pad"
              placeholder="0"
              placeholderTextColor="#6b7280"
              className="rounded-xl border border-border bg-surface px-3.5 py-3 text-sm font-bold text-foreground"
            />
            {fee && parsedFeeCents !== null && parsedFeeCents > 0 ? (
              <Text className="mt-1.5 text-xs text-muted">
                10% platform fee ({formatCents(fee.feeCents)}) · You keep{" "}
                {formatCents(fee.netPerPlayerCents)} per player
                {fee.projectedNetCents !== null
                  ? ` (${formatCents(fee.projectedNetCents)} max net)`
                  : ""}
              </Text>
            ) : (
              <Text className="mt-1.5 text-xs text-muted">
                Free registration — players join with one tap.
              </Text>
            )}
          </View>

          <View>
            <Text className="mb-1.5 text-xs font-bold text-foreground">
              Courts (comma-separated)
            </Text>
            <TextInput
              value={courtsText}
              onChangeText={setCourtsText}
              placeholder="Court 1, Court 2, Center Court"
              placeholderTextColor="#6b7280"
              className="rounded-xl border border-border bg-surface px-3.5 py-3 text-sm text-foreground"
            />
          </View>

          {/* Live Summary */}
          <View className="rounded-2xl border border-border bg-surface p-4">
            <Text className="text-xs font-bold uppercase tracking-wider text-muted">
              Event Summary
            </Text>
            <Text className="mt-2 text-base font-black text-foreground">
              {name.trim() || "Untitled Event"}
            </Text>
            <Text className="mt-1 text-xs text-muted">
              Hosted by {selectedOrg?.name ?? "Your Club"} ·{" "}
              {eventTypeLabels[eventType]}
            </Text>
            <Text className="mt-1 text-xs text-muted">
              {selectedLocation?.label ?? "No venue selected yet"} ·{" "}
              {parsedCapacity ? `${parsedCapacity} Players` : "No limit"}
            </Text>
            <Text className="mt-1 text-xs font-semibold text-foreground">
              Entry:{" "}
              {parsedFeeCents ? formatCents(parsedFeeCents) : "Free"} ·{" "}
              {courts.length} court{courts.length === 1 ? "" : "s"}
            </Text>
          </View>

          <View className="gap-2.5">
            <Pressable
              onPress={() => {
                void handleSubmit("published");
              }}
              disabled={createEvent.isPending}
              className="items-center rounded-2xl bg-[#005c23] py-3.5 disabled:opacity-50"
            >
              {createEvent.isPending ? (
                <ActivityIndicator color="#ffffff" size="small" />
              ) : (
                <Text className="text-sm font-bold text-white">
                  Publish Event
                </Text>
              )}
            </Pressable>

            <Pressable
              onPress={() => {
                void handleSubmit("draft");
              }}
              disabled={createEvent.isPending}
              className="items-center rounded-2xl border border-border bg-surface py-3 disabled:opacity-50"
            >
              <Text className="text-xs font-bold text-foreground">
                Save as Draft
              </Text>
            </Pressable>
          </View>
        </View>
      ) : null}
    </ScrollView>
  );
}
