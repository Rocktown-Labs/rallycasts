import { cn } from "@rallycaststv/ui/lib/utils";
import { Check, ChevronDown, Search, Users, X } from "lucide-react";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { apiClient } from "@/lib/api-client";
import { castingOrdersApi } from "@/lib/casting-orders";
import { useSearch } from "@/lib/hooks";
import { readApiJson } from "@/lib/hooks/api";

export interface PostSheetClip {
  id: string;
  title: string;
}

interface PlayerOption {
  id: string;
  name: string;
  username?: string | null;
}

type PostVisibility = "friends" | "private" | "public";

const VISIBILITY_OPTIONS: { label: string; value: PostVisibility }[] = [
  { label: "Everyone", value: "public" },
  { label: "Followers", value: "friends" },
  { label: "Only me", value: "private" },
];

interface PostItem {
  id: string;
  isFullMatch: boolean;
  key: string;
  label: string;
  sub: string;
  title: string;
}

const buildItems = (
  rawVideoId: string | null | undefined,
  clips: PostSheetClip[]
): PostItem[] => [
  ...(rawVideoId
    ? [
        {
          id: rawVideoId,
          isFullMatch: true,
          key: "full",
          label: "Full match",
          sub: "Raw footage",
          title: "",
        },
      ]
    : []),
  ...clips.map((clip) => ({
    id: clip.id,
    isFullMatch: false,
    key: `clip:${clip.id}`,
    label: clip.title || "Clip",
    sub: "Clip",
    title: clip.title || "Clip",
  })),
];

const NO_CLIPS: PostSheetClip[] = [];

export function PostSheet({
  clips = NO_CLIPS,
  defaultTitle = "My match",
  onClose,
  onPosted,
  open,
  rawVideoId,
}: {
  clips?: PostSheetClip[];
  defaultTitle?: string;
  onClose: () => void;
  onPosted?: () => void;
  open: boolean;
  rawVideoId?: string | null;
}) {
  const items = useMemo(
    () => buildItems(rawVideoId, clips),
    [clips, rawVideoId]
  );
  const [title, setTitle] = useState(defaultTitle);
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [videosOpen, setVideosOpen] = useState(true);
  const [visibility, setVisibility] = useState<PostVisibility>("public");
  const [tagOpen, setTagOpen] = useState(false);
  const [playerQuery, setPlayerQuery] = useState("");
  const deferredQuery = useDeferredValue(playerQuery);
  const [tagged, setTagged] = useState<PlayerOption[]>([]);
  const [posting, setPosting] = useState(false);

  const { data: playerData } = useSearch(
    tagOpen ? deferredQuery : "",
    "players"
  );
  const playerResults =
    (playerData as { players?: PlayerOption[] } | undefined)?.players ?? [];

  useEffect(() => {
    if (!open) {
      return;
    }
    setTitle(defaultTitle);
    setSelected(rawVideoId ? { full: true } : {});
    setVideosOpen(true);
    setVisibility("public");
    setTagOpen(false);
    setPlayerQuery("");
    setTagged([]);
  }, [defaultTitle, open, rawVideoId]);

  if (!open) {
    return null;
  }

  const selectedItems = items.filter((item) => selected[item.key]);
  const canPost =
    !posting && selectedItems.length > 0 && title.trim().length > 0;

  const toggleItem = (key: string) =>
    setSelected((current) => ({ ...current, [key]: !current[key] }));

  const togglePlayer = (player: PlayerOption) =>
    setTagged((current) =>
      current.some((item) => item.id === player.id)
        ? current.filter((item) => item.id !== player.id)
        : [...current, player]
    );

  const post = async () => {
    if (!canPost) {
      return;
    }
    setPosting(true);
    try {
      const taggedUserIds = tagged.map((player) => player.id);
      const onlyFullMatch =
        selectedItems.length === 1 &&
        Boolean(selectedItems[0]?.isFullMatch) &&
        Boolean(rawVideoId);
      const publishSelected = () => {
        if (onlyFullMatch && rawVideoId) {
          return castingOrdersApi.publishVideo(rawVideoId, {
            mode: "as_is",
            taggedUserIds,
            title: title.trim(),
            visibility,
          });
        }
        return Promise.all(
          selectedItems.map((item) =>
            readApiJson(
              apiClient.api.v1.videos[":id"].$patch({
                json: {
                  publish: true,
                  taggedUserIds,
                  title: item.isFullMatch
                    ? title.trim()
                    : item.title || title.trim(),
                  visibility,
                },
                param: { id: item.id },
              })
            )
          )
        );
      };
      await publishSelected();
      toast.success(
        selectedItems.length === 1
          ? "Video posted"
          : `${selectedItems.length} videos posted`
      );
      onPosted?.();
      onClose();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Could not post the video."
      );
    } finally {
      setPosting(false);
    }
  };

  return (
    <div
      aria-labelledby="post-sheet-title"
      aria-modal="true"
      className="fixed inset-0 z-50 grid place-items-end bg-black/60 p-0 sm:place-items-center sm:p-4"
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- Bottom sheet overlay; dialog tag needs showModal for focus trapping.
      role="dialog"
    >
      <div className="bg-card border-border max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-t-2xl border p-5 sm:rounded-xl">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-bold" id="post-sheet-title">
            Post
          </h2>
          <button
            aria-label="Close"
            className="hover:bg-muted flex size-8 items-center justify-center rounded-lg"
            onClick={onClose}
            type="button"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="mt-4 space-y-4">
          <div>
            <p className="text-muted-foreground text-xs font-semibold uppercase">
              Videos
            </p>
            <button
              aria-expanded={videosOpen}
              className="border-border bg-background mt-1.5 flex h-11 w-full items-center justify-between rounded-lg border px-3 text-sm font-medium"
              onClick={() => setVideosOpen((value) => !value)}
              type="button"
            >
              <span className="truncate">
                {selectedItems.length === 0
                  ? "Pick videos to post"
                  : selectedItems.map((item) => item.label).join(", ")}
              </span>
              <ChevronDown
                className={cn(
                  "size-4 shrink-0 transition-transform",
                  videosOpen && "rotate-180"
                )}
              />
            </button>
            {videosOpen ? (
              <ul className="border-border bg-background divide-border mt-1.5 divide-y overflow-hidden rounded-lg border">
                {items.length === 0 ? (
                  <li className="text-muted-foreground px-3 py-2.5 text-xs">
                    No videos ready to post yet.
                  </li>
                ) : null}
                {items.map((item) => {
                  const on = Boolean(selected[item.key]);
                  return (
                    <li key={item.key}>
                      <button
                        aria-pressed={on}
                        className="hover:bg-muted flex w-full items-center gap-3 px-3 py-2.5 text-left"
                        onClick={() => toggleItem(item.key)}
                        type="button"
                      >
                        <span
                          className={cn(
                            "flex size-4 shrink-0 items-center justify-center rounded border",
                            on
                              ? "border-primary bg-primary text-primary-foreground"
                              : "border-border"
                          )}
                        >
                          {on ? <Check className="size-3" /> : null}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium">
                            {item.label}
                          </span>
                          <span className="text-muted-foreground block text-[11px]">
                            {item.sub}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </div>

          <label className="block">
            <span className="text-muted-foreground text-xs font-semibold uppercase">
              Title
            </span>
            <input
              className="border-border bg-background focus-visible:border-primary mt-1.5 h-11 w-full rounded-lg border px-3 text-sm outline-none"
              maxLength={160}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="Name your post"
              value={title}
            />
          </label>

          <div>
            <p className="text-muted-foreground text-xs font-semibold uppercase">
              Who can watch
            </p>
            <div className="mt-1.5 grid grid-cols-3 gap-1.5">
              {VISIBILITY_OPTIONS.map((option) => (
                <button
                  aria-pressed={visibility === option.value}
                  className={cn(
                    "h-9 rounded-lg border text-xs font-semibold",
                    visibility === option.value
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-background hover:bg-muted"
                  )}
                  key={option.value}
                  onClick={() => setVisibility(option.value)}
                  type="button"
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>

          <div className="border-border rounded-lg border">
            <button
              aria-expanded={tagOpen}
              className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-sm font-semibold"
              onClick={() => setTagOpen((value) => !value)}
              type="button"
            >
              <span className="flex items-center gap-2">
                <Users className="text-muted-foreground size-4" />
                Tag players
                {tagged.length > 0 ? (
                  <span className="bg-primary/15 text-primary rounded-full px-1.5 py-0.5 text-[10px]">
                    {tagged.length}
                  </span>
                ) : null}
              </span>
              <ChevronDown
                className={cn(
                  "size-4 transition-transform",
                  tagOpen && "rotate-180"
                )}
              />
            </button>
            {tagOpen ? (
              <div className="border-border space-y-2 border-t p-3">
                {tagged.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {tagged.map((player) => (
                      <button
                        className="bg-primary/15 text-primary inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs font-medium"
                        key={player.id}
                        onClick={() => togglePlayer(player)}
                        type="button"
                      >
                        {player.name}
                        <X className="size-3" />
                      </button>
                    ))}
                  </div>
                ) : null}
                <div className="relative">
                  <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2" />
                  <input
                    aria-label="Search players to tag"
                    className="border-border bg-background focus-visible:border-primary h-10 w-full rounded-lg border pr-3 pl-8 text-sm outline-none"
                    onChange={(event) => setPlayerQuery(event.target.value)}
                    placeholder="Search players by name"
                    type="search"
                    value={playerQuery}
                  />
                </div>
                {playerResults.length > 0 ? (
                  <ul className="border-border divide-border max-h-40 divide-y overflow-y-auto rounded-lg border">
                    {playerResults.slice(0, 8).map((player) => {
                      const on = tagged.some((item) => item.id === player.id);
                      return (
                        <li key={player.id}>
                          <button
                            aria-pressed={on}
                            className="hover:bg-muted flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm"
                            onClick={() => togglePlayer(player)}
                            type="button"
                          >
                            <span className="truncate">{player.name}</span>
                            {on ? (
                              <Check className="text-primary size-4 shrink-0" />
                            ) : null}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>

        <button
          className="bg-primary text-primary-foreground hover:bg-primary/90 mt-5 flex h-11 w-full items-center justify-center rounded-lg text-sm font-semibold disabled:opacity-50"
          disabled={!canPost}
          onClick={() => void post()}
          type="button"
        >
          {posting
            ? "Posting…"
            : `Post ${selectedItems.length} video${selectedItems.length === 1 ? "" : "s"}`}
        </button>
      </div>
    </div>
  );
}
