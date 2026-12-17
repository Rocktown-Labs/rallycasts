import { Button } from "@rallycaststv/ui/components/button";
import { Card, CardContent } from "@rallycaststv/ui/components/card";
import { Input } from "@rallycaststv/ui/components/input";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { FileText, Plus, Sparkles } from "lucide-react";
import type { FormEvent } from "react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { PlaceSearchPicker } from "@/components/places/place-search-picker";
import type { SelectedPlace } from "@/components/places/place-search-picker";
import { apiClient } from "@/lib/api-client";
import { toLocalInputValue } from "@/lib/datetime";
import { useMyOrganizations, useProfile } from "@/lib/hooks";
import { readApiJson } from "@/lib/hooks/api";

export const Route = createFileRoute("/_auth/u/organizer/tournaments/new")({
  component: () => <NewTournamentPage />,
});

const eventTypeChoices = [
  {
    description: "Bracketed play with seeds, courts, and placements.",
    label: "Tournament",
    value: "tournament" as const,
  },
  {
    description: "Coached sessions and skills training.",
    label: "Clinic",
    value: "clinic" as const,
  },
  {
    description: "Recurring play with standings over time.",
    label: "League",
    value: "league" as const,
  },
  {
    description: "Casual drop-in games, no bracket.",
    label: "Open play",
    value: "open_play" as const,
  },
];

const bracketChoices = [
  {
    description:
      "Seeded knockout. Top seeds get byes; lose once and you're out.",
    label: "Single elimination",
    value: "single_elimination" as const,
  },
  {
    description: "Everyone plays everyone once; standings decide the winner.",
    label: "Round robin",
    value: "round_robin" as const,
  },
];

/** Next Saturday at 9:00 local time, always at least a day out. */
const defaultStartDate = (now: Date) => {
  const start = new Date(now);
  start.setHours(9, 0, 0, 0);
  const daysUntilSaturday = (6 - start.getDay() + 7) % 7 || 7;
  start.setDate(start.getDate() + daysUntilSaturday);
  return start;
};

const NewTournamentPage = () => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data: myProfile } = useProfile();
  const isPlatformAdmin = Boolean(myProfile?.isPlatformAdmin);

  const [name, setName] = useState("");
  const [eventType, setEventType] = useState<
    "clinic" | "league" | "open_play" | "tournament"
  >("tournament");
  const [bracketType, setBracketType] = useState<
    "round_robin" | "single_elimination"
  >("single_elimination");
  const [startsAt, setStartsAt] = useState("");
  const [minStartsAt, setMinStartsAt] = useState<string | undefined>();
  const [organizationId, setOrganizationId] = useState("");
  const [saveMode, setSaveMode] = useState<"draft" | "published">("published");
  // Clock reads stay out of render (react purity lint): default the start
  // to an upcoming Saturday morning once mounted, never a past date.
  useEffect(() => {
    const now = new Date();
    setMinStartsAt(toLocalInputValue(now.toISOString()));
    setStartsAt(
      (current) =>
        current || toLocalInputValue(defaultStartDate(now).toISOString())
    );
  }, []);
  const { data: orgsData } = useMyOrganizations();
  // Only owners and admins can host for an organization; editors cannot.
  const hostableOrganizations = useMemo(
    () =>
      (orgsData?.organizations ?? []).filter(
        (membership) => membership.role !== "editor"
      ),
    [orgsData?.organizations]
  );
  const canHostPersonally = Boolean(
    myProfile?.profile?.isOrganizer || isPlatformAdmin
  );
  const [endsAt, setEndsAt] = useState("");
  const [capacity, setCapacity] = useState("16");
  const [entryFee, setEntryFee] = useState("0");
  const [courts, setCourts] = useState("Court 1, Court 2, Center Court");
  const [locationQuery, setLocationQuery] = useState("");
  const [selectedPlace, setSelectedPlace] = useState<SelectedPlace | null>(
    null
  );
  const [seedWithDemo, setSeedWithDemo] = useState(false);
  const [seedPlayerCount, setSeedPlayerCount] = useState("8");

  const createTournament = useMutation({
    mutationFn: (status: "draft" | "published") =>
      readApiJson(
        apiClient.api.v1.events.$post({
          json: {
            bracketType,
            capacity: Number(capacity),
            courtLabels: courts
              .split(",")
              .map((court) => court.trim())
              .filter(Boolean),
            endsAt: endsAt ? new Date(endsAt).toISOString() : undefined,
            entryFeeCents: Math.round(Number(entryFee) * 100),
            eventType,
            googlePlaceId: selectedPlace?.placeId,
            name,
            organizationId: organizationId || undefined,
            startsAt: new Date(startsAt).toISOString(),
            status,
          },
        })
      ),
    onError: (error) => {
      toast.error(
        error instanceof Error ? error.message : "Could not publish the event."
      );
    },
    onSuccess: async (result, status) => {
      setName("");
      setLocationQuery("");
      setSelectedPlace(null);
      await queryClient.invalidateQueries({ queryKey: ["events", "mine"] });
      await queryClient.invalidateQueries({
        queryKey: ["organizer-analytics"],
      });

      if (status === "draft") {
        toast.success("Draft saved. Publish it from the manage console.");
        await navigate({
          params: { id: result.event.id },
          to: "/events/$id/manage",
        });
        return;
      }

      if (seedWithDemo && isPlatformAdmin) {
        try {
          await readApiJson(
            apiClient.api.v1.events[":id"]["seed-demo"].$post({
              json: { playerCount: Number(seedPlayerCount) || 8 },
              param: { id: result.event.id },
            })
          );
          toast.success(
            `Event published and seeded with ${seedPlayerCount} demo competitors!`
          );
          await navigate({
            params: { id: result.event.id },
            to: "/events/$id/bracket",
          });
          return;
        } catch {
          // Fall through to the regular navigate
        }
      }

      toast.success("Event published");
      await navigate({
        params: { id: result.event.id },
        to: "/events/$id",
      });
    },
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) {
      toast.error("Give your event a name.");
      return;
    }
    if (!startsAt) {
      toast.error("Pick when the event starts.");
      return;
    }
    if (minStartsAt && startsAt < minStartsAt) {
      toast.error("Pick a start time in the future.");
      return;
    }
    if (!(organizationId || canHostPersonally)) {
      toast.error("Choose the organization hosting this event.");
      return;
    }
    // Drafts can be saved before the venue is known; publishing needs it.
    if (saveMode === "published" && !selectedPlace) {
      toast.error("Search and select a location.");
      return;
    }
    createTournament.mutate(saveMode);
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <header>
        <p className="text-primary text-xs font-semibold tracking-[0.22em] uppercase">
          Organizer Tools
        </p>
        <h1 className="mt-1 text-3xl font-bold">Host an event</h1>
        <p className="text-muted-foreground mt-2 text-sm">
          Name it, set when it starts, and pick where it happens. Players can
          register the moment it is published, or save a draft and finish later.
        </p>
      </header>

      <Card className="rounded-lg">
        <CardContent>
          <form className="grid gap-4" onSubmit={submit}>
            <div className="grid gap-1.5 text-sm font-semibold">
              <label className="text-foreground" htmlFor="new-event-name">
                Event name
              </label>
              <Input
                className="rounded-lg font-normal"
                id="new-event-name"
                onChange={(changeEvent) => setName(changeEvent.target.value)}
                placeholder="Spring Classic 2026"
                value={name}
              />
            </div>

            {hostableOrganizations.length > 0 ? (
              <div className="grid gap-1.5 text-sm font-semibold">
                <label className="text-foreground" htmlFor="new-event-org">
                  Hosted by
                </label>
                <select
                  className="border-input bg-background h-9 rounded-lg border px-3 text-sm font-normal"
                  id="new-event-org"
                  onChange={(changeEvent) =>
                    setOrganizationId(changeEvent.target.value)
                  }
                  value={organizationId}
                >
                  {canHostPersonally ? (
                    <option value="">Just me (personal event)</option>
                  ) : (
                    <option disabled value="">
                      Choose an organization
                    </option>
                  )}
                  {hostableOrganizations.map(({ organization }) => (
                    <option key={organization.id} value={organization.id}>
                      {organization.name}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            <div className="grid gap-1.5 text-sm font-semibold">
              <span className="text-foreground">Location</span>
              <PlaceSearchPicker
                id="new-event-location"
                label="Event location"
                onPlaceChange={setSelectedPlace}
                onQueryChange={setLocationQuery}
                query={locationQuery}
                selectedPlace={selectedPlace}
              />
            </div>

            <div className="grid gap-1.5 text-sm font-semibold">
              <label className="text-foreground" htmlFor="new-event-starts">
                Starts
              </label>
              <Input
                className="rounded-lg font-normal"
                id="new-event-starts"
                min={minStartsAt}
                onChange={(changeEvent) =>
                  setStartsAt(changeEvent.target.value)
                }
                type="datetime-local"
                value={startsAt}
              />
            </div>

            <div className="grid gap-1.5 text-sm font-semibold">
              <label className="text-foreground" htmlFor="new-event-ends">
                Ends
              </label>
              <Input
                className="rounded-lg font-normal"
                id="new-event-ends"
                min={startsAt || minStartsAt}
                onChange={(changeEvent) => setEndsAt(changeEvent.target.value)}
                type="datetime-local"
                value={endsAt}
              />
              <span className="text-muted-foreground text-[11px] font-normal">
                Leave blank if it ends when play finishes.
              </span>
            </div>

            <div className="grid gap-1.5 text-sm font-semibold">
              <span className="text-foreground" id="new-event-type-label">
                Event type
              </span>
              <div className="grid gap-2 sm:grid-cols-2">
                {eventTypeChoices.map((choice) => (
                  <button
                    aria-pressed={eventType === choice.value}
                    className={(() => {
                      const active = eventType === choice.value;
                      return `cursor-pointer rounded-lg border p-3 text-left transition-colors ${
                        active
                          ? "border-primary bg-primary/10"
                          : "border-border bg-muted/10 hover:border-primary/40"
                      }`;
                    })()}
                    key={choice.value}
                    onClick={() => setEventType(choice.value)}
                    type="button"
                  >
                    <span className="text-foreground block text-sm font-bold">
                      {choice.label}
                    </span>
                    <span className="text-muted-foreground mt-1 block text-xs">
                      {choice.description}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            {eventType === "tournament" ? (
              <div className="grid gap-1.5 text-sm font-semibold">
                <span className="text-foreground">Bracket format</span>
                <div className="grid gap-2 sm:grid-cols-2">
                  {bracketChoices.map((choice) => (
                    <button
                      aria-pressed={bracketType === choice.value}
                      className={`cursor-pointer rounded-lg border p-3 text-left transition-colors ${
                        bracketType === choice.value
                          ? "border-primary bg-primary/10"
                          : "border-border bg-muted/10 hover:border-primary/40"
                      }`}
                      key={choice.value}
                      onClick={() => setBracketType(choice.value)}
                      type="button"
                    >
                      <span className="text-foreground block text-sm font-bold">
                        {choice.label}
                      </span>
                      <span className="text-muted-foreground mt-1 block text-xs">
                        {choice.description}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="grid gap-1.5 text-sm font-semibold">
                <label className="text-foreground" htmlFor="new-event-capacity">
                  Player capacity
                </label>
                <Input
                  className="rounded-lg font-normal"
                  id="new-event-capacity"
                  min="2"
                  onChange={(changeEvent) =>
                    setCapacity(changeEvent.target.value)
                  }
                  type="number"
                  value={capacity}
                />
              </div>
              <div className="grid gap-1.5 text-sm font-semibold">
                <label className="text-foreground" htmlFor="new-event-fee">
                  Entry fee ($)
                </label>
                <Input
                  className="rounded-lg font-normal"
                  id="new-event-fee"
                  min="0"
                  onChange={(changeEvent) =>
                    setEntryFee(changeEvent.target.value)
                  }
                  step="0.01"
                  type="number"
                  value={entryFee}
                />
              </div>
            </div>

            <div className="grid gap-1.5 text-sm font-semibold">
              <label className="text-foreground" htmlFor="new-event-courts">
                Courts (comma separated)
              </label>
              <Input
                className="rounded-lg font-normal"
                id="new-event-courts"
                onChange={(changeEvent) => setCourts(changeEvent.target.value)}
                placeholder="Court 1, Court 2, Center Court"
                value={courts}
              />
            </div>

            {isPlatformAdmin ? (
              <div className="border-primary/30 bg-primary/5 flex flex-wrap items-center gap-3 rounded-lg border p-3">
                <label
                  className="flex cursor-pointer items-center gap-2 text-xs font-semibold"
                  htmlFor="new-event-seed"
                >
                  <input
                    checked={seedWithDemo}
                    className="border-border text-primary focus:ring-primary size-4 cursor-pointer rounded"
                    id="new-event-seed"
                    onChange={(changeEvent) =>
                      setSeedWithDemo(changeEvent.target.checked)
                    }
                    type="checkbox"
                  />
                  <span className="flex items-center gap-1.5">
                    <Sparkles className="text-primary size-4" />
                    Seed a demo bracket
                  </span>
                </label>
                {seedWithDemo ? (
                  <div className="flex items-center gap-2 text-xs font-semibold">
                    <label htmlFor="new-event-seed-count">Players</label>
                    <Input
                      className="w-24 rounded-lg font-normal"
                      id="new-event-seed-count"
                      max="64"
                      min="2"
                      onChange={(changeEvent) =>
                        setSeedPlayerCount(changeEvent.target.value)
                      }
                      type="number"
                      value={seedPlayerCount}
                    />
                  </div>
                ) : null}
              </div>
            ) : null}

            <div className="grid gap-2 sm:grid-cols-[1fr_2fr]">
              <Button
                className="rounded-lg"
                disabled={createTournament.isPending}
                // Drafts may skip the location, so skip native validation.
                formNoValidate
                onClick={() => setSaveMode("draft")}
                type="submit"
                variant="outline"
              >
                <FileText className="size-4" />
                Save as draft
              </Button>
              <Button
                className="rounded-lg"
                disabled={createTournament.isPending}
                onClick={() => setSaveMode("published")}
                type="submit"
              >
                <Plus className="size-4" />
                Publish event
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
};
