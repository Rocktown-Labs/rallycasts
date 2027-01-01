import type { MuxPlayerRefAttributes } from "@mux/mux-player-react";
import MuxPlayer from "@mux/mux-player-react/lazy";
import { cn } from "@rallycaststv/ui/lib/utils";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  LoaderCircle,
  Play,
  Scissors,
  Send,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RefObject } from "react";
import { toast } from "sonner";

import { PostSheet } from "@/components/casting/post-sheet";
import type { PostSheetClip } from "@/components/casting/post-sheet";
import { apiClient } from "@/lib/api-client";
import {
  formatClipTimeInput,
  nextSuggestion,
  parseClipTimeInput,
  previousSuggestion,
  selectionForSuggestion,
  sortSuggestions,
} from "@/lib/casting-clips";
import { castingOrdersApi } from "@/lib/casting-orders";
import { readApiJson } from "@/lib/hooks/api";
import { useCastingOrder } from "@/lib/hooks/use-casting-jobs";

import {
  CLIP_MAX_SECONDS,
  CLIP_MIN_SECONDS,
  ClipTrimTimeline,
  clampClipEnd,
  clampClipStart,
  formatClipTime,
  getEffectiveMinSeconds,
} from "../studio/-clip-timeline";
import type { ClipSelection } from "../studio/-clip-timeline";

interface ClipSearch {
  end?: number;
  start?: number;
}

const parseClipParam = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : undefined;

export const Route = createFileRoute("/_auth/u/casts/$id_/clip")({
  component: ClipItPage,
  validateSearch: (search: Record<string, unknown>): ClipSearch => ({
    end: parseClipParam(search.end),
    start: parseClipParam(search.start),
  }),
});

const FILMSTRIP_FRAMES = 12;

// oxlint-disable-next-line complexity -- Clip editor composes playback, timeline, suggestions and post sheet.
function ClipItPage() {
  const { id } = Route.useParams();
  const { end: searchEnd, start: searchStart } = Route.useSearch();
  const navigate = useNavigate();
  const orderQuery = useCastingOrder(id);
  const order = orderQuery.data;
  const rawVideoId = order?.rawVideoId ?? null;

  const [selection, setSelection] = useState<ClipSelection>({
    end: 0,
    start: 0,
  });
  const selectionRef = useRef(selection);
  const initializedRef = useRef(false);
  const playerRef = useRef<MuxPlayerRefAttributes | null>(null);
  const [title, setTitle] = useState("Match clip");
  const [startInput, setStartInput] = useState("0:00");
  const [endInput, setEndInput] = useState("0:15");
  const [postOpen, setPostOpen] = useState(false);
  const [savedClips, setSavedClips] = useState<PostSheetClip[]>([]);

  const videoQuery = useQuery({
    enabled: Boolean(rawVideoId),
    queryFn: () =>
      readApiJson(
        apiClient.api.v1.videos[":id"].studio.$get({
          param: { id: rawVideoId ?? "" },
        })
      ),
    queryKey: ["video-studio", rawVideoId],
  });
  const source = videoQuery.data?.video;
  const playbackQuery = useQuery({
    enabled: Boolean(
      source && source.status === "ready" && source.muxPlaybackId
    ),
    queryFn: () =>
      readApiJson(
        apiClient.api.v1.videos[":id"].playback.$get({
          param: { id: rawVideoId ?? "" },
        })
      ),
    queryKey: ["video-playback", rawVideoId],
  });
  const suggestionsQuery = useQuery({
    enabled: Boolean(rawVideoId),
    queryFn: () => castingOrdersApi.suggestedClips(rawVideoId ?? ""),
    queryKey: ["casting-order", id, "suggestions", rawVideoId],
  });

  const suggestions = useMemo(
    () => sortSuggestions(suggestionsQuery.data ?? []),
    [suggestionsQuery.data]
  );
  const duration = source?.durationSeconds ?? 0;

  useEffect(() => {
    selectionRef.current = selection;
  }, [selection]);

  const applySelection = useCallback((next: ClipSelection) => {
    setSelection(next);
    setStartInput(formatClipTimeInput(next.start));
    setEndInput(formatClipTimeInput(next.end));
  }, []);

  // First run: start from a suggested clip link's range, else the first 15s.
  useEffect(() => {
    if (duration <= 0 || initializedRef.current) {
      return;
    }
    initializedRef.current = true;
    const min = getEffectiveMinSeconds(duration);
    let start = searchStart ?? 0;
    let end = searchEnd ?? Math.min(duration, Math.max(min, CLIP_MIN_SECONDS));
    if (searchStart === undefined) {
      const first = suggestions.at(0);
      if (first && !suggestionsQuery.isLoading) {
        const range = selectionForSuggestion(first, duration);
        ({ end, start } = range);
      }
    }
    if (end - start > CLIP_MAX_SECONDS) {
      end = start + CLIP_MAX_SECONDS;
    }
    if (end - start < min) {
      end = Math.min(duration, start + min);
      start = Math.max(0, end - min);
    }
    applySelection({ end, start });
  }, [
    applySelection,
    duration,
    searchEnd,
    searchStart,
    suggestions,
    suggestionsQuery.isLoading,
  ]);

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
      player.currentTime = start;
    }
  }, []);

  const handleScrub = useCallback((time: number) => {
    const player = playerRef.current;
    if (player) {
      player.currentTime = time;
    }
  }, []);

  const preview = () => {
    const player = playerRef.current;
    if (!player) {
      return;
    }
    player.currentTime = selection.start;
    void player.play();
  };

  const createClip = useMutation({
    mutationFn: () =>
      readApiJson(
        apiClient.api.v1.videos[":id"].clips.$post({
          json: {
            endTime: Math.round(selection.end),
            startTime: Math.round(selection.start),
            title: title.trim() || "Match clip",
          },
          param: { id: rawVideoId ?? "" },
        })
      ),
    onError: (error) => {
      toast.error(
        error instanceof Error ? error.message : "Could not save the clip."
      );
    },
    onSuccess: (result) => {
      const created = result.video;
      const clipTitle = created?.title ?? (title.trim() || "Match clip");
      setSavedClips((current) => [
        ...current,
        { id: created.id, title: clipTitle },
      ]);
      toast.success("Clip saved");
    },
  });

  const applyStartInput = (value: string) => {
    setStartInput(value);
    const parsed = parseClipTimeInput(value);
    if (parsed === null || duration <= 0) {
      return;
    }
    const start = clampClipStart(parsed, selection.end, duration);
    applySelection({ end: selection.end, start });
  };

  const applyEndInput = (value: string) => {
    setEndInput(value);
    const parsed = parseClipTimeInput(value);
    if (parsed === null || duration <= 0) {
      return;
    }
    const end = clampClipEnd(parsed, selection.start, duration);
    applySelection({ end, start: selection.start });
  };

  const jumpTo = (suggestion: { endSeconds: number; startSeconds: number }) => {
    const range = selectionForSuggestion(suggestion, duration);
    let { end, start } = range;
    if (end - start > CLIP_MAX_SECONDS) {
      end = start + CLIP_MAX_SECONDS;
    }
    const min = getEffectiveMinSeconds(duration);
    if (end - start < min) {
      end = Math.min(duration, start + min);
      start = Math.max(0, end - min);
    }
    applySelection({ end, start });
    handleScrub(start);
  };

  const prev = previousSuggestion(suggestions, selection.start);
  const next = nextSuggestion(suggestions, selection.start);

  if (orderQuery.isLoading) {
    return (
      <main className="mx-auto max-w-6xl">
        <div className="border-border bg-card h-96 animate-pulse rounded-xl border" />
      </main>
    );
  }

  if (!order || orderQuery.isError) {
    return (
      <main className="mx-auto max-w-2xl space-y-4">
        <Link
          className="text-muted-foreground inline-flex items-center gap-1.5 text-sm font-medium hover:underline"
          params={{ id }}
          to="/u/casts/$id"
        >
          <ArrowLeft className="size-4" />
          Back to order
        </Link>
        <div className="border-border bg-card rounded-xl border p-5">
          <p className="font-semibold">Couldn&apos;t load this order</p>
          <p className="text-muted-foreground mt-1 text-sm">
            {orderQuery.error instanceof Error
              ? orderQuery.error.message
              : "It may have been removed."}
          </p>
        </div>
      </main>
    );
  }

  if (!rawVideoId) {
    return (
      <main className="mx-auto max-w-2xl space-y-4">
        <Link
          className="text-muted-foreground inline-flex items-center gap-1.5 text-sm font-medium hover:underline"
          params={{ id }}
          to="/u/casts/$id"
        >
          <ArrowLeft className="size-4" />
          Back to order
        </Link>
        <div className="border-border bg-card rounded-xl border p-8 text-center">
          <span className="bg-primary/15 text-primary mx-auto flex size-11 items-center justify-center rounded-lg">
            <Scissors className="size-5" />
          </span>
          <p className="mt-3 font-semibold">Raw footage isn&apos;t ready yet</p>
          <p className="text-muted-foreground mx-auto mt-1 max-w-sm text-sm">
            Once your caster finishes uploading, your raw match video will
            appear here to clip.
          </p>
        </div>
      </main>
    );
  }

  const effectiveMin = getEffectiveMinSeconds(duration);
  const clipSeconds = selection.end - selection.start;
  const lengthValid =
    duration > 0 &&
    clipSeconds >= effectiveMin - 0.01 &&
    clipSeconds <= CLIP_MAX_SECONDS + 0.01;
  const canSave =
    lengthValid && title.trim().length > 0 && !createClip.isPending;

  return (
    <main className="mx-auto max-w-6xl space-y-4">
      <header className="flex items-center gap-3">
        <Link
          aria-label="Back to order"
          className="border-border bg-card hover:bg-muted flex size-10 shrink-0 items-center justify-center rounded-lg border"
          params={{ id }}
          to="/u/casts/$id"
        >
          <ArrowLeft className="size-4" />
        </Link>
        <div className="min-w-0">
          <p className="text-primary text-xs font-semibold tracking-wide uppercase">
            Clip it
          </p>
          <h1 className="truncate text-2xl font-bold">Make a clip</h1>
        </div>
      </header>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <section className="min-w-0 space-y-3">
          <div className="border-border overflow-hidden rounded-xl border bg-black">
            <ClipPreview
              id={rawVideoId}
              isLoading={playbackQuery.isLoading}
              onTimeUpdate={handleTimeUpdate}
              playbackUrl={playbackQuery.data?.playbackUrl}
              playerRef={playerRef}
              status={source?.status ?? "processing"}
              title={source?.title ?? "Raw match footage"}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              className="border-border bg-card hover:bg-muted inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-sm font-semibold disabled:opacity-50"
              disabled={!playbackQuery.data?.playbackUrl}
              onClick={preview}
              type="button"
            >
              <Play className="size-4" />
              Preview selection
            </button>
            <p className="text-muted-foreground text-xs tabular-nums">
              {formatClipTime(clipSeconds)} selected ·{" "}
              {formatClipTime(selection.start)} –{" "}
              {formatClipTime(selection.end)}
            </p>
          </div>

          {duration > 0 ? (
            <ClipTrimTimeline
              duration={duration}
              end={selection.end}
              frameUrls={frameUrls}
              onChange={applySelection}
              onScrub={handleScrub}
              start={selection.start}
            />
          ) : (
            <div className="border-border bg-card text-muted-foreground rounded-xl border p-4 text-center text-sm">
              {source?.status === "ready"
                ? "Preparing the timeline…"
                : "Your video is still processing. Clipping opens when it's ready."}
            </div>
          )}

          {suggestions.length > 0 ? (
            <div data-testid="clip-rallies">
              <p className="text-muted-foreground text-xs font-semibold uppercase">
                Suggested rallies
              </p>
              <div className="mt-2 flex gap-2 overflow-x-auto pb-1">
                {suggestions.map((suggestion) => {
                  const active =
                    Math.abs(suggestion.startSeconds - selection.start) < 0.75;
                  return (
                    <button
                      aria-pressed={active}
                      className={cn(
                        "w-36 shrink-0 rounded-lg border p-2.5 text-left",
                        active
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-border bg-card hover:bg-muted"
                      )}
                      key={suggestion.id}
                      onClick={() => jumpTo(suggestion)}
                      type="button"
                    >
                      <span className="block truncate text-xs font-semibold">
                        {suggestion.label || "Rally"}
                      </span>
                      <span
                        className={cn(
                          "mt-0.5 block text-[11px] tabular-nums",
                          active
                            ? "text-primary-foreground/80"
                            : "text-muted-foreground"
                        )}
                      >
                        {formatClipTime(suggestion.startSeconds)} –{" "}
                        {formatClipTime(suggestion.endSeconds)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}
        </section>

        <aside className="space-y-3">
          <section className="border-border bg-card space-y-4 rounded-xl border p-4">
            <div>
              <p className="text-muted-foreground text-xs font-semibold uppercase">
                Rally
              </p>
              <div className="mt-1.5 grid grid-cols-2 gap-2">
                <button
                  className="border-border bg-background hover:bg-muted inline-flex h-10 items-center justify-center gap-1 rounded-lg border text-xs font-semibold disabled:opacity-40"
                  disabled={!prev}
                  onClick={() => prev && jumpTo(prev)}
                  type="button"
                >
                  <ChevronLeft className="size-4" />
                  Prev rally
                </button>
                <button
                  className="border-border bg-background hover:bg-muted inline-flex h-10 items-center justify-center gap-1 rounded-lg border text-xs font-semibold disabled:opacity-40"
                  disabled={!next}
                  onClick={() => next && jumpTo(next)}
                  type="button"
                >
                  Next rally
                  <ChevronRight className="size-4" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="text-muted-foreground text-[11px] font-semibold uppercase">
                Start
                <input
                  aria-label="Clip start time"
                  className="border-border bg-background text-foreground focus-visible:border-primary mt-1 h-11 w-full rounded-lg border px-3 text-sm font-normal tabular-nums outline-none"
                  inputMode="decimal"
                  onChange={(event) => applyStartInput(event.target.value)}
                  onBlur={() =>
                    setStartInput(formatClipTimeInput(selection.start))
                  }
                  value={startInput}
                />
              </label>
              <label className="text-muted-foreground text-[11px] font-semibold uppercase">
                End
                <input
                  aria-label="Clip end time"
                  className="border-border bg-background text-foreground focus-visible:border-primary mt-1 h-11 w-full rounded-lg border px-3 text-sm font-normal tabular-nums outline-none"
                  inputMode="decimal"
                  onChange={(event) => applyEndInput(event.target.value)}
                  onBlur={() => setEndInput(formatClipTimeInput(selection.end))}
                  value={endInput}
                />
              </label>
            </div>

            <label className="block">
              <span className="text-muted-foreground text-xs font-semibold uppercase">
                Clip title
              </span>
              <input
                className="border-border bg-background focus-visible:border-primary mt-1.5 h-11 w-full rounded-lg border px-3 text-sm outline-none"
                maxLength={160}
                onChange={(event) => setTitle(event.target.value)}
                placeholder="Name this clip"
                value={title}
              />
            </label>

            <p className="text-muted-foreground text-[11px]">
              Clips run {CLIP_MIN_SECONDS} to {CLIP_MAX_SECONDS} seconds. You
              can save as many clips as you want, then post them together.
            </p>

            <button
              className="bg-primary text-primary-foreground hover:bg-primary/90 inline-flex h-11 w-full items-center justify-center gap-1.5 rounded-lg text-sm font-semibold disabled:opacity-50"
              disabled={!canSave}
              onClick={() => createClip.mutate()}
              type="button"
            >
              {createClip.isPending ? (
                <LoaderCircle className="size-4 animate-spin" />
              ) : (
                <Scissors className="size-4" />
              )}
              {createClip.isPending ? "Saving…" : "Save clip"}
            </button>
            {!lengthValid && duration > 0 ? (
              <p className="text-destructive text-[11px]">
                Select a range from {effectiveMin} to {CLIP_MAX_SECONDS}{" "}
                seconds.
              </p>
            ) : null}
          </section>

          <section className="border-border bg-card rounded-xl border p-4">
            <p className="text-muted-foreground text-xs font-semibold uppercase">
              Clips ready to post
            </p>
            {savedClips.length === 0 ? (
              <p className="text-muted-foreground mt-1.5 text-sm">
                Saved clips show up here — post the full match or just your
                clips.
              </p>
            ) : (
              <ul className="mt-2 space-y-1.5">
                {savedClips.map((clip) => (
                  <li
                    className="border-border bg-background flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm"
                    key={clip.id}
                  >
                    <span className="truncate font-medium">{clip.title}</span>
                    <span className="text-primary text-xs font-semibold">
                      Saved
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <button
              className="border-primary text-primary hover:bg-primary/10 mt-3 inline-flex h-11 w-full items-center justify-center gap-1.5 rounded-lg border text-sm font-semibold disabled:opacity-50"
              disabled={savedClips.length === 0}
              onClick={() => setPostOpen(true)}
              type="button"
            >
              <Send className="size-4" />
              Post {savedClips.length || ""} clip
              {savedClips.length === 1 ? "" : "s"}
            </button>
            <button
              className="text-muted-foreground hover:text-foreground mt-2 w-full text-xs font-medium"
              onClick={() => setPostOpen(true)}
              type="button"
            >
              Or post the full match as is
            </button>
          </section>
        </aside>
      </div>

      <PostSheet
        clips={savedClips}
        defaultTitle={
          order.courtLabel ? `Match at Court ${order.courtLabel}` : "My match"
        }
        onClose={() => setPostOpen(false)}
        onPosted={() => {
          void navigate({ params: { id }, to: "/u/casts/$id" });
        }}
        open={postOpen}
        rawVideoId={rawVideoId}
      />
    </main>
  );
}

function ClipPreview({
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
  playerRef: RefObject<MuxPlayerRefAttributes | null>;
  status: string;
  title: string;
}) {
  if (playbackUrl) {
    return (
      <MuxPlayer
        accentColor="hsl(var(--primary))"
        metadata={{ video_id: id, video_title: title }}
        onTimeUpdate={onTimeUpdate}
        ref={playerRef}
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
  return (
    <div className="grid aspect-video place-items-center p-6 text-center text-sm text-white/70">
      {status === "ready"
        ? "Playback is unavailable. Please check back shortly."
        : "Your raw footage is still processing. Check back shortly."}
    </div>
  );
}
