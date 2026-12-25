import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { readApiJson } from "@/lib/api";
import { apiClient, fetchWithSessionCookies } from "@/lib/api-client";
import { demoEvents, type EventData } from "@/lib/demo-data";
import { demoDataEnabled, withDemoItems } from "@/lib/demo-mode";

export interface EventsResponse {
  events: EventData[];
}

export interface EventDetailData {
  bracketType?: "round_robin" | "single_elimination" | string | null;
  capacity?: number | null;
  checkInMinutes?: number | null;
  courtLabelsJson?: string | null;
  currency?: string | null;
  description?: string | null;
  endsAt?: string | null;
  entryFeeCents?: number | null;
  eventType?: "clinic" | "league" | "open_play" | "tournament" | string | null;
  hostLabel?: string | null;
  hostType?: string | null;
  id: string;
  imageUrl?: string | null;
  location?: string | null;
  name: string;
  organizationId?: string | null;
  organizerUserId?: string | null;
  priceCents?: number | null;
  registeredCount?: number | null;
  registrationDeadline?: string | null;
  startsAt: string;
  status: string;
  venueId?: string | null;
  venueName?: string | null;
}

export interface EventPlayerSummary {
  displayUsername?: string | null;
  id: string;
  image?: string | null;
  name: string;
  username?: string | null;
}

export interface EventPlayerRegistration {
  player: EventPlayerSummary;
  registration: {
    createdAt: string;
    id: string;
    paymentStatus?: string;
    seed: number | null;
    status: "cancelled" | "checked_in" | "pending_payment" | "registered" | "waitlisted" | string;
  };
}

export interface EventBracketMatchRecord {
  bracketPosition?: number | null;
  courtLabel?: string | null;
  eventId: string;
  id: string;
  nextMatchId?: string | null;
  playerOneScore?: number | null;
  playerOneUserId?: string | null;
  playerTwoScore?: number | null;
  playerTwoUserId?: string | null;
  round: number;
  scheduledAt?: string | null;
  status: "cancelled" | "completed" | "in_progress" | "scheduled" | string;
  winnerUserId?: string | null;
}

export interface EventBracketMatchItem {
  match: EventBracketMatchRecord;
  playerOne: EventPlayerSummary | null;
  playerTwo: EventPlayerSummary | null;
  winner: EventPlayerSummary | null;
}

export function useEvents(query = "") {
  return useQuery({
    queryKey: ["events", query],
    queryFn: async (): Promise<EventsResponse> => {
      try {
        const data = await readApiJson<EventsResponse>(
          apiClient.api.v1.events.$get()
        );
        if (data?.events?.length) {
          return { events: withDemoItems(data.events, demoEvents) };
        }
        if (demoDataEnabled) {
          return { events: demoEvents };
        }
        return { events: [] };
      } catch (error) {
        if (!demoDataEnabled) {
          throw error;
        }
      }

      let filtered = [...demoEvents];
      if (query.trim()) {
        const q = query.toLowerCase();
        filtered = filtered.filter(
          (e) =>
            e.name.toLowerCase().includes(q) ||
            e.location?.toLowerCase().includes(q) ||
            e.category?.toLowerCase().includes(q)
        );
      }
      return { events: filtered };
    },
  });
}

export function useMyEvents() {
  return useQuery({
    queryKey: ["events", "mine"],
    queryFn: () =>
      readApiJson<{ events: EventDetailData[] }>(
        apiClient.api.v1.events.mine.$get()
      ),
  });
}

export function useEvent(id: string) {
  return useQuery({
    enabled: id.length > 0,
    queryKey: ["event", id],
    queryFn: async (): Promise<EventDetailData> => {
      try {
        const data = await readApiJson<{ event: EventDetailData }>(
          apiClient.api.v1.events[":id"].$get({ param: { id } })
        );
        if (data?.event) {
          return data.event;
        }
      } catch (error) {
        if (!demoDataEnabled) {
          throw error;
        }
      }

      const match = demoEvents.find((e) => e.id === id);
      if (match) {
        return {
          ...match,
          entryFeeCents: match.priceCents ?? 0,
          status: match.status ?? "published",
        };
      }
      throw new Error("Event not found");
    },
  });
}

export function useEventPlayers(id: string) {
  return useQuery({
    enabled: id.length > 0,
    queryKey: ["event", id, "players"],
    queryFn: () =>
      readApiJson<{ players: EventPlayerRegistration[] }>(
        apiClient.api.v1.events[":id"].players.$get({ param: { id } })
      ),
  });
}

export function useEventBracket(id: string) {
  return useQuery({
    enabled: id.length > 0,
    queryKey: ["event", id, "bracket"],
    queryFn: () =>
      readApiJson<{ matches: EventBracketMatchItem[] }>(
        apiClient.api.v1.events[":id"].bracket.$get({ param: { id } })
      ),
  });
}

export function useJoinEvent(id: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async () =>
      readApiJson<{ registration?: { id: string; status: string } }>(
        apiClient.api.v1.events[":id"].join.$post({
          param: { id },
        })
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["event", id] });
      await queryClient.invalidateQueries({ queryKey: ["events"] });
    },
  });
}

export function useLeaveEvent(id: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async () =>
      readApiJson<{ joined: boolean }>(
        apiClient.api.v1.events[":id"].join.$delete({
          param: { id },
        })
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["event", id] });
      await queryClient.invalidateQueries({ queryKey: ["events"] });
    },
  });
}

export function useEventCheckout(id: string) {
  return useMutation({
    mutationFn: async () => {
      const url = apiClient.api.v1.stripe.events[":eventId"].checkout.$url({
        param: { eventId: id },
      });
      return readApiJson<{ checkoutUrl: string }>(
        fetchWithSessionCookies(url.toString(), {
          headers: { "Content-Type": "application/json" },
          method: "POST",
        })
      );
    },
  });
}

export function useCreateEvent() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (input: {
      bracketType: "round_robin" | "single_elimination";
      capacity?: number;
      checkInMinutes?: number;
      courtLabels: string[];
      description?: string;
      endsAt?: string;
      entryFeeCents: number;
      eventType: "clinic" | "league" | "open_play" | "tournament";
      googlePlaceId?: string;
      name: string;
      organizationId: string;
      startsAt: string;
      status: "draft" | "published";
      venueId?: string;
    }) =>
      readApiJson<{ event: EventDetailData }>(
        apiClient.api.v1.events.$post({ json: input })
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["events"] });
      await queryClient.invalidateQueries({ queryKey: ["organizer"] });
    },
  });
}

export function useUpdateEventStatus(id: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (status: "cancelled" | "completed" | "draft" | "published") =>
      readApiJson<{ event: EventDetailData }>(
        apiClient.api.v1.events[":id"].$patch({
          json: { status },
          param: { id },
        })
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["event", id] });
      await queryClient.invalidateQueries({ queryKey: ["events"] });
      await queryClient.invalidateQueries({ queryKey: ["organizer"] });
    },
  });
}

export function useGenerateEventBracket(id: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (force: boolean) =>
      readApiJson<{ matches: EventBracketMatchRecord[] }>(
        apiClient.api.v1.events[":id"].bracket.generate.$post({
          json: { force },
          param: { id },
        })
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["event", id] });
    },
  });
}

export function useCallEventCourt(id: string) {
  return useMutation({
    mutationFn: (matchId?: string) =>
      readApiJson<{ court: string; message: string; round: string; success: boolean }>(
        apiClient.api.v1.events[":id"]["test-notification"].$post({
          json: matchId ? { matchId } : {},
          param: { id },
        })
      ),
  });
}

export function useSubmitEventMatchScore(id: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: {
      matchId: string;
      note?: string;
      playerOneScore: number;
      playerTwoScore: number;
      winnerUserId: string;
    }) => {
      const { matchId, ...json } = input;
      return readApiJson<{ status: string }>(
        apiClient.api.v1.events[":id"].matches[":matchId"].scores.$post({
          json,
          param: { id, matchId },
        })
      );
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["event", id, "bracket"] });
    },
  });
}

export function useUpdateEventMatch(id: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: {
      courtLabel?: string;
      matchId: string;
      playerOneScore?: number;
      playerTwoScore?: number;
      status?: "cancelled" | "completed" | "in_progress" | "scheduled";
      winnerUserId?: string;
    }) => {
      const { matchId, ...json } = input;
      return readApiJson<{ id: string }>(
        apiClient.api.v1.events[":id"].matches[":matchId"].$patch({
          json,
          param: { id, matchId },
        })
      );
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["event", id, "bracket"] });
    },
  });
}

export function useAddWalkInPlayer(id: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: { name?: string; username?: string }) =>
      readApiJson<{ player: { id: string; name: string } }>(
        apiClient.api.v1.events[":id"].registrations.$post({
          json: input,
          param: { id },
        })
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["event", id, "players"] });
    },
  });
}

export function useUpdateEventRegistration(id: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: {
      registrationId: string;
      status: "cancelled" | "checked_in" | "registered" | "waitlisted";
    }) =>
      readApiJson(
        apiClient.api.v1.events[":id"].registrations[":registrationId"].$patch({
          json: { status: input.status },
          param: { id, registrationId: input.registrationId },
        })
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["event", id, "players"] });
    },
  });
}
