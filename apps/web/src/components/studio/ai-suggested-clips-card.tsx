import { Button, buttonVariants } from "@rallycaststv/ui/components/button";
import { cn } from "@rallycaststv/ui/lib/utils";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { LoaderCircle, Scissors, Sparkles, X } from "lucide-react";
import type { ReactNode } from "react";
import { toast } from "sonner";

import {
  SUGGESTED_CLIP_MIN_SECONDS,
  formatRallyRange,
  suggestedClipsApi,
  suggestedClipsQueryKey,
  suggestedClipsRefetchInterval,
} from "@/lib/suggested-clips-api";
import type {
  ClipSuggestionsStatus,
  VideoSuggestedClip,
} from "@/lib/suggested-clips-api";

interface AiSuggestedClipsCardProps {
  durationSeconds: number;
  videoId: string;
  videoStatus: string;
}

const EMPTY_COPY: Record<ClipSuggestionsStatus, string> = {
  failed: "We couldn't find rallies last time. Try again.",
  none: "Let AI find the rallies worth posting.",
  pending: "Let AI find the rallies worth posting.",
  ready: "No rallies found yet. You can still clip it yourself.",
};

const errorMessage = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback;

/**
 * Studio card listing the rallies AI found in a full video, with one-tap
 * "Cut clip", "Edit in Clip it" and "Dismiss". Only for source videos;
 * clips never get suggestions.
 */
export function AiSuggestedClipsCard({
  durationSeconds,
  videoId,
  videoStatus,
}: AiSuggestedClipsCardProps) {
  const queryClient = useQueryClient();
  const queryKey = suggestedClipsQueryKey(videoId);
  const suggestionsQuery = useQuery({
    queryFn: () => suggestedClipsApi.list(videoId),
    queryKey,
    refetchInterval: (query) =>
      suggestedClipsRefetchInterval(query.state.data?.status, videoStatus),
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey });

  const analyze = useMutation({
    mutationFn: () => suggestedClipsApi.analyze(videoId),
    onError: (error) =>
      toast.error(errorMessage(error, "Could not start finding rallies.")),
    onSuccess: (data) => {
      queryClient.setQueryData(queryKey, data);
    },
  });

  const cut = useMutation({
    mutationFn: (clip: VideoSuggestedClip) =>
      suggestedClipsApi.accept(videoId, clip.id, { visibility: "public" }),
    onError: (error) =>
      toast.error(errorMessage(error, "Could not cut that clip.")),
    onSuccess: async () => {
      toast.success("Clip posted. It will be ready in a moment.");
      await Promise.all([
        refresh(),
        queryClient.invalidateQueries({ queryKey: ["videos", "me"] }),
      ]);
    },
  });

  const dismiss = useMutation({
    mutationFn: (clip: VideoSuggestedClip) =>
      suggestedClipsApi.dismiss(videoId, clip.id),
    onError: (error) =>
      toast.error(errorMessage(error, "Could not dismiss that rally.")),
    onSuccess: async () => {
      await refresh();
    },
  });

  const { data } = suggestionsQuery;
  const clips = data?.clips ?? [];
  const status = data?.status ?? "none";
  const isProcessing = videoStatus === "processing" || status === "pending";
  const canAnalyze =
    videoStatus === "ready" && durationSeconds >= SUGGESTED_CLIP_MIN_SECONDS;

  let body: ReactNode = null;
  if (suggestionsQuery.isLoading) {
    body = (
      <p className="text-muted-foreground flex items-center gap-2 text-sm">
        <LoaderCircle className="text-primary size-4 animate-spin" />
        Checking for rallies…
      </p>
    );
  } else if (isProcessing || analyze.isPending) {
    body = (
      <output className="text-muted-foreground flex items-center gap-2 text-sm">
        <LoaderCircle className="text-primary size-4 animate-spin" />
        Finding your best rallies...
      </output>
    );
  } else if (clips.length > 0) {
    body = (
      <ul className="divide-border/60 divide-y" data-testid="ai-rally-list">
        {clips.map((clip) => {
          const { duration, range } = formatRallyRange(clip);
          const accepted = clip.status === "accepted";
          return (
            <li
              className="flex flex-wrap items-center justify-between gap-3 py-3"
              key={clip.id}
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold">{clip.label}</p>
                <p className="text-muted-foreground text-xs tabular-nums">
                  {range} · {duration}
                  {accepted ? " · Clip made" : ""}
                </p>
              </div>
              {accepted ? (
                <AcceptedRallyAction
                  clipVideoId={clip.clipVideoId}
                  videoId={videoId}
                />
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <Link
                    className={cn(
                      buttonVariants({ size: "sm", variant: "outline" }),
                      "rounded-lg"
                    )}
                    params={{ id: videoId }}
                    search={{
                      end: clip.endSeconds,
                      start: clip.startSeconds,
                      suggestionId: clip.id,
                    }}
                    to="/u/studio/videos/$id/clips"
                  >
                    Edit in Clip it
                  </Link>
                  <Button
                    className="rounded-lg"
                    disabled={cut.isPending}
                    onClick={() => cut.mutate(clip)}
                    size="sm"
                    type="button"
                  >
                    {cut.isPending && cut.variables?.id === clip.id ? (
                      <LoaderCircle className="size-4 animate-spin" />
                    ) : (
                      <Scissors className="size-4" />
                    )}
                    Cut clip
                  </Button>
                  <Button
                    aria-label={`Dismiss ${clip.label}`}
                    className="rounded-lg"
                    disabled={dismiss.isPending}
                    onClick={() => dismiss.mutate(clip)}
                    size="sm"
                    type="button"
                    variant="ghost"
                  >
                    <X className="size-4" />
                    Dismiss
                  </Button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    );
  } else if (canAnalyze) {
    body = (
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-muted-foreground text-sm">{EMPTY_COPY[status]}</p>
        <Button
          className="rounded-lg"
          disabled={analyze.isPending}
          onClick={() => analyze.mutate()}
          type="button"
        >
          <Sparkles className="size-4" />
          Find rallies with AI
        </Button>
      </div>
    );
  } else {
    body = (
      <p className="text-muted-foreground text-sm">
        {videoStatus === "ready"
          ? `Videos need at least ${SUGGESTED_CLIP_MIN_SECONDS} seconds for AI rallies.`
          : "Rallies show up here once the video is ready."}
      </p>
    );
  }

  return (
    <section
      aria-labelledby="ai-suggested-clips-title"
      className="bg-card rounded-xl border p-5 sm:p-6"
      data-testid="ai-suggested-clips"
    >
      <div className="mb-4 flex items-start gap-3">
        <span className="bg-primary text-primary-foreground grid size-9 shrink-0 place-items-center rounded-lg">
          <Sparkles className="size-4" />
        </span>
        <div>
          <h2 className="font-bold" id="ai-suggested-clips-title">
            AI Suggested Clips
          </h2>
          <p className="text-muted-foreground mt-0.5 text-sm">
            Your best rallies, ready to post in one tap.
          </p>
        </div>
      </div>
      {body}
    </section>
  );
}

/** A rally that already became a clip links to that clip, never to a recut. */
function AcceptedRallyAction({
  clipVideoId,
  videoId,
}: {
  clipVideoId?: string | null;
  videoId: string;
}) {
  if (!clipVideoId) {
    return null;
  }
  return (
    <Link
      className={cn(
        buttonVariants({ size: "sm", variant: "outline" }),
        "rounded-lg"
      )}
      params={{ clipId: clipVideoId, id: videoId }}
      to="/u/studio/videos/$id/clips/$clipId"
    >
      View clip
    </Link>
  );
}
