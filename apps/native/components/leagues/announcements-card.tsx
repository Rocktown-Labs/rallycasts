import React, { useState } from "react";
import { Alert, Text, TextInput, View } from "react-native";

import {
  EmptyNote,
  GhostButton,
  PrimaryButton,
  SectionCard,
  StatusLine,
} from "@/components/leagues/ops-ui";
import {
  type LeaguePostView,
  MAX_ANNOUNCEMENT_LENGTH,
  useCreateAnnouncement,
  useDeleteAnnouncement,
  useEditAnnouncement,
  useLeaguePosts,
} from "@/lib/hooks/use-league-posts";
import { leagueOpsErrorMessage } from "@/lib/league-ops";

const formatPostedAt = (iso: string) => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleDateString("en-US", { day: "numeric", month: "short" });
};

/**
 * Organizer announcements: a newest-first feed with compose, edit and delete.
 * System posts (recaps, video auto-posts) are read-only, as the API marks them.
 */
export function AnnouncementsCard({ leagueId }: { leagueId: string }) {
  const posts = useLeaguePosts(leagueId);
  const create = useCreateAnnouncement(leagueId);
  const edit = useEditAnnouncement(leagueId);
  const remove = useDeleteAnnouncement(leagueId);

  const [draft, setDraft] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [status, setStatus] = useState<{
    message: string;
    tone: "error" | "info";
  } | null>(null);

  const items: LeaguePostView[] = posts.data?.posts ?? [];
  const trimmedDraft = draft.trim();
  const draftTooLong = draft.length > MAX_ANNOUNCEMENT_LENGTH;

  const handlePost = () => {
    if (!trimmedDraft || draftTooLong) {
      return;
    }
    create.mutate(trimmedDraft, {
      onError: (err) =>
        setStatus({ message: leagueOpsErrorMessage(err), tone: "error" }),
      onSuccess: () => {
        setDraft("");
        setStatus({ message: "Announcement posted.", tone: "info" });
      },
    });
  };

  const handleSaveEdit = (postId: string) => {
    const bodyCopy = editText.trim();
    if (!bodyCopy || bodyCopy.length > MAX_ANNOUNCEMENT_LENGTH) {
      return;
    }
    edit.mutate(
      { bodyCopy, postId },
      {
        onError: (err) =>
          setStatus({ message: leagueOpsErrorMessage(err), tone: "error" }),
        onSuccess: () => {
          setEditingId(null);
          setEditText("");
          setStatus({ message: "Announcement updated.", tone: "info" });
        },
      }
    );
  };

  const confirmDelete = (postId: string) => {
    Alert.alert("Delete this announcement?", "Members will no longer see it.", [
      { style: "cancel", text: "Keep" },
      {
        onPress: () =>
          remove.mutate(postId, {
            onError: (err) =>
              setStatus({ message: leagueOpsErrorMessage(err), tone: "error" }),
            onSuccess: () =>
              setStatus({ message: "Announcement deleted.", tone: "info" }),
          }),
        style: "destructive",
        text: "Delete",
      },
    ]);
  };

  return (
    <SectionCard
      title="Announcements"
      subtitle="Post news to everyone in the league. Newest first."
    >
      <StatusLine message={status?.message ?? null} tone={status?.tone} />

      <View className="gap-2">
        <TextInput
          accessibilityLabel="New announcement"
          multiline
          onChangeText={setDraft}
          placeholder="Court change, rain plan, or a reminder"
          placeholderTextColor="#6b7280"
          value={draft}
          className="min-h-[72px] rounded-xl border border-border bg-background p-3 text-sm text-foreground"
        />
        <View className="flex-row items-center justify-between">
          <Text
            className={`text-[11px] ${draftTooLong ? "text-red-400" : "text-muted"}`}
          >
            {draft.length}/{MAX_ANNOUNCEMENT_LENGTH}
          </Text>
          <View className="w-36">
            <PrimaryButton
              disabled={!trimmedDraft || draftTooLong}
              label="Post"
              loading={create.isPending}
              onPress={handlePost}
            />
          </View>
        </View>
      </View>

      <View className="mt-4 gap-3">
        {posts.isError ? (
          <View className="gap-2">
            <StatusLine
              message={leagueOpsErrorMessage(
                posts.error,
                "Could not load announcements."
              )}
              tone="error"
            />
            <GhostButton
              label="Try again"
              onPress={() => {
                posts.refetch().catch(() => undefined);
              }}
            />
          </View>
        ) : null}
        {posts.isSuccess && items.length === 0 ? (
          <EmptyNote>No announcements yet.</EmptyNote>
        ) : null}
        {items.map((post) => {
          const isEditable = !post.system && post.postType === "announcement";
          const isEditing = editingId === post.id;
          return (
            <View
              key={post.id}
              className="rounded-xl border border-border bg-background p-3"
            >
              <View className="mb-1.5 flex-row items-center justify-between">
                <Text className="text-xs font-bold text-foreground">
                  {post.authorDisplayName ?? "League team"}
                  {post.system ? " · System" : ""}
                </Text>
                <Text className="text-[11px] text-muted">
                  {formatPostedAt(post.createdAt)}
                </Text>
              </View>
              {isEditing ? (
                <View className="gap-2">
                  <TextInput
                    accessibilityLabel="Edit announcement"
                    multiline
                    onChangeText={setEditText}
                    value={editText}
                    className="min-h-[72px] rounded-xl border border-border bg-surface p-3 text-sm text-foreground"
                  />
                  <View className="flex-row gap-2">
                    <View className="flex-1">
                      <PrimaryButton
                        label="Save"
                        loading={edit.isPending}
                        onPress={() => handleSaveEdit(post.id)}
                      />
                    </View>
                    <View className="flex-1">
                      <GhostButton
                        label="Cancel"
                        onPress={() => {
                          setEditingId(null);
                          setEditText("");
                        }}
                      />
                    </View>
                  </View>
                </View>
              ) : (
                <Text className="text-sm text-foreground">{post.bodyCopy}</Text>
              )}
              {isEditable && !isEditing ? (
                <View className="mt-2.5 flex-row gap-2">
                  <View className="flex-1">
                    <GhostButton
                      label="Edit"
                      onPress={() => {
                        setEditingId(post.id);
                        setEditText(post.bodyCopy);
                      }}
                    />
                  </View>
                  <View className="flex-1">
                    <GhostButton
                      destructive
                      disabled={remove.isPending}
                      label="Delete"
                      onPress={() => confirmDelete(post.id)}
                    />
                  </View>
                </View>
              ) : null}
            </View>
          );
        })}
      </View>
    </SectionCard>
  );
}
