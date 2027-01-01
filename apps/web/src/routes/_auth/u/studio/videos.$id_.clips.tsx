import MuxPlayer from "@mux/mux-player-react/lazy";
import { Button } from "@rallycaststv/ui/components/button";
import { Input } from "@rallycaststv/ui/components/input";
import { cn } from "@rallycaststv/ui/lib/utils";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  LoaderCircle,
  Play,
  Scissors,
  Sparkles,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent, RefObject } from "react";
import { toast } from "sonner";

import { apiClient } from "@/lib/api-client";
import {
  nextSuggestion,
  previousSuggestion,
  selectionForSuggestion,
} from "@/lib/casting-clips";
import { readApiJson } from "@/lib/hooks/api";
import {
  SUGGESTED_CLIP_MIN_SECONDS,
  SuggestedClipsError,
  existingClipForSuggestion,
  formatRallyRange,
  suggestedClipsApi,
  suggestedClipsQueryKey,
  suggestedClipsRefetchInterval,
} from "@/lib/suggested-clips-api";
import type { VideoSuggestedClip } from "@/lib/suggested-clips-api";
import { isR2ClipUrl } from "@/lib/video-media";

import {
  CLIP_MAX_SECONDS,
  ClipTrimTimeline,
  getEffectiveMinSeconds,
  initialClipSelection,
} from "./-clip-timeline";
import type { ClipSelection } from "./-clip-timeline";

export interface ClipEditorSearch {
  end?: number;
  start?: number;
  suggestionId?: string;
}

const toSeconds = (value: unknown): number | undefined => {
  const parsed = typeof value === "string" ? Number(value) : value;
  return typeof parsed === "number" && Number.isFinite(parsed) && parsed >= 0
    ? parsed
    : undefined;
};

export const parseClipEditorSearch = (
  search: Record<string, unknown>
): ClipEditorSearch => {
  const result: ClipEditorSearch = {};
  const start = toSeconds(search.start);
  const end = toSeconds(search.end);
  if (start !== undefined && end !== undefined && end > start) {
    result.start = start;
    result.end = end;
  }
  if (
    typeof search.suggestionId === "string" &&
    search.suggestionId.trim().length > 0
  ) {
    result.suggestionId = search.suggestionId.trim();
  }
  return result;
};

export const Route = createFileRoute("/_auth/u/studio/videos/$id_/clips")({
  component: () => <VideoClipperPage />,
  validateSearch: parseClipEditorSearch,
});

/** What the editor needs from either MuxPlayer or a native `<video>`. */
interface ClipPlayer {
  currentTime: number;
  paused: boolean;
  play: () => Promise<void> | void;
}

interface SourceMediaFields {
  muxPlaybackId?: string | null;
  playbackUrl?: string | null;
  r2Key?: string | null;
  sourceVideoId?: string | null;
}

const FILMSTRIP_FRAMES = 12;

// oxlint-disable-next-line complexity -- Editor combines playback, manual trim and AI rally state.
const VideoClipperPage = () => {
  const { id } = Route.useParams();
  const search = Route.useSearch();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const playerRef = useRef<ClipPlayer | null>(null);
  const [activeSuggestionId, setActiveSuggestionId] = useState<string | null>(
    search.suggestionId ?? null
  );
  const preselectedRef = useRef(false);
  const [selection, setSelection] = useState<ClipSelection>({
    end: 0,
    start: 0,
  });
  const selectionRef = useRef(selection);
  const [title, setTitle] = useState("Highlight clip");
  const videoQuery = useQuery({
    queryFn: () =>
      readApiJson(
        apiClient.api.v1.videos[":id"].studio.$get({ param: { id } })
      ),
    queryKey: ["video-studio", id],
  });
  const source = videoQuery.data?.video;
  const sourceMedia = source as SourceMediaFields | undefined;
  const isSourceVideo = Boolean(source && !sourceMedia?.sourceVideoId);
  const playbackQuery = useQuery({
    enabled: Boolean(
      source &&
      source.status === "ready" &&
      (source.muxPlaybackId || sourceMedia?.playbackUrl || sourceMedia?.r2Key)
    ),
    queryFn: () =>
      readApiJson(
        apiClient.api.v1.videos[":id"].playback.$get({ param: { id } })
      ),
    queryKey: ["video-playback", id],
  });

  const duration = source?.durationSeconds ?? 0;
  const suggestionsKey = suggestedClipsQueryKey(id);
  const suggestionsQuery = useQuery({
    enabled: isSourceVideo,
    queryFn: () => suggestedClipsApi.list(id),
    queryKey: suggestionsKey,
    refetchInterval: (query) =>
      suggestedClipsRefetchInterval(query.state.data?.status, source?.status),
  });
  // Rallies that already became clips stay out of the editor so they can't be
  // cut twice.
  const suggestions = useMemo(
    () =>
      (suggestionsQuery.data?.clips ?? []).filter(
        (item) => item.status !== "accepted"
      ),
    [suggestionsQuery.data?.clips]
  );
  const activeSuggestion =
    suggestions.find((item) => item.id === activeSuggestionId) ?? null;

  useEffect(() => {
    selectionRef.current = selection;
  }, [selection]);

  // When the duration arrives, start from the rally in the link, else the
  // first 15 seconds (or the whole video when it is shorter).
  useEffect(() => {
    if (
      duration > 0 &&
      selectionRef.current.start === 0 &&
      selectionRef.current.end === 0
    ) {
      if (search.start !== undefined && search.end !== undefined) {
        preselectedRef.current = true;
        setSelection(
          selectionForSuggestion(
            { endSeconds: search.end, startSeconds: search.start },
            duration
          )
        );
        return;
      }
      setSelection(initialClipSelection(duration));
    }
  }, [duration, search.end, search.start]);

  const selectSuggestion = useCallback(
    (suggestion: VideoSuggestedClip) => {
      if (duration <= 0) {
        return;
      }
      const next = selectionForSuggestion(suggestion, duration);
      setSelection(next);
      setActiveSuggestionId(suggestion.id);
      setTitle(suggestion.label);
      if (playerRef.current) {
        playerRef.current.currentTime = next.start;
      }
    },
    [duration]
  );

  // Once suggestions load, jump to the requested rally (or the first one).
  useEffect(() => {
    if (preselectedRef.current || duration <= 0 || suggestions.length === 0) {
      return;
    }
    preselectedRef.current = true;
    const requested = search.suggestionId
      ? suggestions.find((item) => item.id === search.suggestionId)
      : undefined;
    // A requested rally that is gone keeps the trim from the link instead of
    // jumping somewhere else.
    const first = search.suggestionId ? undefined : suggestions.at(0);
    const target = requested ?? first;
    if (target) {
      selectSuggestion(target);
    }
  }, [duration, search.suggestionId, selectSuggestion, suggestions]);

  useEffect(() => {
    if (activeSuggestion) {
      setTitle((current) =>
        current === "Highlight clip" ? activeSuggestion.label : current
      );
    }
  }, [activeSuggestion]);

  const analyze = useMutation({
    mutationFn: () => suggestedClipsApi.analyze(id),
    onError: (error) =>
      toast.error(
        error instanceof Error && error.message
          ? error.message
          : "Could not start finding rallies."
      ),
    onSuccess: (data) => {
      queryClient.setQueryData(suggestionsKey, data);
    },
  });

  const dismiss = useMutation({
    mutationFn: (clipId: string) => suggestedClipsApi.dismiss(id, clipId),
    onError: () => toast.error("Could not dismiss that rally."),
    onSuccess: async (_result, clipId) => {
      if (clipId === activeSuggestionId) {
        setActiveSuggestionId(null);
      }
      await queryClient.invalidateQueries({ queryKey: suggestionsKey });
    },
  });

  const frameUrls = useMemo(() => {
    const playbackId = source?.muxPlaybackId;
    if (!playbackId || duration <= 0) {
      return [];
    }
    return Array.from({ length: FILMSTRIP_FRAMES }, (_, index) => {
      const time = ((index + 0.5) * duration) / FILMSTRIP_FRAMES;
      return `https://image.mux.com/${encodeURIComponent(
        playbackId
      )}/thumbnail.jpg?time=${time.toFixed(2)}&width=160`;
    });
  }, [duration, source?.muxPlaybackId]);

  const handleTimeUpdate = useCallback(() => {
    const player = playerRef.current;
    if (!player || player.paused) {
      return;
    }
    const { end, start } = selectionRef.current;
    if (player.currentTime > end - 0.05 || player.currentTime < start - 0.05) {
      // Playing outside the selection: loop back to its start.
      player.currentTime = start;
    }
  }, []);

  const handleScrub = useCallback((time: number) => {
    const player = playerRef.current;
    if (!player) {
      return;
    }
    player.currentTime = time;
  }, []);

  const handlePreview = () => {
    const player = playerRef.current;
    if (!player) {
      return;
    }
    player.currentTime = selection.start;
    void player.play();
  };

  const createClip = useMutation({
    mutationFn: async (): Promise<{ video: { id: string } }> => {
      const startTime = Math.round(selection.start);
      const endTime = Math.round(selection.end);
      if (activeSuggestion) {
        try {
          // Marks the rally as used so it leaves the AI list.
          return await suggestedClipsApi.accept(id, activeSuggestion.id, {
            endSeconds: endTime,
            startSeconds: startTime,
            title: title.trim(),
            visibility: "public",
          });
        } catch (error) {
          // Never fall back to a plain clip here: that would mint a duplicate.
          return await existingClipForSuggestion(
            error,
            id,
            activeSuggestion.id
          );
        }
      }
      return readApiJson(
        apiClient.api.v1.videos[":id"].clips.$post({
          json: { endTime, startTime, title: title.trim() },
          param: { id },
        })
      );
    },
    onError: async (error) => {
      if (error instanceof SuggestedClipsError && error.status === 404) {
        setActiveSuggestionId(null);
      }
      await queryClient.invalidateQueries({ queryKey: suggestionsKey });
    },
    onSuccess: async (result) => {
      await queryClient.invalidateQueries({ queryKey: suggestionsKey });
      await navigate({
        params: { clipId: result.video.id, id },
        to: "/u/studio/videos/$id/clips/$clipId",
      });
    },
  });

  if (!source) {
    return <div className="bg-muted h-96 animate-pulse rounded-2xl" />;
  }

  const effectiveMin = getEffectiveMinSeconds(duration);
  const clipSeconds = selection.end - selection.start;
  const lengthValid =
    duration > 0 &&
    clipSeconds >= effectiveMin - 0.01 &&
    clipSeconds <= CLIP_MAX_SECONDS + 0.01;
  const isValid = lengthValid && title.trim().length > 0;

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (!lengthValid) {
      toast.error(
        duration > effectiveMin
          ? `Select at least ${effectiveMin} seconds.`
          : "Select a range first."
      );
      return;
    }
    createClip.mutate();
  };

  return (
    <main className="mx-auto max-w-5xl space-y-5">
      <header className="flex items-center gap-4">
        <Button
          aria-label="Back to video details"
          className="rounded-lg"
          onClick={() => window.history.back()}
          size="icon"
          type="button"
          variant="outline"
        >
          <ArrowLeft className="size-4" />
        </Button>
        <div>
          <p className="text-primary text-xs font-semibold tracking-[0.22em] uppercase">
            RallyCasts Studio
          </p>
          <h1 className="text-3xl font-bold">Create a RallyClip</h1>
        </div>
      </header>

      <div className="overflow-hidden rounded-2xl border bg-black">
        <ClipperPreview
          id={id}
          isLoading={playbackQuery.isLoading}
          onTimeUpdate={handleTimeUpdate}
          playbackUrl={playbackQuery.data?.playbackUrl}
          playerRef={playerRef}
          status={source.status}
          title={source.title}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button
          className="rounded-lg"
          disabled={!playbackQuery.data?.playbackUrl}
          onClick={handlePreview}
          type="button"
        >
          <Play className="size-4" />
          Preview selection
        </Button>
        <p className="text-muted-foreground text-xs">
          The player loops your selection while you trim.
        </p>
      </div>

      {isSourceVideo ? (
        <RallyNavigator
          activeId={activeSuggestion?.id ?? null}
          canAnalyze={
            source.status === "ready" && duration >= SUGGESTED_CLIP_MIN_SECONDS
          }
          currentStart={selection.start}
          isAnalyzing={analyze.isPending}
          isDismissing={dismiss.isPending}
          isLoading={suggestionsQuery.isLoading}
          onAnalyze={() => analyze.mutate()}
          onDismiss={(clipId) => dismiss.mutate(clipId)}
          onSelect={selectSuggestion}
          status={suggestionsQuery.data?.status ?? "none"}
          suggestions={suggestions}
        />
      ) : null}

      <ClipTrimTimeline
        duration={duration}
        end={selection.end}
        frameUrls={frameUrls}
        onChange={(next) => {
          setSelection(next);
          if (
            activeSuggestion &&
            (Math.abs(next.start - activeSuggestion.startSeconds) > 30 ||
              Math.abs(next.end - activeSuggestion.endSeconds) > 30)
          ) {
            // Trimmed far away from the rally: treat it as a manual clip.
            setActiveSuggestionId(null);
          }
        }}
        onScrub={handleScrub}
        start={selection.start}
      />

      <form
        className="bg-card rounded-2xl border p-5"
        onSubmit={(event) => submit(event)}
      >
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end">
          <label
            className="flex-1 text-sm font-semibold"
            htmlFor="clip-title-input"
          >
            Clip title
            <Input
              className="mt-2 h-11 w-full rounded-lg font-normal"
              id="clip-title-input"
              maxLength={160}
              onChange={(event) => setTitle(event.target.value)}
              value={title}
            />
          </label>
          <Button
            className={cn("gap-1.5 rounded-lg")}
            disabled={!isValid || createClip.isPending}
            onClick={submit}
            type="button"
          >
            {createClip.isPending ? (
              <LoaderCircle className="size-4 animate-spin" />
            ) : (
              <Scissors className="size-4" />
            )}
            {createClip.isPending ? "Creating clip…" : "Post clip"}
          </Button>
        </div>
        <p className="text-muted-foreground mt-3 text-xs">
          Clips run {effectiveMin} to {CLIP_MAX_SECONDS} seconds and post as a
          standalone, shareable video.
          {duration > 0 && duration < effectiveMin
            ? " This video is shorter than the minimum, so the whole video is used."
            : ""}
        </p>
        {createClip.isError ? (
          <p className="text-destructive mt-2 text-xs">
            {createClip.error instanceof Error
              ? createClip.error.message
              : "Could not create the clip."}
          </p>
        ) : null}
      </form>
    </main>
  );
};

function ClipperPreview({
  id,
  isLoading,
  onTimeUpdate,
  playbackUrl,
  playerRef,
  status,
  title,
}: {
  id: string;
  isLoading: boolean;
  onTimeUpdate: () => void;
  playbackUrl?: string | null;
  playerRef: RefObject<ClipPlayer | null>;
  status: string;
  title: string;
}) {
  if (isR2ClipUrl(playbackUrl)) {
    return (
      <video
        aria-label={title}
        className="aspect-video w-full bg-black object-contain"
        controls
        onTimeUpdate={onTimeUpdate}
        playsInline
        preload="metadata"
        ref={(element) => {
          playerRef.current = element;
        }}
        src={playbackUrl}
      >
        <track kind="captions" />
      </video>
    );
  }

  if (playbackUrl) {
    return (
      <MuxPlayer
        accentColor="hsl(var(--primary))"
        metadata={{ video_id: id, video_title: title }}
        onTimeUpdate={onTimeUpdate}
        ref={(element) => {
          playerRef.current = element;
        }}
        src={playbackUrl}
        style={{ aspectRatio: "16 / 9", width: "100%" }}
      />
    );
  }

  if (isLoading) {
    return (
      <div className="grid aspect-video place-items-center text-sm text-white/70">
        <span className="flex items-center gap-2">
          <LoaderCircle className="text-primary size-5 animate-spin" />
          Preparing secure playback…
        </span>
      </div>
    );
  }

  const message =
    status === "ready"
      ? "Playback is unavailable. Please check back shortly."
      : "Video is still processing. Clipping will be available once ready.";

  return (
    <div className="grid aspect-video place-items-center p-6 text-center text-sm text-white/70">
      {message}
    </div>
  );
}

function RallyNavigator({
  activeId,
  canAnalyze,
  currentStart,
  isAnalyzing,
  isDismissing,
  isLoading,
  onAnalyze,
  onDismiss,
  onSelect,
  status,
  suggestions,
}: {
  activeId: string | null;
  canAnalyze: boolean;
  currentStart: number;
  isAnalyzing: boolean;
  isDismissing: boolean;
  isLoading: boolean;
  onAnalyze: () => void;
  onDismiss: (clipId: string) => void;
  onSelect: (suggestion: VideoSuggestedClip) => void;
  status: string;
  suggestions: VideoSuggestedClip[];
}) {
  const previous = previousSuggestion(suggestions, currentStart);
  const next = nextSuggestion(suggestions, currentStart);
  const pending = status === "pending" || isAnalyzing;

  return (
    <section
      aria-labelledby="rally-navigator-title"
      className="bg-card rounded-xl border p-4 sm:p-5"
      data-testid="ai-rally-navigator"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="bg-primary text-primary-foreground grid size-8 place-items-center rounded-lg">
            <Sparkles className="size-4" />
          </span>
          <h2 className="font-bold" id="rally-navigator-title">
            Recommended clips
          </h2>
        </div>
        {suggestions.length > 0 ? (
          <div className="flex items-center gap-2">
            <Button
              className="rounded-lg"
              disabled={!previous}
              onClick={() => {
                if (previous) {
                  onSelect(previous);
                }
              }}
              size="sm"
              type="button"
              variant="outline"
            >
              <ChevronLeft className="size-4" /> Prev rally
            </Button>
            <Button
              className="rounded-lg"
              disabled={!next}
              onClick={() => {
                if (next) {
                  onSelect(next);
                }
              }}
              size="sm"
              type="button"
              variant="outline"
            >
              Next rally <ChevronRight className="size-4" />
            </Button>
          </div>
        ) : null}
      </div>

      {suggestions.length > 0 ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {suggestions.map((suggestion) => {
            const active = suggestion.id === activeId;
            const { range } = formatRallyRange(suggestion);
            return (
              <span
                className={cn(
                  "inline-flex items-center rounded-full border text-xs font-semibold",
                  active
                    ? "border-primary bg-primary text-primary-foreground"
                    : "bg-background hover:border-primary/60"
                )}
                key={suggestion.id}
              >
                <button
                  aria-pressed={active}
                  className="rounded-full py-1.5 pr-2 pl-3"
                  onClick={() => onSelect(suggestion)}
                  type="button"
                >
                  {suggestion.label}
                  <span className="ml-1.5 font-normal tabular-nums opacity-80">
                    {range}
                  </span>
                </button>
                <button
                  aria-label={`Dismiss ${suggestion.label}`}
                  className="mr-1 grid size-6 place-items-center rounded-full hover:bg-black/20"
                  disabled={isDismissing}
                  onClick={() => onDismiss(suggestion.id)}
                  type="button"
                >
                  <X className="size-3.5" />
                </button>
              </span>
            );
          })}
        </div>
      ) : (
        <RallyNavigatorEmpty
          canAnalyze={canAnalyze}
          isLoading={isLoading}
          onAnalyze={onAnalyze}
          pending={pending}
        />
      )}
    </section>
  );
}

function RallyNavigatorEmpty({
  canAnalyze,
  isLoading,
  onAnalyze,
  pending,
}: {
  canAnalyze: boolean;
  isLoading: boolean;
  onAnalyze: () => void;
  pending: boolean;
}) {
  if (isLoading || pending) {
    return (
      <output className="text-muted-foreground mt-3 flex items-center gap-2 text-sm">
        <LoaderCircle className="text-primary size-4 animate-spin" />
        {pending ? "Finding your best rallies..." : "Checking for rallies…"}
      </output>
    );
  }
  if (!canAnalyze) {
    return (
      <p className="text-muted-foreground mt-3 text-sm">
        Trim by hand below. Recommended clips need a ready video of at least{" "}
        {SUGGESTED_CLIP_MIN_SECONDS} seconds.
      </p>
    );
  }
  return (
    <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
      <p className="text-muted-foreground text-sm">
        No recommended clips yet. Find rallies automatically, or trim by hand
        below.
      </p>
      <Button className="rounded-lg" onClick={onAnalyze} type="button">
        <Sparkles className="size-4" />
        Find recommended clips
      </Button>
    </div>
  );
}
