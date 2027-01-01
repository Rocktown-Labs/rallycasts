import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { castingOrdersApi } from "@/lib/casting-orders";
import type {
  CastingOrderStatus,
  CreateCastingOrderInput,
} from "@/lib/casting-orders";

export const castingKeys = {
  all: ["casting-jobs"] as const,
  detail: (id: string) => ["casting-jobs", "detail", id] as const,
  hub: ["casting-jobs", "caster-hub"] as const,
  list: ["casting-jobs", "list"] as const,
};

/** Tickets for the signed-in player and caster. */
export const useCastingJobs = () =>
  useQuery({
    queryFn: async () => {
      const result = await castingOrdersApi.list();
      return result.jobs ?? [];
    },
    queryKey: castingKeys.list,
    refetchInterval: 20_000,
  });

export const useCastingOrder = (id: string) =>
  useQuery({
    enabled: id.length > 0,
    queryFn: async () => {
      const result = await castingOrdersApi.get(id);
      return result.job;
    },
    queryKey: castingKeys.detail(id),
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      if (
        status === "completed" ||
        status === "cancelled" ||
        status === "declined" ||
        status === "failed"
      ) {
        return false;
      }
      return 10_000;
    },
  });

export const useCasterHub = (enabled = true) =>
  useQuery({
    enabled,
    queryFn: () => castingOrdersApi.hub(),
    queryKey: castingKeys.hub,
    refetchInterval: enabled ? 10_000 : false,
  });

const useInvalidateCasting = () => {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: castingKeys.all });
};

export const useCreateCastingJob = () => {
  const invalidate = useInvalidateCasting();

  return useMutation({
    mutationFn: (json: {
      challengeId?: string;
      courtLabel?: string;
      currency?: string;
      endsAt?: Date | string;
      mode?: "live" | "record";
      notes?: string;
      package?: "hourly" | "tournament";
      priceCents?: number;
      requestedHours: number;
      startsAt: Date | string;
      venueId?: string;
    }) => {
      const input: CreateCastingOrderInput = {
        challengeId: json.challengeId,
        courtLabel: json.courtLabel,
        currency: json.currency,
        endsAt:
          json.endsAt === undefined
            ? undefined
            : new Date(json.endsAt).toISOString(),
        mode: json.mode,
        notes: json.notes,
        package: json.package ?? "hourly",
        priceCents: json.priceCents ?? 0,
        requestedHours: json.requestedHours,
        startsAt: new Date(json.startsAt).toISOString(),
        venueId: json.venueId,
      };
      return castingOrdersApi.create(input);
    },
    onSuccess: invalidate,
  });
};

export const usePayCastingJob = () => {
  const invalidate = useInvalidateCasting();
  return useMutation({
    mutationFn: (id: string) => castingOrdersApi.pay(id),
    onSettled: invalidate,
  });
};

export const useCastingOrderActions = () => {
  const invalidate = useInvalidateCasting();

  const status = useMutation({
    mutationFn: (input: { id: string; status: CastingOrderStatus }) =>
      castingOrdersApi.setStatus(input.id, input.status),
    onSettled: invalidate,
  });

  const presence = useMutation({
    mutationFn: (input: { id: string; inside: boolean }) =>
      castingOrdersApi.presence(input.id, input.inside),
    onSettled: invalidate,
  });

  const arrive = useMutation({
    mutationFn: (input: { id: string; lat: number; lng: number }) =>
      castingOrdersApi.arrive(input.id, input.lat, input.lng),
    onSettled: invalidate,
  });

  const meetup = useMutation({
    mutationFn: (input: { code: string; id: string }) =>
      castingOrdersApi.meetup(input.id, input.code),
    onSettled: invalidate,
  });

  const deliver = useMutation({
    mutationFn: (input: { id: string; videoId: string }) =>
      castingOrdersApi.deliver(input.id, input.videoId),
    onSettled: invalidate,
  });

  const respondOffer = useMutation({
    mutationFn: (input: {
      id: string;
      offerId: string;
      status: "accepted" | "declined";
    }) => castingOrdersApi.respondOffer(input.id, input.offerId, input.status),
    onSettled: invalidate,
  });

  const redispatch = useMutation({
    mutationFn: (id: string) => castingOrdersApi.redispatch(id),
    onSettled: invalidate,
  });

  const raiseTip = useMutation({
    mutationFn: (input: { id: string; tipCents: number }) =>
      castingOrdersApi.raiseTip(input.id, input.tipCents),
    onSettled: invalidate,
  });

  const requestExtension = useMutation({
    mutationFn: (input: { hours?: number; id: string }) =>
      castingOrdersApi.requestExtension(input.id, input.hours ?? 1),
    onSettled: invalidate,
  });

  const respondExtension = useMutation({
    mutationFn: (input: { approve: boolean; id: string }) =>
      castingOrdersApi.respondExtension(input.id, input.approve),
    onSettled: invalidate,
  });

  const rate = useMutation({
    mutationFn: (input: { id: string; rating: number }) =>
      castingOrdersApi.rate(input.id, input.rating),
    onSettled: invalidate,
  });

  return {
    arrive,
    deliver,
    meetup,
    presence,
    raiseTip,
    rate,
    redispatch,
    requestExtension,
    respondExtension,
    respondOffer,
    status,
  };
};

export type { CastingOrder } from "@/lib/casting-orders";
