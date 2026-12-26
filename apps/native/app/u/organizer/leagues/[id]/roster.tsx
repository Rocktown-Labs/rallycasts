import { Stack, useLocalSearchParams } from "expo-router";
import React, { useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  Share,
  Switch,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import {
  EmptyNote,
  Field,
  GhostButton,
  Pill,
  PrimaryButton,
  SectionCard,
  StatusLine,
} from "@/components/leagues/ops-ui";
import { useLeague } from "@/lib/hooks/use-leagues";
import { fetchRosterCsv } from "@/lib/league-wave5-api";
import {
  type AddRosterInput,
  type CreateDivisionInput,
  type LeagueDivision,
  type LeagueTeam,
  type RosterMember,
  useAddRosterMember,
  useAddSub,
  useAddTeamMember,
  useCreateDivision,
  useCreateTeam,
  useDeleteDivision,
  useLeagueDivisions,
  useLeagueRoster,
  useRemoveRosterMember,
  useRemoveSub,
  useRemoveTeamMember,
  useUpdateRosterMember,
  useUpdateTeam,
} from "@/lib/hooks/use-league-operations";
import {
  type DivisionForm,
  type RosterAddForm,
  buildAddRosterBody,
  buildDivisionBody,
  leagueOpsErrorMessage,
} from "@/lib/league-ops";

type PlayerFilter = "all" | "free_agents" | "subs";
const STARTER_LIMIT = 2;

const EMPTY_ADD: RosterAddForm = {
  divisionId: "",
  partner: "",
  rating: "",
  username: "",
};
const EMPTY_DIVISION: DivisionForm = {
  name: "",
  skillMax: "",
  skillMin: "",
  sortOrder: 0,
};

export default function OrganizerRosterScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const leagueId = id ?? "";

  const league = useLeague(leagueId);
  const [includeInactive, setIncludeInactive] = useState(false);
  const roster = useLeagueRoster(leagueId, includeInactive);
  const divisions = useLeagueDivisions(leagueId);

  const [filter, setFilter] = useState<PlayerFilter>("all");
  const [addMode, setAddMode] = useState<"pair" | "single">("single");
  const [addForm, setAddForm] = useState<RosterAddForm>(EMPTY_ADD);
  const [divisionForm, setDivisionForm] = useState<DivisionForm>(EMPTY_DIVISION);
  const [teamName, setTeamName] = useState("");
  const [captainId, setCaptainId] = useState<string | null>(null);
  const [starterName, setStarterName] = useState<Record<string, string>>({});
  const [subName, setSubName] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<{ message: string; tone: "error" | "info" } | null>(null);

  const addMember = useAddRosterMember(leagueId);
  const updateMember = useUpdateRosterMember(leagueId);
  const removeMember = useRemoveRosterMember(leagueId);
  const createDivision = useCreateDivision(leagueId);
  const deleteDivision = useDeleteDivision(leagueId);
  const createTeam = useCreateTeam(leagueId);
  const updateTeam = useUpdateTeam(leagueId);
  const addStarter = useAddTeamMember(leagueId);
  const removeStarter = useRemoveTeamMember(leagueId);
  const addSub = useAddSub(leagueId);
  const removeSub = useRemoveSub(leagueId);

  const leagueData = league.data?.league;
  const isSingles = leagueData?.matchupType === "singles";
  const members = roster.data?.members ?? [];
  const teams = roster.data?.teams ?? [];
  const divisionList: LeagueDivision[] = divisions.data?.divisions ?? [];

  const teamActive = useMemo(() => {
    const map = new Map<string, boolean>();
    for (const team of teams) {
      map.set(team.id, team.active);
    }
    return map;
  }, [teams]);

  const visibleMembers = useMemo(() => {
    if (filter === "subs") {
      return members.filter((m) => m.isSub);
    }
    if (filter === "free_agents") {
      return members.filter(
        (m) => m.active && !m.isSub && (!m.teamId || teamActive.get(m.teamId) === false)
      );
    }
    return members;
  }, [filter, members, teamActive]);

  const fail = (err: unknown) =>
    setStatus({ message: leagueOpsErrorMessage(err), tone: "error" });
  const ok = (message: string) => setStatus({ message, tone: "info" });

  const submitAdd = () => {
    const body = buildAddRosterBody(addMode, addForm);
    if (typeof body === "string") {
      setStatus({ message: body, tone: "error" });
      return;
    }
    addMember.mutate(body as AddRosterInput, {
      onError: fail,
      onSuccess: () => {
        setAddForm(EMPTY_ADD);
        ok(addMode === "pair" ? "Pair added to the roster." : "Player added to the roster.");
      },
    });
  };

  const submitDivision = () => {
    const body = buildDivisionBody({ ...divisionForm, sortOrder: divisionList.length });
    if (typeof body === "string") {
      setStatus({ message: body, tone: "error" });
      return;
    }
    createDivision.mutate(body as CreateDivisionInput, {
      onError: fail,
      onSuccess: () => {
        setDivisionForm(EMPTY_DIVISION);
        ok("Division added.");
      },
    });
  };

  const confirmDeleteDivision = (division: LeagueDivision) => {
    Alert.alert("Delete division?", `${division.name} will be removed.`, [
      { style: "cancel", text: "Keep" },
      {
        onPress: () =>
          deleteDivision.mutate(division.id, {
            onError: fail,
            onSuccess: () => ok("Division deleted."),
          }),
        style: "destructive",
        text: "Delete",
      },
    ]);
  };

  const confirmRemoveMember = (member: RosterMember) => {
    Alert.alert(
      "Remove from roster?",
      `${member.displayName} will be removed. Players with match history are kept as inactive.`,
      [
        { style: "cancel", text: "Keep" },
        {
          onPress: () =>
            removeMember.mutate(member.id, {
              onError: fail,
              onSuccess: () => ok(`${member.displayName} removed.`),
            }),
          style: "destructive",
          text: "Remove",
        },
      ]
    );
  };

  const createTeamNow = () => {
    const name = teamName.trim();
    if (!name) {
      setStatus({ message: "Give the team a name.", tone: "error" });
      return;
    }
    if (!captainId) {
      setStatus({ message: "Pick a captain from the roster.", tone: "error" });
      return;
    }
    createTeam.mutate(
      { captainUserId: captainId, name },
      {
        onError: fail,
        onSuccess: () => {
          setTeamName("");
          setCaptainId(null);
          ok("Team created.");
        },
      }
    );
  };

  const addStarterNow = (team: LeagueTeam) => {
    const username = (starterName[team.id] ?? "").trim().replace(/^@+/u, "");
    if (!username) {
      setStatus({ message: "Enter the player's username.", tone: "error" });
      return;
    }
    addStarter.mutate(
      { json: { username }, teamId: team.id },
      {
        onError: fail,
        onSuccess: () => {
          setStarterName((prev) => ({ ...prev, [team.id]: "" }));
          ok(`Added to ${team.name}.`);
        },
      }
    );
  };

  const addSubNow = (team: LeagueTeam) => {
    const username = (subName[team.id] ?? "").trim().replace(/^@+/u, "");
    if (!username) {
      setStatus({ message: "Enter the sub's username.", tone: "error" });
      return;
    }
    addSub.mutate(
      { json: { username }, teamId: team.id },
      {
        onError: fail,
        onSuccess: () => {
          setSubName((prev) => ({ ...prev, [team.id]: "" }));
          ok(`Sub added to ${team.name}.`);
        },
      }
    );
  };

  const toggleTeamActive = (team: LeagueTeam) =>
    updateTeam.mutate(
      { json: { active: !team.active }, teamId: team.id },
      {
        onError: fail,
        onSuccess: () => ok(team.active ? "Team set inactive." : "Team reactivated."),
      }
    );

  if (league.isLoading || roster.isLoading) {
    return (
      <SafeAreaView edges={["bottom"]} className="flex-1 items-center justify-center bg-background">
        <ActivityIndicator color="#005c23" />
      </SafeAreaView>
    );
  }

  if (roster.error) {
    return (
      <SafeAreaView edges={["bottom"]} className="flex-1 items-center justify-center bg-background px-6">
        <Text className="text-center text-sm text-foreground">
          {leagueOpsErrorMessage(roster.error, "Could not load the roster.")}
        </Text>
      </SafeAreaView>
    );
  }

  const activeCount = roster.data?.counts.activeMembers ?? 0;
  const subCount = roster.data?.counts.subs ?? 0;
  const teamCount = roster.data?.counts.activeTeams ?? 0;

  return (
    <SafeAreaView edges={["bottom"]} className="flex-1 bg-background">
      <Stack.Screen options={{ title: "Roster" }} />
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }} showsVerticalScrollIndicator={false}>
        <View className="mb-4 flex-row gap-2">
          <Stat label="Active players" value={activeCount} />
          <Stat label="Subs" value={subCount} />
          {isSingles ? null : <Stat label="Active teams" value={teamCount} />}
        </View>

        <StatusLine message={status?.message ?? null} tone={status?.tone} />
        <View className="mb-4">
          <GhostButton
            label="Export roster (CSV)"
            onPress={() =>
              fetchRosterCsv(leagueId)
                .then((csv) =>
                  Share.share({
                    message: csv,
                    title: `${leagueData?.name ?? "League"} roster`,
                  })
                )
                .catch((err: unknown) =>
                  Alert.alert(
                    "Could not export",
                    err instanceof Error ? err.message : "Please try again."
                  )
                )
            }
          />
        </View>

        <SectionCard title="Add to roster" subtitle={isSingles ? "Add one player by username." : "Add a single player or a pair."}>
          {isSingles ? null : (
            <View className="mb-3 flex-row gap-2">
              <Pill active={addMode === "single"} label="Single" onPress={() => setAddMode("single")} />
              <Pill active={addMode === "pair"} label="Pair" onPress={() => setAddMode("pair")} />
            </View>
          )}
          <Field autoCapitalize="none" label="Username" onChangeText={(username) => setAddForm((f) => ({ ...f, username }))} placeholder="@username" value={addForm.username} />
          {addMode === "pair" && !isSingles ? (
            <Field autoCapitalize="none" label="Partner username" onChangeText={(partner) => setAddForm((f) => ({ ...f, partner }))} placeholder="@partner" value={addForm.partner} />
          ) : null}
          <Field keyboardType="decimal-pad" label="Rating (0 to 8, optional)" onChangeText={(rating) => setAddForm((f) => ({ ...f, rating }))} placeholder="e.g. 3.5" value={addForm.rating} />
          {divisionList.length > 0 ? (
            <View className="mb-3 flex-row flex-wrap gap-2">
              <Pill active={addForm.divisionId === ""} label="No division" onPress={() => setAddForm((f) => ({ ...f, divisionId: "" }))} />
              {divisionList.map((division) => (
                <Pill key={division.id} active={addForm.divisionId === division.id} label={division.name} onPress={() => setAddForm((f) => ({ ...f, divisionId: division.id }))} />
              ))}
            </View>
          ) : null}
          <PrimaryButton label={addMode === "pair" && !isSingles ? "Add pair" : "Add player"} loading={addMember.isPending} onPress={submitAdd} />
        </SectionCard>

        <SectionCard title="Players" subtitle="Filter the list, then deactivate, reactivate or remove a player.">
          <View className="mb-3 flex-row flex-wrap gap-2">
            <Pill active={filter === "all"} label="All" onPress={() => setFilter("all")} />
            <Pill active={filter === "free_agents"} label="Free agents" onPress={() => setFilter("free_agents")} />
            <Pill active={filter === "subs"} label="Subs" onPress={() => setFilter("subs")} />
          </View>
          <View className="mb-3 flex-row items-center justify-between">
            <Text className="text-xs text-muted">Show inactive</Text>
            <Switch onValueChange={setIncludeInactive} trackColor={{ false: "#3a3f47", true: "#005c23" }} value={includeInactive} />
          </View>
          {visibleMembers.length === 0 ? (
            <EmptyNote>No players match this filter yet.</EmptyNote>
          ) : (
            visibleMembers.map((member) => (
              <View key={member.id} className="mb-2 rounded-xl border border-border bg-background p-3">
                <View className="flex-row items-center justify-between">
                  <View className="flex-1 pr-2">
                    <Text className="text-sm font-semibold text-foreground">{member.displayName}</Text>
                    <Text className="text-xs text-muted">
                      @{member.username}
                      {member.rating !== null ? ` · ${member.rating}` : ""}
                      {member.isSub ? " · Sub" : ""}
                      {member.active ? "" : " · Inactive"}
                    </Text>
                    {member.teamName ? <Text className="text-xs text-muted">{member.teamName}</Text> : null}
                  </View>
                  <Text className="text-xs text-muted">{member.paymentStatus}</Text>
                </View>
                <View className="mt-2 flex-row gap-2">
                  <View className="flex-1">
                    <GhostButton
                      disabled={updateMember.isPending}
                      label={member.active ? "Deactivate" : "Reactivate"}
                      onPress={() =>
                        updateMember.mutate(
                          { json: { active: !member.active }, memberId: member.id },
                          { onError: fail, onSuccess: () => ok(member.active ? "Player deactivated." : "Player reactivated.") }
                        )
                      }
                    />
                  </View>
                  <View className="flex-1">
                    <GhostButton destructive disabled={removeMember.isPending} label="Remove" onPress={() => confirmRemoveMember(member)} />
                  </View>
                </View>
              </View>
            ))
          )}
        </SectionCard>

        <SectionCard title="Divisions" subtitle="Group players by skill. Optional.">
          {divisionList.length === 0 ? <EmptyNote>No divisions yet.</EmptyNote> : null}
          {divisionList.map((division) => (
            <View key={division.id} className="mb-2 flex-row items-center justify-between rounded-xl border border-border bg-background p-3">
              <Text className="flex-1 text-sm font-semibold text-foreground">{division.name}</Text>
              <GhostButton destructive label="Delete" onPress={() => confirmDeleteDivision(division)} />
            </View>
          ))}
          <Field label="Division name" onChangeText={(name) => setDivisionForm((f) => ({ ...f, name }))} placeholder="e.g. Advanced" value={divisionForm.name} />
          <View className="flex-row gap-2">
            <View className="flex-1">
              <Field keyboardType="decimal-pad" label="Lowest skill" onChangeText={(skillMin) => setDivisionForm((f) => ({ ...f, skillMin }))} placeholder="0" value={divisionForm.skillMin} />
            </View>
            <View className="flex-1">
              <Field keyboardType="decimal-pad" label="Highest skill" onChangeText={(skillMax) => setDivisionForm((f) => ({ ...f, skillMax }))} placeholder="8" value={divisionForm.skillMax} />
            </View>
          </View>
          <PrimaryButton label="Add division" loading={createDivision.isPending} onPress={submitDivision} />
        </SectionCard>

        {isSingles ? null : (
          <SectionCard title="Teams" subtitle="Each team has up to two starters and any number of subs.">
            {teams.length === 0 ? <EmptyNote>No teams yet.</EmptyNote> : null}
            {teams.map((team) => {
              const full = team.starters.length >= STARTER_LIMIT;
              return (
                <View key={team.id} className="mb-3 rounded-xl border border-border bg-background p-3">
                  <View className="flex-row items-center justify-between">
                    <Text className="flex-1 text-sm font-bold text-foreground">{team.name}</Text>
                    <View className={`rounded-full px-2.5 py-1 ${full ? "bg-[#005c23]" : "border border-border"}`}>
                      <Text className={`text-[11px] font-semibold ${full ? "text-white" : "text-foreground"}`}>
                        {full ? "Full" : `${team.starters.length} of ${STARTER_LIMIT}`}
                      </Text>
                    </View>
                  </View>
                  <Text className="mt-2 text-xs font-semibold text-muted">Starters</Text>
                  {team.starters.length === 0 ? <Text className="text-xs text-muted">None yet.</Text> : null}
                  {team.starters.map((starter) => (
                    <View key={starter.userId} className="mt-1 flex-row items-center justify-between">
                      <Text className="text-xs text-foreground">{starter.displayName}</Text>
                      <GhostButton destructive disabled={removeStarter.isPending} label="Remove" onPress={() => removeStarter.mutate({ teamId: team.id, userId: starter.userId }, { onError: fail, onSuccess: () => ok("Starter removed.") })} />
                    </View>
                  ))}
                  {full ? null : (
                    <View className="mt-2 flex-row gap-2">
                      <View className="flex-1">
                        <Field autoCapitalize="none" label="Add starter" onChangeText={(v) => setStarterName((p) => ({ ...p, [team.id]: v }))} placeholder="@username" value={starterName[team.id] ?? ""} />
                      </View>
                      <View className="justify-end pb-3">
                        <GhostButton label="Add" disabled={addStarter.isPending} onPress={() => addStarterNow(team)} />
                      </View>
                    </View>
                  )}
                  <Text className="mt-2 text-xs font-semibold text-muted">Subs</Text>
                  {team.subs.length === 0 ? <Text className="text-xs text-muted">No subs.</Text> : null}
                  {team.subs.map((sub) => (
                    <View key={sub.userId} className="mt-1 flex-row items-center justify-between">
                      <Text className="text-xs text-foreground">{sub.displayName}</Text>
                      <GhostButton destructive disabled={removeSub.isPending} label="Remove" onPress={() => removeSub.mutate({ teamId: team.id, userId: sub.userId }, { onError: fail, onSuccess: () => ok("Sub removed.") })} />
                    </View>
                  ))}
                  <View className="mt-2 flex-row gap-2">
                    <View className="flex-1">
                      <Field autoCapitalize="none" label="Add sub" onChangeText={(v) => setSubName((p) => ({ ...p, [team.id]: v }))} placeholder="@username" value={subName[team.id] ?? ""} />
                    </View>
                    <View className="justify-end pb-3">
                      <GhostButton label="Add" disabled={addSub.isPending} onPress={() => addSubNow(team)} />
                    </View>
                  </View>
                  <View className="mt-1">
                    <GhostButton label={team.active ? "Set inactive" : "Reactivate team"} disabled={updateTeam.isPending} onPress={() => toggleTeamActive(team)} />
                  </View>
                </View>
              );
            })}

            <Text className="mb-2 mt-2 text-xs font-semibold text-muted">New team</Text>
            <Field label="Team name" onChangeText={setTeamName} placeholder="e.g. Net Ninjas" value={teamName} />
            <Text className="mb-1 text-xs font-semibold text-muted">Captain</Text>
            <View className="mb-3 flex-row flex-wrap gap-2">
              {members.filter((m) => m.active && !m.isSub).map((m) => (
                <Pill key={m.id} active={captainId === m.userId} label={m.displayName} onPress={() => setCaptainId(m.userId)} />
              ))}
            </View>
            <PrimaryButton label="Create team" loading={createTeam.isPending} onPress={createTeamNow} />
          </SectionCard>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const Stat = ({ label, value }: { label: string; value: number }) => (
  <View className="flex-1 rounded-xl border border-border bg-surface p-3">
    <Text className="text-lg font-bold text-foreground">{value}</Text>
    <Text className="text-[11px] text-muted">{label}</Text>
  </View>
);
