/**
 * Native video upload: the same flow as the web studio. The server makes a
 * draft video and a Mux direct-upload URL; the phone sends the file there
 * and Mux processes it. The Mux webhook marks the video ready.
 */

/** "my-big_match.mov" -> "my big match" */
export const titleFromFileName = (fileName: string | null | undefined) =>
  (fileName ?? "")
    .replace(/\.[^.]+$/u, "")
    .replaceAll(/[-_]+/gu, " ")
    .trim();

export const formatFileSize = (bytes: number | null | undefined) => {
  if (!bytes || bytes <= 0) {
    return null;
  }
  const mb = bytes / 1024 / 1024;
  return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${mb.toFixed(1)} MB`;
};

export const formatDuration = (ms: number | null | undefined) => {
  if (!ms || ms <= 0) {
    return null;
  }
  const total = Math.round(ms / 1000);
  const minutes = Math.floor(total / 60);
  const seconds = String(total % 60).padStart(2, "0");
  return `${minutes}:${seconds}`;
};

export const MAX_TITLE_LENGTH = 160;
