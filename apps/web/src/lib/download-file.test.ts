import { afterEach, describe, expect, it, vi } from "vitest";

import { clipDownloadName, downloadFile } from "./download-file";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("clipDownloadName", () => {
  it("slugs the title into an mp4 name", () => {
    expect(clipDownloadName("Big Rally: 3rd set!")).toBe(
      "big-rally-3rd-set.mp4"
    );
  });

  it("falls back when the title is empty", () => {
    expect(clipDownloadName("  ")).toBe("rallycasts-clip.mp4");
    expect(clipDownloadName(null)).toBe("rallycasts-clip.mp4");
  });
});

describe("downloadFile", () => {
  it("saves a cross-origin file through a blob URL", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        blob: () => Promise.resolve(new Blob(["mp4"])),
        ok: true,
      })
    );
    const createObjectURL = vi.fn(() => "blob:clip");
    vi.stubGlobal("URL", { ...URL, createObjectURL, revokeObjectURL: vi.fn() });
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(function assertBlobAnchor(this: HTMLAnchorElement) {
        expect(this.download).toBe("rally.mp4");
        expect(this.href).toBe("blob:clip");
      });
    const open = vi.spyOn(window, "open").mockReturnValue(null);

    await expect(
      downloadFile("https://api.example.com/clips/a.mp4", "rally.mp4")
    ).resolves.toBe("saved");
    expect(click).toHaveBeenCalledOnce();
    expect(open).not.toHaveBeenCalled();
  });

  it("opens the file when the fetch is blocked", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("CORS")));
    const open = vi.spyOn(window, "open").mockReturnValue(null);

    await expect(
      downloadFile("https://api.example.com/clips/a.mp4", "rally.mp4")
    ).resolves.toBe("opened");
    expect(open).toHaveBeenCalledWith(
      "https://api.example.com/clips/a.mp4",
      "_blank",
      "noopener"
    );
  });
});
