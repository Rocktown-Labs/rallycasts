import { afterEach, describe, expect, it, vi } from "vitest";

import {
  SuggestedClipsError,
  existingClipForSuggestion,
} from "./suggested-clips-api";

const listWith = (clips: object[]) =>
  vi
    .fn()
    .mockResolvedValue(
      Response.json({ clips, status: "ready", videoId: "v1" })
    );

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("existingClipForSuggestion", () => {
  it("returns the clip an already-accepted rally became on 409", async () => {
    vi.stubGlobal(
      "fetch",
      listWith([
        {
          clipVideoId: "clip-9",
          endSeconds: 40,
          id: "s1",
          label: "Rally",
          startSeconds: 20,
          status: "accepted",
        },
      ])
    );

    await expect(
      existingClipForSuggestion(new SuggestedClipsError("dup", 409), "v1", "s1")
    ).resolves.toEqual({ video: { id: "clip-9" } });
  });

  it("reports a stale rally on 404 without creating a clip", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      existingClipForSuggestion(
        new SuggestedClipsError("gone", 404),
        "v1",
        "s1"
      )
    ).rejects.toMatchObject({ status: 404 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rethrows other failures unchanged", async () => {
    const error = new SuggestedClipsError("boom", 500);
    await expect(existingClipForSuggestion(error, "v1", "s1")).rejects.toBe(
      error
    );
  });
});
