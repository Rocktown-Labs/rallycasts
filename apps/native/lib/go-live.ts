/**
 * Native Go Live: the phone streams its own camera to Mux over RTMPS. The
 * server creates the Mux live stream and returns the ingest URL and private
 * stream key; viewers watch at /live/:id like any other stream.
 */

export const GO_LIVE_ROUTE = "/u/live";

export const MAX_LIVE_TITLE_LENGTH = 160;

/** Publisher states reported by the camera encoder. */
export type PublisherState =
  | "idle"
  | "connecting"
  | "streaming"
  | "stopped"
  | "failed"
  | "disconnected"
  | "auth_error"
  | "cameraSwitch";

export type LiveVisibility = "public" | "private";

export interface GoLiveContext {
  eventId?: string | null;
  title?: string | null;
}

/** Link into the Go Live screen, prefilled from where the player is. */
export const goLiveHref = ({ eventId, title }: GoLiveContext = {}) => {
  const params = new URLSearchParams();
  if (eventId) {
    params.set("eventId", eventId);
  }
  const cleanTitle = title?.trim();
  if (cleanTitle) {
    params.set("title", cleanTitle.slice(0, MAX_LIVE_TITLE_LENGTH));
  }
  const query = params.toString();
  return query ? `${GO_LIVE_ROUTE}?${query}` : GO_LIVE_ROUTE;
};

/** A title that says where the stream is from. */
export const defaultLiveTitle = (place?: string | null) => {
  const name = place?.trim();
  return name ? `Live from ${name}`.slice(0, MAX_LIVE_TITLE_LENGTH) : "";
};

/** The full RTMPS address the encoder publishes to. */
export const publishUrl = (ingestUrl: string, streamKey: string) =>
  `${ingestUrl.trim().replace(/\/+$/u, "")}/${streamKey.trim()}`;

export type LiveTone = "idle" | "working" | "live" | "problem";

export interface LiveStatus {
  label: string;
  tone: LiveTone;
}

/**
 * What the player sees in the corner badge. The encoder state wins while it
 * is connecting or broken; once it streams, Mux decides when viewers see it.
 */
export const liveStatus = (
  publisher: PublisherState,
  serverStatus?: string | null,
  reconnecting = false
): LiveStatus => {
  if (reconnecting) {
    return { label: "Reconnecting", tone: "working" };
  }
  switch (publisher) {
    case "connecting":
    case "cameraSwitch":
      return { label: "Connecting", tone: "working" };
    case "streaming":
      return serverStatus === "active"
        ? { label: "Live", tone: "live" }
        : { label: "Starting", tone: "working" };
    case "disconnected":
      return { label: "Connection lost", tone: "problem" };
    case "failed":
      return { label: "Could not connect", tone: "problem" };
    case "auth_error":
      return { label: "Stream key rejected", tone: "problem" };
    default:
      return { label: "Ready", tone: "idle" };
  }
};

const pad = (value: number) => String(value).padStart(2, "0");

/** "0:05", "12:04", "1:02:03". */
export const formatLiveDuration = (totalSeconds: number) => {
  const total = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return hours > 0
    ? `${hours}:${pad(minutes)}:${pad(seconds)}`
    : `${minutes}:${pad(seconds)}`;
};

/** "2.1 Mbps", "850 kbps", or null before the first reading. */
export const formatBitrate = (bitsPerSecond: number) => {
  if (!(bitsPerSecond > 0)) {
    return null;
  }
  return bitsPerSecond >= 1_000_000
    ? `${(bitsPerSecond / 1_000_000).toFixed(1)} Mbps`
    : `${Math.round(bitsPerSecond / 1000)} kbps`;
};

/** Public web link a player can share while live. */
export const liveShareUrl = (id: string) =>
  `https://rallycasts.com/live/${encodeURIComponent(id)}`;
