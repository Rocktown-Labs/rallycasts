import { File, UploadType } from "expo-file-system";

import { apiClient } from "@/lib/api-client";

export const UPLOAD_CANCELED = "Upload canceled.";

export interface UploadHandle {
  cancel: () => void;
  done: Promise<void>;
}

/**
 * Tell the server how the upload went, like the web studio does. The Mux
 * webhook stays the source of truth, so a failed hint is ignored.
 */
const reportUploadState = async (
  videoId: string,
  state: "failed" | "processing"
) => {
  try {
    await apiClient.api.v1.videos[":id"]["upload-state"].$post({
      json: { state },
      param: { id: videoId },
    });
  } catch {
    // The webhook reconciles the video later.
  }
};

/**
 * PUT the picked file to the Mux upload URL, with progress from 0 to 1.
 * The native file system streams it from disk, so long match recordings
 * never sit in memory.
 */
export const putVideoFile = (input: {
  mimeType: string;
  onProgress: (progress: number) => void;
  uploadUrl: string;
  uri: string;
  videoId: string;
}): UploadHandle => {
  const abort = new AbortController();
  const done = (async () => {
    let status = 0;
    try {
      const result = await new File(input.uri).upload(input.uploadUrl, {
        headers: { "content-type": input.mimeType },
        httpMethod: "PUT",
        mimeType: input.mimeType,
        onProgress: ({ bytesSent, totalBytes }) => {
          if (totalBytes > 0) {
            input.onProgress(Math.min(1, bytesSent / totalBytes));
          }
        },
        signal: abort.signal,
        uploadType: UploadType.BINARY_CONTENT,
      });
      ({ status } = result);
    } catch {
      void reportUploadState(input.videoId, "failed");
      throw new Error(
        abort.signal.aborted
          ? UPLOAD_CANCELED
          : "The upload lost its connection. Try again."
      );
    }
    if (status < 200 || status >= 300) {
      void reportUploadState(input.videoId, "failed");
      throw new Error("The upload didn't go through. Try again.");
    }
    input.onProgress(1);
    void reportUploadState(input.videoId, "processing");
  })();
  return { cancel: () => abort.abort(), done };
};
