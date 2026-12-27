// @ts-expect-error -- bun:test types are provided at runtime by Bun
import { describe, expect, it } from "bun:test";

import { isNativeNotificationHref } from "@/lib/notification-routes";
import {
  formatDuration,
  formatFileSize,
  titleFromFileName,
} from "@/lib/video-upload";

describe("native video upload", () => {
  it("suggests a title from the file name", () => {
    expect(titleFromFileName("finals_court-3.mov")).toBe("finals court 3");
    expect(titleFromFileName(null)).toBe("");
  });

  it("describes the picked file", () => {
    expect(formatFileSize(52_428_800)).toBe("50.0 MB");
    expect(formatFileSize(3 * 1024 ** 3)).toBe("3.0 GB");
    expect(formatFileSize(0)).toBeNull();
    expect(formatDuration(125_400)).toBe("2:05");
    expect(formatDuration(null)).toBeNull();
  });

  it("is a route the app can open", () => {
    expect(isNativeNotificationHref("/u/upload")).toBe(true);
  });
});
