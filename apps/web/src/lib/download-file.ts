/**
 * Browsers ignore `<a download>` for cross-origin URLs (clips live on the API
 * origin), so fetch the file and save it from a same-origin blob URL. If the
 * fetch is blocked (e.g. no CORS), open the file so the user can still save it.
 */
export const downloadFile = async (url: string, filename: string) => {
  try {
    const response = await fetch(url, { credentials: "omit" });
    if (!response.ok) {
      throw new Error(`Download failed (${response.status})`);
    }
    const objectUrl = URL.createObjectURL(await response.blob());
    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = filename;
    anchor.click();
    // Give the browser a moment to start the save before freeing the blob.
    setTimeout(() => URL.revokeObjectURL(objectUrl), 10_000);
    return "saved" as const;
  } catch {
    window.open(url, "_blank", "noopener");
    return "opened" as const;
  }
};

/** "Big Rally: 3rd set!" -> "big-rally-3rd-set.mp4" */
export const clipDownloadName = (title: string | null | undefined) => {
  const slug = (title ?? "")
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, "-")
    .replaceAll(/^-+|-+$/gu, "")
    .slice(0, 80);
  return `${slug || "rallycasts-clip"}.mp4`;
};
