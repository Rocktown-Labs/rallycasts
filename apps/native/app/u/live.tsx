import { Ionicons } from "@expo/vector-icons";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { requireOptionalNativeModule } from "expo";
import * as Haptics from "expo-haptics";
import * as ImagePicker from "expo-image-picker";
import {
  ExpoLiveStreamPublisherView,
  useLiveStream as usePublisher,
  VideoQuality,
} from "expo-live-stream";
import { useLocalSearchParams, useNavigation, useRouter } from "expo-router";
import { useKeepAwake } from "expo-keep-awake";
import * as WebBrowser from "expo-web-browser";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Linking,
  PermissionsAndroid,
  Platform,
  Pressable,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { ApiError, readApiJson } from "@/lib/api";
import { apiClient } from "@/lib/api-client";
import { authClient } from "@/lib/auth-client";
import {
  formatBitrate,
  formatLiveDuration,
  liveShareUrl,
  liveStatus,
  type LiveTone,
  type LiveVisibility,
  MAX_LIVE_TITLE_LENGTH,
  publishUrl,
} from "@/lib/go-live";

interface OwnerLiveStream {
  id: string;
  ingestUrl: string;
  status: string;
  streamKey: string;
  title: string;
}

type Permission = "checking" | "granted" | "denied";

const GREEN = "#005c23";
const LIVE_RED = "#dc2626";

const TONE_COLOR: Record<LiveTone, string> = {
  idle: "#8892a0",
  live: LIVE_RED,
  problem: "#f59e0b",
  working: "#ffffff",
};

const VISIBILITY: { label: string; value: LiveVisibility }[] = [
  { label: "Public", value: "public" },
  { label: "Only me", value: "private" },
];

/** True when this build of the app has the camera streaming module. */
const hasPublisher = () =>
  Platform.OS !== "web" && requireOptionalNativeModule("ExpoLiveStream") !== null;

const tap = () => {
  if (Platform.OS === "ios") {
    void Haptics.selectionAsync();
  }
};

const askForCamera = async (): Promise<boolean> => {
  if (Platform.OS === "android") {
    const result = await PermissionsAndroid.requestMultiple([
      PermissionsAndroid.PERMISSIONS.CAMERA,
      PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
    ]);
    return Object.values(result).every(
      (value) => value === PermissionsAndroid.RESULTS.GRANTED
    );
  }
  // iOS asks for the microphone itself when the stream attaches audio.
  const camera = await ImagePicker.requestCameraPermissionsAsync();
  return camera.granted;
};

const createStream = (input: {
  eventId?: string;
  title: string;
  visibility: LiveVisibility;
}) =>
  readApiJson<{ liveStream: OwnerLiveStream }>(
    apiClient.api.v1["live-streams"].$post({
      json: { ...input, latencyMode: "low" },
    })
  );

/**
 * Go live from the phone: camera preview, a title, and one button. The
 * server opens a Mux live stream and the encoder publishes to it over RTMPS.
 */
export default function GoLiveScreen() {
  const router = useRouter();
  const { data: session } = authClient.useSession();

  if (!session?.user) {
    return (
      <Notice
        actionLabel="Sign in"
        body="Your stream shows under your name, so we need to know it's you."
        onAction={() => router.push("/sign-in")}
        onClose={() => router.back()}
        title="Sign in to go live"
      />
    );
  }

  if (!hasPublisher()) {
    return (
      <Notice
        actionLabel="Use an encoder instead"
        body="This version of the app can't stream yet. Update RallyCasts, or stream from OBS or another encoder with the key from Studio."
        onAction={() =>
          void WebBrowser.openBrowserAsync(
            "https://rallycasts.com/u/studio/live"
          )
        }
        onClose={() => router.back()}
        title="Update to go live"
      />
    );
  }

  return <Broadcaster />;
}

function Broadcaster() {
  useKeepAwake();
  const router = useRouter();
  const navigation = useNavigation();
  const queryClient = useQueryClient();
  const params = useLocalSearchParams<{ eventId?: string; title?: string }>();
  const [permission, setPermission] = useState<Permission>("checking");
  const [title, setTitle] = useState(params.title ?? "");
  const [visibility, setVisibility] = useState<LiveVisibility>("public");
  const [stream, setStream] = useState<OwnerLiveStream | null>(null);
  const [creating, setCreating] = useState(false);
  const [ended, setEnded] = useState(false);
  const [muted, setMuted] = useState(false);
  const [frontCamera, setFrontCamera] = useState(false);
  const [flash, setFlash] = useState(false);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [now, setNow] = useState(Date.now());
  const activeId = useRef<string | null>(null);
  // False once the screen is gone, so a late create never starts a stream.
  const mounted = useRef(true);

  const publisher = usePublisher({
    autoStopOnUnmount: true,
    reconnect: { enabled: true, maxRetries: 6 },
  });

  useEffect(() => {
    let alive = true;
    void askForCamera().then((granted) => {
      if (alive) {
        setPermission(granted ? "granted" : "denied");
      }
    });
    return () => {
      alive = false;
    };
  }, []);

  // Mux flips the stream to "active" a few seconds after the encoder
  // connects; poll until then so the badge reads Live only when viewers see it.
  const server = useQuery({
    enabled: Boolean(stream) && !ended,
    queryFn: async () => {
      const response = await readApiJson<{ liveStream: { status: string } }>(
        apiClient.api.v1["live-streams"][":id"].$get({
          param: { id: stream?.id ?? "" },
        })
      );
      return response.liveStream.status;
    },
    queryKey: ["live-streams", stream?.id, "status"],
    refetchInterval: (query) => (query.state.data === "active" ? 15_000 : 4000),
  });

  const live = publisher.isStreaming || publisher.isReconnecting;

  useEffect(() => {
    if (publisher.state === "streaming" && startedAt === null) {
      setStartedAt(Date.now());
    }
  }, [publisher.state, startedAt]);

  useEffect(() => {
    if (!live) {
      return;
    }
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [live]);

  const complete = useCallback(async (id: string) => {
    activeId.current = null;
    try {
      await readApiJson(
        apiClient.api.v1["live-streams"][":id"].complete.$post({
          param: { id },
        })
      );
    } catch {
      // Mux also ends the stream on its own after the encoder disconnects.
    }
  }, []);

  // Leaving the screen ends the broadcast so nothing streams in the dark.
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (activeId.current) {
        void complete(activeId.current);
      }
    };
  }, [complete]);

  const end = useCallback(async () => {
    tap();
    publisher.stop();
    setEnded(true);
    if (stream) {
      await complete(stream.id);
    }
    void queryClient.invalidateQueries({ queryKey: ["live-streams"] });
  }, [complete, publisher, queryClient, stream]);

  const confirmEnd = useCallback(
    (then?: () => void) =>
      Alert.alert("End your stream?", "Viewers will see that it ended.", [
        { style: "cancel", text: "Keep streaming" },
        {
          onPress: () => void end().then(() => then?.()),
          style: "destructive",
          text: "End stream",
        },
      ]),
    [end]
  );

  // Swiping back while live asks first instead of cutting viewers off.
  useEffect(
    () =>
      navigation.addListener("beforeRemove", (event) => {
        if (!activeId.current) {
          return;
        }
        event.preventDefault();
        confirmEnd(() => navigation.dispatch(event.data.action));
      }),
    [confirmEnd, navigation]
  );

  const goLive = async () => {
    const cleanTitle = title.trim();
    if (!cleanTitle || creating) {
      return;
    }
    tap();
    setCreating(true);
    try {
      const base = { title: cleanTitle, visibility };
      let created: OwnerLiveStream;
      try {
        created = (
          await createStream(
            params.eventId ? { ...base, eventId: params.eventId } : base
          )
        ).liveStream;
      } catch (error) {
        // Only event staff can pin a stream to the event; players still go live.
        if (params.eventId && error instanceof ApiError && error.status === 403) {
          created = (await createStream(base)).liveStream;
        } else {
          throw error;
        }
      }
      if (!mounted.current) {
        // The player left while the stream was being created: end it.
        void complete(created.id);
        return;
      }
      activeId.current = created.id;
      setStream(created);
      setStartedAt(null);
      try {
        publisher.start(publishUrl(created.ingestUrl, created.streamKey));
      } catch (error) {
        setStream(null);
        await complete(created.id);
        throw error;
      }
      if (Platform.OS === "ios") {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      }
    } catch (error) {
      if (!mounted.current) {
        return;
      }
      Alert.alert(
        "Could not go live",
        error instanceof Error ? error.message : "Try again in a moment."
      );
    } finally {
      if (mounted.current) {
        setCreating(false);
      }
    }
  };

  const retry = () => {
    if (stream) {
      tap();
      publisher.clearError();
      publisher.start(publishUrl(stream.ingestUrl, stream.streamKey));
    }
  };

  const close = () => {
    if (activeId.current) {
      confirmEnd(() => router.back());
      return;
    }
    router.back();
  };

  const share = () => {
    if (stream) {
      void Share.share({
        message: `Watch ${stream.title} live on RallyCasts: ${liveShareUrl(stream.id)}`,
      });
    }
  };

  const status = liveStatus(
    publisher.state,
    server.data,
    publisher.isReconnecting
  );
  const duration = startedAt ? formatLiveDuration((now - startedAt) / 1000) : null;
  const bitrate = formatBitrate(publisher.statistics.bitrate);
  const broken =
    Boolean(stream) &&
    !ended &&
    !publisher.isReconnecting &&
    ["failed", "disconnected", "auth_error"].includes(publisher.state);

  if (permission === "denied") {
    return (
      <Notice
        actionLabel="Open Settings"
        body="Turn on the camera and microphone for RallyCasts to stream from your phone."
        onAction={() => void Linking.openSettings()}
        onClose={() => router.back()}
        title="Camera is off"
      />
    );
  }

  return (
    <View className="flex-1 bg-black">
      {permission === "granted" && !ended ? (
        <ExpoLiveStreamPublisherView
          frontCamera={frontCamera}
          onBitrateUpdate={publisher.handleBitrateUpdate}
          onConnectionFailed={publisher.handleConnectionFailed}
          onConnectionSuccess={publisher.handleConnectionSuccess}
          onDisconnect={publisher.handleDisconnect}
          onStreamStateChanged={publisher.handleStreamStateChanged}
          quality={VideoQuality.HD_720P}
          ref={publisher.ref}
          style={StyleSheet.absoluteFill}
        />
      ) : null}
      {permission === "checking" ? (
        <View className="absolute inset-0 items-center justify-center">
          <ActivityIndicator color="#ffffff" />
        </View>
      ) : null}

      <SafeAreaView className="flex-1 justify-between" edges={["top", "bottom"]}>
        <View className="flex-row items-center justify-between px-4 pt-2">
          <RoundButton
            icon="close"
            label={stream && !ended ? "End and close" : "Close"}
            onPress={close}
          />
          {stream && !ended ? (
            <View className="flex-row items-center gap-2 rounded-full bg-black/60 px-3 py-1.5">
              <View
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: TONE_COLOR[status.tone] }}
              />
              <Text className="text-xs font-bold text-white">
                {status.label}
              </Text>
              {duration ? (
                <Text
                  className="text-xs text-white/80"
                  style={{ fontVariant: ["tabular-nums"] }}
                >
                  {duration}
                </Text>
              ) : null}
            </View>
          ) : (
            <View />
          )}
          {ended ? (
            <View className="h-10 w-10" />
          ) : (
            <RoundButton
              icon="camera-reverse-outline"
              label="Switch camera"
              onPress={() => {
                tap();
                publisher.switchCamera();
                setFrontCamera((value) => !value);
                setFlash(false);
              }}
            />
          )}
        </View>

        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : undefined}
          className="px-4 pb-2"
        >
          {ended ? (
            <EndedCard
              onDone={() => router.back()}
              onWatch={() =>
                stream ? router.replace(`/live/${stream.id}` as never) : undefined
              }
            />
          ) : null}

          {!stream && !ended ? (
            <View className="rounded-xl border border-white/10 bg-black/75 p-4">
              <Text className="text-xs font-semibold uppercase text-white/60">
                Go live
              </Text>
              <TextInput
                accessibilityLabel="Stream title"
                className="mt-2 rounded-lg border border-white/15 px-3 py-3 text-base text-white"
                maxLength={MAX_LIVE_TITLE_LENGTH}
                onChangeText={setTitle}
                placeholder="What are you streaming?"
                placeholderTextColor="#8892a0"
                returnKeyType="done"
                value={title}
              />
              <View className="mt-3 flex-row gap-2">
                {VISIBILITY.map((option) => {
                  const selected = option.value === visibility;
                  return (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      className={`rounded-full border px-3 py-1.5 ${
                        selected
                          ? "border-[#005c23] bg-[#005c23]"
                          : "border-white/20"
                      }`}
                      key={option.value}
                      onPress={() => {
                        tap();
                        setVisibility(option.value);
                      }}
                    >
                      <Text className="text-xs font-semibold text-white">
                        {option.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              <Text className="mt-3 text-xs text-white/60">
                Turn your phone sideways to fit the whole court. The stream
                saves to your videos when you end it.
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ disabled: !title.trim() || creating }}
                className="mt-4 flex-row items-center justify-center gap-2 rounded-lg py-3.5 active:opacity-80"
                disabled={!title.trim() || creating || permission !== "granted"}
                onPress={() => void goLive()}
                style={{
                  backgroundColor: GREEN,
                  opacity: title.trim() && permission === "granted" ? 1 : 0.5,
                }}
              >
                {creating ? (
                  <ActivityIndicator color="#ffffff" />
                ) : (
                  <Ionicons color="#ffffff" name="radio" size={18} />
                )}
                <Text className="text-base font-bold text-white">
                  {creating ? "Starting…" : "Go live"}
                </Text>
              </Pressable>
            </View>
          ) : null}

          {stream && !ended ? (
            <View className="gap-3">
              {broken ? (
                <View className="rounded-xl border border-white/10 bg-black/75 p-4">
                  <Text className="text-sm font-bold text-white">
                    {status.label}
                  </Text>
                  <Text className="mt-1 text-xs text-white/70">
                    {publisher.error ??
                      "Check your signal, then try again. Viewers stay on the page."}
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    className="mt-3 items-center rounded-lg py-3 active:opacity-80"
                    onPress={retry}
                    style={{ backgroundColor: GREEN }}
                  >
                    <Text className="text-sm font-bold text-white">
                      Try again
                    </Text>
                  </Pressable>
                </View>
              ) : null}
              <View className="flex-row items-center justify-between">
                <View className="flex-row gap-2">
                  <RoundButton
                    icon={muted ? "mic-off" : "mic"}
                    label={muted ? "Unmute" : "Mute"}
                    onPress={() => {
                      tap();
                      publisher.toggleMute();
                      setMuted((value) => !value);
                    }}
                  />
                  {frontCamera ? null : (
                    <RoundButton
                      icon={flash ? "flash" : "flash-off"}
                      label={flash ? "Light off" : "Light on"}
                      onPress={() => {
                        tap();
                        publisher.toggleFlash();
                        setFlash((value) => !value);
                      }}
                    />
                  )}
                  <RoundButton icon="share-outline" label="Share" onPress={share} />
                </View>
                {bitrate ? (
                  <Text
                    className="text-xs text-white/70"
                    style={{ fontVariant: ["tabular-nums"] }}
                  >
                    {bitrate}
                  </Text>
                ) : null}
              </View>
              <Pressable
                accessibilityRole="button"
                className="items-center rounded-lg py-3.5 active:opacity-80"
                onPress={() => confirmEnd()}
                style={{ backgroundColor: LIVE_RED }}
              >
                <Text className="text-base font-bold text-white">End stream</Text>
              </Pressable>
            </View>
          ) : null}
        </KeyboardAvoidingView>
      </SafeAreaView>
    </View>
  );
}

const RoundButton = ({
  icon,
  label,
  onPress,
}: {
  icon: React.ComponentProps<typeof Ionicons>["name"];
  label: string;
  onPress: () => void;
}) => (
  <Pressable
    accessibilityLabel={label}
    accessibilityRole="button"
    className="h-10 w-10 items-center justify-center rounded-full bg-black/60 active:opacity-80"
    hitSlop={6}
    onPress={onPress}
  >
    <Ionicons color="#ffffff" name={icon} size={20} />
  </Pressable>
);

const EndedCard = ({
  onDone,
  onWatch,
}: {
  onDone: () => void;
  onWatch: () => void;
}) => (
  <View className="rounded-xl border border-white/10 bg-black/75 p-4">
    <Text className="text-base font-bold text-white">Stream ended</Text>
    <Text className="mt-1 text-sm text-white/70">
      The recording lands in your videos once Mux finishes it, usually within a
      few minutes.
    </Text>
    <View className="mt-4 flex-row gap-2">
      <Pressable
        accessibilityRole="button"
        className="flex-1 items-center rounded-lg border border-white/20 py-3 active:opacity-80"
        onPress={onWatch}
      >
        <Text className="text-sm font-bold text-white">Stream page</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        className="flex-1 items-center rounded-lg py-3 active:opacity-80"
        onPress={onDone}
        style={{ backgroundColor: GREEN }}
      >
        <Text className="text-sm font-bold text-white">Done</Text>
      </Pressable>
    </View>
  </View>
);

const Notice = ({
  actionLabel,
  body,
  onAction,
  onClose,
  title,
}: {
  actionLabel: string;
  body: string;
  onAction: () => void;
  onClose: () => void;
  title: string;
}) => (
  <SafeAreaView className="flex-1 bg-background p-4">
    <View className="mb-4 flex-row">
      <RoundButton icon="close" label="Close" onPress={onClose} />
    </View>
    <View className="rounded-xl border border-border/60 bg-surface p-5">
      <Ionicons color="#8892a0" name="radio-outline" size={28} />
      <Text className="mt-2 text-base font-bold text-foreground">{title}</Text>
      <Text className="mt-1 text-sm text-muted">{body}</Text>
      <Pressable
        accessibilityRole="button"
        className="mt-4 items-center rounded-lg py-3 active:opacity-80"
        onPress={onAction}
        style={{ backgroundColor: GREEN }}
      >
        <Text className="text-sm font-bold text-white">{actionLabel}</Text>
      </Pressable>
    </View>
  </SafeAreaView>
);
