import { Ionicons } from "@expo/vector-icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import React, { useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { readApiJson } from "@/lib/api";
import { apiClient } from "@/lib/api-client";

interface MemberOrg {
  organization: {
    bio?: string | null;
    city?: string | null;
    id: string;
    name: string;
    slug: string;
    state?: string | null;
    stripeOnboardingStatus?: string | null;
  };
  role: "admin" | "editor" | "owner";
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replaceAll(/[^a-z0-9]+/gu, "-")
    .replaceAll(/^-+|-+$/gu, "");
}

export default function OrganizerOrganizationsScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery({
    queryFn: () =>
      readApiJson<{ organizations: MemberOrg[] }>(
        apiClient.api.v1.organizations.me.$get()
      ),
    queryKey: ["organizations", "me", "full"],
  });

  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugEdited, setSlugEdited] = useState(false);
  const [city, setCity] = useState("");
  const [state, setState] = useState("");
  const [bio, setBio] = useState("");

  const createOrg = useMutation({
    mutationFn: (input: {
      bio?: string;
      city?: string;
      name: string;
      slug: string;
      state?: string;
    }) =>
      readApiJson<{ organization: { id: string; name: string } }>(
        apiClient.api.v1.organizations.$post({ json: input })
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["organizations"] });
      await queryClient.invalidateQueries({ queryKey: ["organizer"] });
      setShowCreate(false);
      setName("");
      setSlug("");
      setSlugEdited(false);
      setCity("");
      setState("");
      setBio("");
    },
  });

  const organizations = data?.organizations ?? [];

  const handleCreate = () => {
    const trimmedName = name.trim();
    const resolvedSlug = slugify(slug || trimmedName);
    if (trimmedName.length < 2 || resolvedSlug.length < 2) {
      Alert.alert(
        "Check club details",
        "Enter a club name (at least 2 characters)."
      );
      return;
    }
    createOrg.mutate(
      {
        bio: bio.trim() || undefined,
        city: city.trim() || undefined,
        name: trimmedName,
        slug: resolvedSlug,
        state: state.trim() || undefined,
      },
      {
        onError: (err) => {
          Alert.alert(
            "Could not create club",
            err instanceof Error ? err.message : "Try another club slug."
          );
        },
      }
    );
  };

  return (
    <SafeAreaView edges={["bottom"]} className="flex-1 bg-background">
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
      >
        <View className="mb-4 flex-row items-center justify-between">
          <View className="flex-1 pr-2">
            <Text className="text-xl font-black text-foreground">
              Your Clubs
            </Text>
            <Text className="mt-0.5 text-xs text-muted">
              Clubs own events, leagues, and Stripe payouts.
            </Text>
          </View>
          <Pressable
            onPress={() => setShowCreate((prev) => !prev)}
            className="flex-row items-center gap-1 rounded-xl bg-[#005c23] px-3.5 py-2.5"
          >
            <Ionicons
              name={showCreate ? "close" : "add"}
              size={16}
              color="#ffffff"
            />
            <Text className="text-xs font-bold text-white">
              {showCreate ? "Cancel" : "New Club"}
            </Text>
          </Pressable>
        </View>

        {showCreate ? (
          <View className="mb-5 gap-3 rounded-2xl border border-border bg-surface p-4">
            <Text className="text-sm font-bold text-foreground">
              Create Organization
            </Text>
            <TextInput
              value={name}
              onChangeText={(val) => {
                setName(val);
                if (!slugEdited) {
                  setSlug(slugify(val));
                }
              }}
              placeholder="Club name (e.g. Little Rock Pickleball)"
              placeholderTextColor="#6b7280"
              className="rounded-xl border border-border bg-surface-secondary px-3.5 py-2.5 text-sm text-foreground"
            />
            <TextInput
              value={slug}
              onChangeText={(val) => {
                setSlugEdited(true);
                setSlug(slugify(val));
              }}
              placeholder="url-slug"
              placeholderTextColor="#6b7280"
              className="rounded-xl border border-border bg-surface-secondary px-3.5 py-2.5 text-sm text-foreground"
            />
            <View className="flex-row gap-2">
              <TextInput
                value={city}
                onChangeText={setCity}
                placeholder="City"
                placeholderTextColor="#6b7280"
                className="flex-1 rounded-xl border border-border bg-surface-secondary px-3.5 py-2.5 text-sm text-foreground"
              />
              <TextInput
                value={state}
                onChangeText={setState}
                placeholder="State"
                placeholderTextColor="#6b7280"
                className="w-24 rounded-xl border border-border bg-surface-secondary px-3.5 py-2.5 text-sm text-foreground"
              />
            </View>
            <TextInput
              value={bio}
              onChangeText={setBio}
              placeholder="Short bio (optional)"
              placeholderTextColor="#6b7280"
              className="rounded-xl border border-border bg-surface-secondary px-3.5 py-2.5 text-sm text-foreground"
            />
            <Pressable
              onPress={handleCreate}
              disabled={createOrg.isPending}
              className="items-center rounded-xl bg-[#005c23] py-3"
            >
              {createOrg.isPending ? (
                <ActivityIndicator color="#ffffff" size="small" />
              ) : (
                <Text className="text-xs font-bold text-white">Create Club</Text>
              )}
            </Pressable>
          </View>
        ) : null}

        {isLoading ? (
          <View className="items-center py-12">
            <ActivityIndicator color="#005c23" />
          </View>
        ) : organizations.length === 0 ? (
          <View className="items-center rounded-2xl border border-border bg-surface p-6">
            <Ionicons name="business-outline" size={30} color="#005c23" />
            <Text className="mt-2 text-sm font-bold text-foreground">
              No clubs yet
            </Text>
            <Text className="mt-1 text-center text-xs text-muted">
              Tap New Club above to create an organization and unlock event and
              league hosting.
            </Text>
          </View>
        ) : (
          <View className="gap-3">
            {organizations.map(({ organization, role }) => (
              <View
                key={organization.id}
                className="rounded-2xl border border-border bg-surface p-4"
              >
                <View className="flex-row items-center justify-between">
                  <Text className="text-base font-bold text-foreground">
                    {organization.name}
                  </Text>
                  <View className="rounded-md bg-[#005c23] px-2 py-0.5">
                    <Text className="text-[10px] font-bold uppercase text-white">
                      {role}
                    </Text>
                  </View>
                </View>

                <Text className="mt-1 text-xs text-muted">
                  @{organization.slug}
                  {organization.city || organization.state
                    ? ` · ${[organization.city, organization.state].filter(Boolean).join(", ")}`
                    : ""}
                </Text>

                {organization.bio ? (
                  <Text className="mt-2 text-xs text-muted">
                    {organization.bio}
                  </Text>
                ) : null}

                <View className="mt-3 flex-row gap-2">
                  {role === "owner" || role === "admin" ? (
                    <Pressable
                      onPress={() =>
                        router.push(
                          `/u/organizer/tournaments/new?orgId=${organization.id}` as never
                        )
                      }
                      className="rounded-xl bg-[#005c23] px-3 py-2"
                    >
                      <Text className="text-xs font-bold text-white">
                        Host Event
                      </Text>
                    </Pressable>
                  ) : null}
                  {role === "owner" ? (
                    <Pressable
                      onPress={() =>
                        router.push("/u/organizer/payments" as never)
                      }
                      className="rounded-xl border border-border bg-surface-secondary px-3 py-2"
                    >
                      <Text className="text-xs font-bold text-foreground">
                        Payouts
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
              </View>
            ))}
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
