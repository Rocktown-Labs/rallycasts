import { Button } from "@rallycaststv/ui/components/button";
import { Card, CardContent } from "@rallycaststv/ui/components/card";
import { Input } from "@rallycaststv/ui/components/input";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";

import { useCreateLeague, useMyOrganizations } from "@/lib/hooks";
import type { LeagueContainer, LeagueSessionFormat } from "@/lib/hooks";
import {
  LEAGUE_CAPACITY_MAX,
  LEAGUE_CAPACITY_MIN,
  leagueCapacityCopy,
} from "@/lib/league-labels";

export const Route = createFileRoute("/_auth/u/organizer/leagues/new")({
  component: NewLeaguePage,
});

interface PresetOption {
  containerType: LeagueContainer;
  defaultMaxUnits: number;
  defaultSeasonWeeks: number;
  description: string;
  label: string;
  sessionFormat: LeagueSessionFormat;
}

// Mirrors the server create defaults (presets.ts + spec 8.1 ladder season).
const presets: PresetOption[] = [
  {
    containerType: "league",
    defaultMaxUnits: 24,
    defaultSeasonWeeks: 8,
    description: "Show up solo and get mixed into new teams every round.",
    label: "Social rotate",
    sessionFormat: "social_rotate",
  },
  {
    containerType: "league",
    defaultMaxUnits: 16,
    defaultSeasonWeeks: 8,
    description: "Bring a partner and play a different team each round.",
    label: "Fixed teams shuffle",
    sessionFormat: "fixed_shuffle",
  },
  {
    containerType: "league",
    defaultMaxUnits: 32,
    defaultSeasonWeeks: 8,
    description: "Balanced small pools with round robin play inside each pool.",
    label: "Pool play",
    sessionFormat: "pool_play",
  },
  {
    containerType: "ladder",
    defaultMaxUnits: 32,
    defaultSeasonWeeks: 52,
    description: "Play people at your level and move up or down each night.",
    label: "Up & down ladder",
    sessionFormat: "up_down_ladder",
  },
];

function NewLeaguePage() {
  const navigate = useNavigate();
  const createLeague = useCreateLeague();
  const organizationsQuery = useMyOrganizations();
  const [organizationId, setOrganizationId] = useState("");
  const [name, setName] = useState("");
  const [locationLabel, setLocationLabel] = useState("");
  const [sessionFormat, setSessionFormat] =
    useState<LeagueSessionFormat>("social_rotate");
  const [maxUnits, setMaxUnits] = useState("24");
  const [seasonWeeks, setSeasonWeeks] = useState("8");
  const [maxUnitsTouched, setMaxUnitsTouched] = useState(false);
  const [seasonWeeksTouched, setSeasonWeeksTouched] = useState(false);

  const eligibleOrgs = (organizationsQuery.data?.organizations ?? []).filter(
    (membership) => membership.role === "owner" || membership.role === "admin"
  );
  const effectiveOrganizationId =
    organizationId ||
    (eligibleOrgs.length === 1 ? eligibleOrgs[0].organization.id : "");
  const selectedPreset =
    presets.find((preset) => preset.sessionFormat === sessionFormat) ??
    presets[0];
  const capacityCopy = leagueCapacityCopy({
    sessionFormat: selectedPreset.sessionFormat,
  });

  const selectFormat = (nextFormat: LeagueSessionFormat) => {
    const preset =
      presets.find((option) => option.sessionFormat === nextFormat) ??
      presets[0];
    setSessionFormat(nextFormat);
    if (!maxUnitsTouched) {
      setMaxUnits(String(preset.defaultMaxUnits));
    }
    if (!seasonWeeksTouched) {
      setSeasonWeeks(String(preset.defaultSeasonWeeks));
    }
  };

  const submit = () => {
    if (!effectiveOrganizationId) {
      toast.error("Choose the club that hosts this league.");
      return;
    }
    if (!name.trim() || !locationLabel.trim()) {
      toast.error("Add a league name and location.");
      return;
    }
    createLeague.mutate(
      {
        containerType: selectedPreset.containerType,
        locationLabel,
        maxUnits: maxUnitsTouched ? Number(maxUnits) : undefined,
        name,
        organizationId: effectiveOrganizationId,
        seasonWeeks: seasonWeeksTouched ? Number(seasonWeeks) : undefined,
        sessionFormat: selectedPreset.sessionFormat,
      },
      {
        onError: (error) => {
          toast.error(
            error instanceof Error ? error.message : "Could not create league."
          );
        },
        onSuccess: async (result) => {
          toast.success("League created");
          await navigate({
            params: { id: result.league.id },
            to: "/u/organizer/leagues/$id",
          });
        },
      }
    );
  };

  const organizationsError = organizationsQuery.isError;
  const noEligibleOrgs =
    !organizationsQuery.isLoading &&
    !organizationsError &&
    eligibleOrgs.length === 0;

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <header>
        <p className="text-primary text-xs font-semibold tracking-[0.22em] uppercase">
          Organizer Tools
        </p>
        <h1 className="mt-1 text-3xl font-bold">Create a league</h1>
        <p className="text-muted-foreground mt-2 text-sm">
          Leagues and ladders belong to a club. Pick the club that hosts this
          one and the format for the season.
        </p>
      </header>

      {organizationsQuery.isLoading ? (
        <div className="bg-muted h-32 animate-pulse rounded-xl" />
      ) : null}

      {organizationsError ? (
        <Card className="rounded-xl">
          <CardContent className="space-y-3 p-6 text-center">
            <p className="font-bold">Could not load your clubs</p>
            <p className="text-muted-foreground text-sm">
              Something went wrong while loading your organizations. Check your
              connection and try again.
            </p>
            <Button
              onClick={() => {
                void organizationsQuery.refetch();
              }}
              type="button"
              variant="outline"
            >
              Try again
            </Button>
          </CardContent>
        </Card>
      ) : null}

      {noEligibleOrgs ? (
        <Card className="rounded-xl">
          <CardContent className="space-y-2 p-6 text-center">
            <p className="font-bold">No club available to host a league</p>
            <p className="text-muted-foreground text-sm">
              Create a club, or ask a club owner to make you an admin, before
              starting a league or ladder.
            </p>
          </CardContent>
        </Card>
      ) : null}

      {!organizationsQuery.isLoading &&
      !organizationsError &&
      eligibleOrgs.length > 0 ? (
        <Card className="rounded-xl">
          <CardContent className="grid gap-5 p-6">
            <div className="grid gap-2">
              <span className="text-sm font-semibold">Hosted by</span>
              <div className="grid gap-2 sm:grid-cols-2">
                {eligibleOrgs.map((membership) => {
                  const selected =
                    membership.organization.id === effectiveOrganizationId;
                  return (
                    <button
                      className={`rounded-lg border p-3 text-left transition-colors ${
                        selected
                          ? "border-primary bg-primary/10"
                          : "border-border hover:border-primary/50"
                      }`}
                      key={membership.organization.id}
                      onClick={() =>
                        setOrganizationId(membership.organization.id)
                      }
                      type="button"
                    >
                      <span className="text-sm font-bold">
                        {membership.organization.name}
                      </span>
                      <span className="text-muted-foreground mt-1 block text-xs capitalize">
                        {membership.role}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
            <Field label="League name">
              <Input
                onChange={(event) => setName(event.target.value)}
                placeholder="Kanis Park Spring League"
                value={name}
              />
            </Field>
            <Field label="Location">
              <Input
                onChange={(event) => setLocationLabel(event.target.value)}
                placeholder="Kanis Park, Little Rock"
                value={locationLabel}
              />
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={capacityCopy.label}>
                <Input
                  max={LEAGUE_CAPACITY_MAX}
                  min={LEAGUE_CAPACITY_MIN}
                  onChange={(event) => {
                    setMaxUnitsTouched(true);
                    setMaxUnits(event.target.value);
                  }}
                  type="number"
                  value={maxUnits}
                />
              </Field>
              <Field label="Season weeks">
                <Input
                  max={52}
                  min={1}
                  onChange={(event) => {
                    setSeasonWeeksTouched(true);
                    setSeasonWeeks(event.target.value);
                  }}
                  type="number"
                  value={seasonWeeks}
                />
              </Field>
            </div>
            <div className="grid gap-2">
              <span className="text-sm font-semibold">Format</span>
              <div className="grid gap-2 sm:grid-cols-2">
                {presets.map((preset) => (
                  <button
                    className={`rounded-lg border p-3 text-left transition-colors ${
                      sessionFormat === preset.sessionFormat
                        ? "border-primary bg-primary/10"
                        : "border-border hover:border-primary/50"
                    }`}
                    key={preset.sessionFormat}
                    onClick={() => selectFormat(preset.sessionFormat)}
                    type="button"
                  >
                    <span className="text-sm font-bold">{preset.label}</span>
                    <span className="text-muted-foreground mt-1 block text-xs">
                      {preset.description}
                    </span>
                  </button>
                ))}
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t pt-4">
              <Button
                onClick={() => navigate({ to: "/u/organizer/leagues" })}
                type="button"
                variant="outline"
              >
                Cancel
              </Button>
              <Button disabled={createLeague.isPending} onClick={submit}>
                {createLeague.isPending ? "Creating…" : "Create league"}
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}

function Field({
  children,
  label,
}: {
  children: React.ReactNode;
  label: string;
}) {
  return (
    <label className="grid gap-1.5 text-sm font-semibold">
      {label}
      {children}
    </label>
  );
}
