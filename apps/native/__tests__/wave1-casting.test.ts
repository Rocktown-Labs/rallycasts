// @ts-expect-error -- bun:test types are provided at runtime by Bun
import { describe, expect, it } from "bun:test";

import {
  casterPayoutCents,
  clampHours,
  clampTournamentBlocks,
  computeRecordingElapsedSeconds,
  formatOrderCode,
  getDeliveredVideoId,
  isRequesterCancellable,
  jobCasterPayoutCents,
  suggestedTipCents,
  validateLaterStart,
} from "../lib/casting";
import {
  buildPostableClips,
  clampClipRange,
  findNextRally,
  findPrevRally,
  formatClipTime,
  partitionPublishTargets,
  replaceSuggestionSelection,
  shouldInitializePostSelection,
  type VideoSuggestedClip,
} from "../lib/clips";
import { isNativeNotificationHref } from "../lib/notification-routes";
import { pauseVideoPlayer } from "../lib/video-player";

const rally = (id: string, start: number, end: number): VideoSuggestedClip => ({
  clipVideoId: null,
  createdAt: "2026-12-31T00:00:00.000Z",
  endSeconds: end,
  id,
  label: `Rally ${id}`,
  score: 0.9,
  source: "gemini",
  status: "suggested",
  startSeconds: start,
  updatedAt: "2026-12-31T00:00:00.000Z",
  videoId: "vid-1",
});

describe("Wave 1 casting pricing, tips, and validation", () => {
  it("computes suggested percentage tips and caster payout (90% + 100% tip)", () => {
    expect(suggestedTipCents(5000, 15)).toBe(750);
    expect(suggestedTipCents(5000, 20)).toBe(1000);
    expect(suggestedTipCents(5000, 25)).toBe(1250);
    expect(casterPayoutCents(5000, 1000)).toBe(5500);
  });

  it("clamps hourly (1-8) and tournament blocks (1-3)", () => {
    expect(clampHours(0)).toBe(1);
    expect(clampHours(12)).toBe(8);
    expect(clampTournamentBlocks(0)).toBe(1);
    expect(clampTournamentBlocks(5)).toBe(3);
  });

  it("validates Later booking times against past/too-soon starts", () => {
    const now = new Date("2026-12-31T12:00:00.000Z");
    expect(validateLaterStart(new Date("2026-12-31T12:05:00.000Z"), now)).not.toBeNull();
    expect(validateLaterStart(new Date("2026-12-31T12:30:00.000Z"), now)).toBeNull();
  });

  it("formats RC-XXXX order codes", () => {
    expect(formatOrderCode({ code: "RC-4F7K", id: "abc" })).toBe("RC-4F7K");
    expect(formatOrderCode({ code: null, id: "7k2p9999" })).toBe("RC-7K2P");
  });
});

describe("Wave 1 clip editor helpers and routes", () => {
  it("clamps clip ranges between 3s and 120s within video duration", () => {
    expect(clampClipRange(10, 11, 300)).toEqual({ endSeconds: 13, startSeconds: 10 });
    expect(clampClipRange(10, 200, 300)).toEqual({ endSeconds: 130, startSeconds: 10 });
    expect(clampClipRange(295, 350, 300)).toEqual({ endSeconds: 300, startSeconds: 295 });
  });

  it("formats clip timestamps cleanly", () => {
    expect(formatClipTime(85)).toBe("1:25");
    expect(formatClipTime(3734)).toBe("1:02:14");
  });

  it("jumps Prev rally / Next rally across AI marks", () => {
    const list = [rally("1", 100, 120), rally("2", 200, 220), rally("3", 300, 320)];
    expect(findNextRally(list, 100)?.id).toBe("2");
    expect(findNextRally(list, 300)?.id).toBe("1");
    expect(findPrevRally(list, 200)?.id).toBe("1");
    expect(findPrevRally(list, 100)?.id).toBe("3");
  });

  it("routes Wave 1 tickets & clip editor natively and drops legacy /casters", () => {
    expect(isNativeNotificationHref("/u/casts/job-1")).toBe(true);
    expect(isNativeNotificationHref("/videos/vid-1/clips")).toBe(true);
    expect(isNativeNotificationHref("/casters")).toBe(false);
    expect(isNativeNotificationHref("/casters/caster-1")).toBe(false);
  });
});

describe("Wave 1 Pullfrog review fixes (publish routing, selection, rawVideoId, timer)", () => {
  it("replaces suggestion ID with created clip video ID without duplicate or unchecked rows", () => {
    expect(replaceSuggestionSelection(["sug-1", "sug-2"], "sug-1", "clip-vid-1")).toEqual([
      "clip-vid-1",
      "sug-2",
    ]);
    expect(replaceSuggestionSelection(["sug-2"], "sug-1", "clip-vid-1")).toEqual([
      "sug-2",
      "clip-vid-1",
    ]);
  });

  it("routes manual saved clips via PATCH and unaccepted suggestions via POST publish", () => {
    const postable = buildPostableClips(
      [
        {
          durationSeconds: 18,
          endSeconds: 48,
          id: "manual-clip-1",
          startSeconds: 30,
          title: "Manual Rally",
        },
        {
          durationSeconds: 20,
          endSeconds: 120,
          id: "accepted-clip-1",
          startSeconds: 100,
          suggestionId: "sug-1",
          title: "Rally 1",
        },
      ],
      [rally("sug-1", 100, 120), rally("sug-2", 200, 220)]
    );

    // Only manual + accepted saved clips, includeFullMatch = false -> PATCH only, no full-match POST
    expect(
      partitionPublishTargets(["manual-clip-1", "accepted-clip-1"], postable, false)
    ).toEqual({
      publishMode: null,
      savedClipVideoIds: ["manual-clip-1", "accepted-clip-1"],
      shouldPublishMain: false,
      suggestionIds: [],
    });

    // Mix of manual clip + unaccepted suggestion + full match
    expect(
      partitionPublishTargets(["manual-clip-1", "sug-2"], postable, true)
    ).toEqual({
      publishMode: "selected",
      savedClipVideoIds: ["manual-clip-1"],
      shouldPublishMain: true,
      suggestionIds: ["sug-2"],
    });

    // Full match only
    expect(partitionPublishTargets([], postable, true)).toEqual({
      publishMode: "as_is",
      savedClipVideoIds: [],
      shouldPublishMain: true,
      suggestionIds: [],
    });
  });

  it("initializes post-sheet selection once per open so deselect-all stays empty", () => {
    expect(
      shouldInitializePostSelection({
        clipCount: 2,
        hasInitialized: false,
        postOpen: true,
      })
    ).toBe(true);
    expect(
      shouldInitializePostSelection({
        clipCount: 2,
        hasInitialized: true,
        postOpen: true,
      })
    ).toBe(false);
    expect(
      shouldInitializePostSelection({
        clipCount: 2,
        hasInitialized: false,
        postOpen: false,
      })
    ).toBe(false);
  });

  it("gates delivered video actions strictly on non-empty rawVideoId when completed", () => {
    expect(getDeliveredVideoId({ rawVideoId: "vid-123", status: "completed" })).toBe(
      "vid-123"
    );
    expect(getDeliveredVideoId({ rawVideoId: "", status: "completed" })).toBeNull();
    expect(getDeliveredVideoId({ rawVideoId: null, status: "completed" })).toBeNull();
    expect(getDeliveredVideoId({ rawVideoId: "vid-123", status: "recording" })).toBeNull();
  });

  it("derives caster recording elapsed seconds from server timestamp across remounts", () => {
    const start = "2026-12-31T12:00:00.000Z";
    const now = Date.parse("2026-12-31T12:05:30.000Z");
    expect(
      computeRecordingElapsedSeconds(
        { recordingStartedAt: start, status: "recording", updatedAt: start },
        null,
        now
      )
    ).toBe(330);
    expect(
      computeRecordingElapsedSeconds(
        { recordingStartedAt: null, status: "recording", updatedAt: start },
        null,
        now
      )
    ).toBe(330);
    expect(
      computeRecordingElapsedSeconds(
        { recordingStartedAt: null, status: "arrived", updatedAt: start },
        null,
        now
      )
    ).toBe(0);
  });

  it("computes caster payout without double-counting tip in priceCents", () => {
    expect(
      jobCasterPayoutCents({
        applicationFeeCents: null,
        chargedCents: null,
        extensionChargedCents: null,
        payoutCents: null,
        priceCents: 6000,
        tipCents: 1000,
      })
    ).toBe(5500);

    expect(
      jobCasterPayoutCents({
        applicationFeeCents: 500,
        chargedCents: 6000,
        extensionChargedCents: 0,
        payoutCents: 5500,
        priceCents: 6000,
        tipCents: 1000,
      })
    ).toBe(5500);

    expect(
      jobCasterPayoutCents({
        applicationFeeCents: 500,
        chargedCents: 6000,
        extensionChargedCents: 2500,
        payoutCents: null,
        priceCents: 6000,
        tipCents: 1000,
      })
    ).toBe(8000);
  });

  it("gates requester cancel action strictly to pre-recording statuses", () => {
    for (const status of [
      "draft",
      "requested",
      "offered",
      "accepted",
      "en_route",
      "arrived",
    ] as const) {
      expect(isRequesterCancellable(status)).toBe(true);
    }

    for (const status of [
      "recording",
      "uploading",
      "completed",
      "cancelled",
      "declined",
      "failed",
    ] as const) {
      expect(isRequesterCancellable(status)).toBe(false);
    }
  });

  it("pauses video players safely on blur and ignores released/missing players", () => {
    let paused = false;
    pauseVideoPlayer({
      pause: () => {
        paused = true;
      },
    });
    expect(paused).toBe(true);

    expect(() => pauseVideoPlayer(null)).not.toThrow();
    expect(() => pauseVideoPlayer(undefined)).not.toThrow();
    expect(() =>
      pauseVideoPlayer({
        pause: () => {
          throw new Error("Already released");
        },
      })
    ).not.toThrow();
  });
});
