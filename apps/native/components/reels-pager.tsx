import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { useFocusEffect } from "expo-router";
import { useVideoPlayer, VideoView } from "expo-video";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { FlatList, Text, View } from "react-native";

import type { VideoData } from "@/lib/demo-data";
import { resolveNativePlaybackUrl } from "@/lib/video-player";

interface ReelsPagerProps {
  clips: VideoData[];
}

function ReelVideo({
  active,
  muxPlaybackId,
  playbackUrl,
}: {
  active: boolean;
  muxPlaybackId: string | null | undefined;
  playbackUrl?: string | null;
}) {
  const url = resolveNativePlaybackUrl({ muxPlaybackId, playbackUrl }) || null;
  const player = useVideoPlayer(url ?? "", (configuredPlayer) => {
    configuredPlayer.loop = true;
    configuredPlayer.muted = true;
  });
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const subscription = player.addListener("statusChange", (payload) => {
      if (payload.status === "error") {
        setFailed(true);
      }
    });

    return () => subscription.remove();
  }, [player]);

  useEffect(() => {
    if (active && !failed) {
      void player.play();
    } else {
      player.pause();
    }
  }, [active, failed, player]);

  if (!url || failed) {
    return null;
  }

  return <VideoView contentFit="cover" player={player} style={{ flex: 1 }} />;
}

function ReelItem({
  active,
  clip,
  height,
}: {
  active: boolean;
  clip: VideoData;
  height: number;
}) {
  const thumbnail =
    clip.thumbnailUrl ??
    (clip.muxPlaybackId
      ? `https://image.mux.com/${clip.muxPlaybackId}/thumbnail.webp?time=1`
      : null);

  return (
    <View className="overflow-hidden bg-black" style={{ height, width: "100%" }}>
      {thumbnail ? (
        <Image
          contentFit="cover"
          source={{ uri: thumbnail }}
          style={{
            bottom: 0,
            left: 0,
            position: "absolute",
            right: 0,
            top: 0,
          }}
          transition={200}
        />
      ) : (
        <View className="absolute inset-0 items-center justify-center bg-black">
          <Ionicons name="flame" size={40} color="#10b981" />
        </View>
      )}

      <ReelVideo
        active={active}
        muxPlaybackId={clip.muxPlaybackId}
        playbackUrl={clip.playbackUrl}
      />

      <View className="absolute inset-x-0 bottom-0 bg-black/75 px-4 pb-20 pt-10">
        <Text className="text-xs font-semibold text-emerald-400">
          {clip.owner?.name ?? "RallyCasts"}
        </Text>
        <Text className="mt-1 text-sm font-bold leading-tight text-white" numberOfLines={2}>
          {clip.title}
        </Text>
        {clip.viewsCount ? (
          <Text className="mt-1 text-[11px] text-white/70">
            {clip.viewsCount >= 1000
              ? `${(clip.viewsCount / 1000).toFixed(1)}k views`
              : `${clip.viewsCount} views`}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

export function ReelsPager({ clips }: ReelsPagerProps) {
  const [height, setHeight] = useState(0);
  const [activeIndex, setActiveIndex] = useState(0);
  const [isFocused, setIsFocused] = useState(true);
  const activeIndexRef = useRef(0);

  useFocusEffect(
    useCallback(() => {
      setIsFocused(true);
      return () => setIsFocused(false);
    }, [])
  );

  const onViewableItemsChanged = useRef(
    ({ viewableItems }: { viewableItems: Array<{ index: number | null }> }) => {
      const nextIndex = viewableItems[0]?.index ?? 0;
      if (nextIndex !== activeIndexRef.current) {
        activeIndexRef.current = nextIndex;
        setActiveIndex(nextIndex);
      }
    }
  ).current;

  const viewabilityConfig = useRef({ itemVisiblePercentThreshold: 50 }).current;

  return (
    <View
      className="flex-1"
      onLayout={(event) => setHeight(event.nativeEvent.layout.height)}
    >
      {height > 0 ? (
        <FlatList
          contentContainerStyle={{ flexGrow: 1 }}
          data={clips}
          getItemLayout={(_, index) => ({
            index,
            length: height,
            offset: height * index,
          })}
          keyExtractor={(item) => item.id}
          onViewableItemsChanged={onViewableItemsChanged}
          pagingEnabled
          renderItem={({ index, item }) => (
            <ReelItem
              active={isFocused && index === activeIndex}
              clip={item}
              height={height}
            />
          )}
          showsVerticalScrollIndicator={false}
          style={{ flex: 1 }}
          viewabilityConfig={viewabilityConfig}
        />
      ) : null}
    </View>
  );
}
