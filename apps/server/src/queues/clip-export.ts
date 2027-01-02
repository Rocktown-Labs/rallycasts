import { createDb } from "@rallycaststv/db";

import { exportClipToR2 } from "../lib/clip-export";
import type { ClipExportMessage } from "../lib/clip-export";

export interface ClipExportWorkerEnv {
  BETTER_AUTH_URL?: string;
  CLIPS_BUCKET?: R2Bucket;
  DB: D1Database;
  MEDIA_BUCKET?: R2Bucket;
  MUX_TOKEN_ID?: string;
  MUX_TOKEN_SECRET?: string;
  R2_PUBLIC_URL?: string;
}

const processClipExportMessage = async (
  env: ClipExportWorkerEnv,
  db: ReturnType<typeof createDb>,
  message: Message<ClipExportMessage>
): Promise<void> => {
  try {
    const outcome = await exportClipToR2(env, db, message.body);
    if (outcome.status === "retry") {
      message.retry({ delaySeconds: outcome.retryAfterSeconds });
      return;
    }
    message.ack();
  } catch (error) {
    console.error({
      error: error instanceof Error ? error.message : "unknown error",
      event: "clip_export_queue_message_failed",
      videoId: message.body?.videoId ?? null,
    });
    // Let the queue consumer's maxRetries and dead-letter queue handle
    // exhausted deliveries instead of explicitly acking away failed exports.
    message.retry();
  }
};

export default {
  async queue(
    batch: MessageBatch<ClipExportMessage>,
    env: ClipExportWorkerEnv
  ): Promise<void> {
    const db = createDb(env.DB);
    await Promise.all(
      batch.messages.map((message) =>
        processClipExportMessage(env, db, message)
      )
    );
  },
};
