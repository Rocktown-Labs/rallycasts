/**
 * Video Studio on the phone, matching the web editor at
 * /u/studio/videos/:id: title, description, who can see it, publish and
 * delete. Thumbnail picking, player tags and the clip editor stay on web.
 */

export type StudioVisibility = "friends" | "private" | "public";

export const VISIBILITY_OPTIONS: {
  description: string;
  label: string;
  value: StudioVisibility;
}[] = [
  { description: "Anyone on RallyCasts", label: "Public", value: "public" },
  { description: "Your friends on RallyCasts", label: "Friends", value: "friends" },
  { description: "Only you", label: "Only me", value: "private" },
];

export interface StudioVideo {
  clipSuggestionsStatus?: "pending" | "ready" | "failed" | null;
  description?: string | null;
  durationSeconds?: number | null;
  id: string;
  muxPlaybackId?: string | null;
  playbackUrl?: string | null;
  previewUrl?: string | null;
  publishedAt?: string | null;
  sourceVideoId?: string | null;
  status?: string | null;
  thumbnailUrl?: string | null;
  title: string;
  visibility?: StudioVisibility | null;
}

export const MAX_VIDEO_TITLE = 160;
export const MAX_VIDEO_DESCRIPTION = 2000;

export const isPublishable = (video: StudioVideo) =>
  video.status === "ready" && Boolean(video.muxPlaybackId || video.playbackUrl);

export const studioStatus = (video: StudioVideo) => {
  if (video.publishedAt) {
    return { label: "Published", tone: "good" as const };
  }
  switch (video.status) {
    case "ready": {
      return isPublishable(video)
        ? { label: "Ready to publish", tone: "good" as const }
        : { label: "Processing", tone: "wait" as const };
    }
    case "failed": {
      return { label: "Upload failed", tone: "bad" as const };
    }
    case "uploading": {
      return { label: "Uploading", tone: "wait" as const };
    }
    case "processing": {
      return { label: "Processing", tone: "wait" as const };
    }
    default: {
      return { label: "Draft", tone: "wait" as const };
    }
  }
};

export interface StudioDraft {
  description: string;
  title: string;
  visibility: StudioVisibility;
}

export const studioDraftError = (draft: StudioDraft): string | null => {
  const title = draft.title.trim();
  if (!title) {
    return "Add a title.";
  }
  if (title.length > MAX_VIDEO_TITLE) {
    return `Keep the title under ${MAX_VIDEO_TITLE} characters.`;
  }
  if (draft.description.length > MAX_VIDEO_DESCRIPTION) {
    return `Keep the description under ${MAX_VIDEO_DESCRIPTION.toLocaleString()} characters.`;
  }
  return null;
};

/** The PATCH body; an empty description is sent as undefined like on web. */
export const studioPatch = (draft: StudioDraft, publish?: boolean) => ({
  description: draft.description.trim() || undefined,
  publish,
  title: draft.title.trim(),
  visibility: draft.visibility,
});
