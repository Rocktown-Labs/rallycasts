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

export interface UploadHandle {
  cancel: () => void;
  done: Promise<void>;
}

/** PUT the picked file to the Mux upload URL, with progress from 0 to 1. */
export const putVideoFile = (input: {
  mimeType: string;
  onProgress: (progress: number) => void;
  uploadUrl: string;
  uri: string;
}): UploadHandle => {
  const request = new XMLHttpRequest();
  let canceled = false;
  const done = (async () => {
    const blob = await (await fetch(input.uri)).blob();
    if (canceled) {
      throw new Error("Upload canceled.");
    }
    await new Promise<void>((resolve, reject) => {
      request.open("PUT", input.uploadUrl);
      request.setRequestHeader("content-type", input.mimeType);
      request.upload.addEventListener("progress", (event) => {
        if (event.lengthComputable && event.total > 0) {
          input.onProgress(event.loaded / event.total);
        }
      });
      request.addEventListener("load", () => {
        if (request.status >= 200 && request.status < 300) {
          input.onProgress(1);
          resolve();
        } else {
          reject(new Error("The upload didn't go through. Try again."));
        }
      });
      request.addEventListener("error", () =>
        reject(new Error("The upload lost its connection. Try again."))
      );
      request.addEventListener("abort", () =>
        reject(new Error("Upload canceled."))
      );
      request.send(blob);
    });
  })();
  return {
    cancel: () => {
      canceled = true;
      request.abort();
    },
    done,
  };
};
