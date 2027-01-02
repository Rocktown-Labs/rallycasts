import MuxPlayer from "@mux/mux-player-react/lazy";
import { Button } from "@rallycaststv/ui/components/button";
import { Input } from "@rallycaststv/ui/components/input";
import { Label } from "@rallycaststv/ui/components/label";
import { useQuery } from "@tanstack/react-query";
import {
  useParams,
  Link,
  createFileRoute,
  redirect,
  useNavigate,
} from "@tanstack/react-router";
import {
  MapPin,
  Star,
  MessageSquare,
  Video,
  UserPlus,
  UserCheck,
  Heart,
  Swords,
  XCircle,
  Clock,
  Calendar,
  ThumbsUp,
  PlusCircle,
  Camera,
  Grid3X3,
  Scissors,
  ChevronLeft,
  ChevronRight,
  Trophy,
  ArrowLeft,
  Info,
} from "lucide-react";
import React, { useState } from "react";
import { toast } from "sonner";

import { EmptyState } from "@/components/rally/cards";
import type { VideoCardData } from "@/components/rally/cards";
import { apiClient } from "@/lib/api-client";
import { authClient } from "@/lib/auth-client";
import { demoEnabled, demoPlayers } from "@/lib/demo-data";
import {
  useFollowStatus,
  usePlayers,
  useToggleFollow,
  useToggleProfileLike,
} from "@/lib/hooks";
import { readApiJson } from "@/lib/hooks/api";

const skillLabels: Record<string, string> = {
  advanced: "Advanced",
  beginner: "Beginner",
  intermediate: "Intermediate",
  pro: "Pro / Open",
};

interface Challenge {
  id: string;
  challenger: string;
  challenged: string;
  venue: string;
  date: string;
  time: string;
  mode: string;
  message?: string;
  casted: boolean;
  splitMode?: string;
  status: string;
  partner?: string;
  result?: "draw" | "lost" | "upcoming" | "won";
  videoUrl?: string;
}

interface FeedItem {
  id: string;
  type: "video" | "photo" | "challenge" | "post";
  data: VideoCardData | PhotoPost | Challenge | SocialPost;
}

interface PhotoPost {
  id: string;
  url: string;
  likes: number;
  caption: string;
  comments: { author: string; text: string; time: string }[];
  hasLiked?: boolean;
}

interface SocialPost {
  id: string;
  author: string;
  avatar: string;
  time: string;
  content: string;
  likes: number;
  liked: boolean;
  comments: { author: string; text: string; time: string }[];
}

interface PlayerHeaderProps {
  player: {
    id: string;
    name: string | null;
    image?: string | null;
    skillLevel?: string | null;
    username?: string | null;
    displayUsername?: string | null;
    bio?: string | null;
    onboardingStatus?: string | null;
  };
  location: string;
  isFollowing: boolean;
  onToggleFollow: () => void;
  friendStatus: "none" | "pending" | "friends";
  setFriendStatus: (status: "none" | "pending" | "friends") => void;
  likesCount: number;
  isLiked: boolean;
  handleLike: () => void;
  onOpenChallenge: () => void;
  onOpenDM: () => void;
  isOwnProfile: boolean;
  currentUser?: { id: string } | null;
}

interface PlayerHeaderActionsProps {
  isOwnProfile: boolean;
  friendStatus: "none" | "pending" | "friends";
  isFollowing: boolean;
  isLiked: boolean;
  handleFriendAction: () => void;
  renderFriendButtonContent: () => React.ReactNode;
  onToggleFollow: () => void;
  handleLike: () => void;
  onOpenDM: () => void;
  onOpenChallenge: () => void;
  currentUser?: { id: string } | null;
}

function PlayerHeaderActions({
  isOwnProfile,
  friendStatus,
  isFollowing,
  isLiked,
  handleFriendAction,
  renderFriendButtonContent,
  onToggleFollow,
  handleLike,
  onOpenDM,
  onOpenChallenge,
  currentUser,
}: PlayerHeaderActionsProps) {
  const navigate = useNavigate();

  return (
    <div className="flex flex-wrap items-center justify-center gap-2 pt-2 sm:justify-start">
      {!isOwnProfile && (
        <>
          <Button
            onClick={() => {
              if (!currentUser) {
                toast.error("Please log in to add friends.", {
                  action: {
                    label: "Log In",
                    onClick: () => {
                      void navigate({ to: "/login" });
                    },
                  },
                });
                return;
              }
              handleFriendAction();
            }}
            variant={friendStatus === "friends" ? "default" : "outline"}
            className="flex cursor-pointer items-center gap-1.5 rounded-lg px-4 text-xs font-semibold transition-all"
          >
            {renderFriendButtonContent()}
          </Button>

          <Button
            onClick={() => {
              if (!currentUser) {
                toast.error("Please log in to follow players.", {
                  action: {
                    label: "Log In",
                    onClick: () => {
                      void navigate({ to: "/login" });
                    },
                  },
                });
                return;
              }
              onToggleFollow();
            }}
            variant={isFollowing ? "outline" : "default"}
            className="cursor-pointer rounded-lg px-4 text-xs font-semibold transition-all"
          >
            {isFollowing ? "Following" : "Follow"}
          </Button>

          <Button
            onClick={() => {
              if (!currentUser) {
                toast.error("Please log in to like profiles.", {
                  action: {
                    label: "Log In",
                    onClick: () => {
                      void navigate({ to: "/login" });
                    },
                  },
                });
                return;
              }
              handleLike();
            }}
            variant="outline"
            className="flex cursor-pointer items-center justify-center rounded-lg px-3 text-xs font-semibold"
            aria-label="Like profile"
          >
            <Heart
              className={`size-4 ${isLiked ? "fill-current text-red-500" : ""}`}
            />
          </Button>

          <Button
            onClick={onOpenDM}
            variant="outline"
            className="flex cursor-pointer items-center gap-1.5 rounded-lg px-4 text-xs font-semibold"
          >
            <MessageSquare className="size-3.5" /> DM
          </Button>

          <Button
            onClick={onOpenChallenge}
            className="bg-brand-yellow hover:bg-brand-yellow/80 flex cursor-pointer items-center gap-1.5 rounded-lg px-4 text-xs font-semibold text-black"
          >
            <Swords className="size-3.5" /> Challenge
          </Button>
        </>
      )}
      {isOwnProfile && (
        <Link to="/u/settings">
          <Button
            variant="outline"
            className="cursor-pointer rounded-lg px-4 text-xs font-semibold"
          >
            Edit Profile
          </Button>
        </Link>
      )}
    </div>
  );
}

function PlayerHeader({
  player,
  location,
  isFollowing,
  onToggleFollow,
  friendStatus,
  setFriendStatus,
  likesCount,
  isLiked,
  handleLike,
  onOpenChallenge,
  onOpenDM,
  isOwnProfile,
  currentUser,
}: PlayerHeaderProps) {
  const handleFriendAction = () => {
    if (friendStatus === "none") {
      setFriendStatus("pending");
      toast.success(`Friend request sent to ${player.name || "Player"}.`);
    } else if (friendStatus === "pending") {
      setFriendStatus("none");
      toast.info("Friend request cancelled.");
    } else {
      setFriendStatus("none");
      toast.info(`Removed ${player.name || "Player"} from friends.`);
    }
  };

  const renderFriendButtonContent = () => {
    if (friendStatus === "friends") {
      return (
        <>
          <UserCheck className="size-3.5" /> Friends
        </>
      );
    }
    if (friendStatus === "pending") {
      return "Request Sent";
    }
    return (
      <>
        <UserPlus className="size-3.5" /> Add Friend
      </>
    );
  };

  return (
    <div className="border-border/50 flex flex-col items-center gap-6 border-b pb-6 sm:flex-row sm:items-start">
      <div className="border-primary/20 bg-muted flex size-24 items-center justify-center overflow-hidden rounded-full border-4 text-3xl font-extrabold shadow-inner sm:size-28">
        {player.image ? (
          <img
            src={player.image}
            alt={player.name || "Player"}
            className="size-full object-cover"
          />
        ) : (
          (player.name || player.username || "P").at(0)
        )}
      </div>
      <div className="min-w-0 flex-1 space-y-3 text-center sm:text-left">
        <div className="flex flex-wrap items-center justify-center gap-3 sm:justify-start">
          <h1 className="text-2xl font-extrabold tracking-tight">
            {player.name || `@${player.username || player.displayUsername}`}
          </h1>
          <span className="bg-primary/10 text-primary rounded-full px-2 py-0.5 text-xs font-bold capitalize">
            {player.skillLevel || "open play"}
          </span>
        </div>
        {player.name && (
          <p className="text-muted-foreground text-sm">
            @{player.username || player.displayUsername}
          </p>
        )}

        <div className="text-muted-foreground flex flex-wrap items-center justify-center gap-4 text-xs sm:justify-start">
          {location && (
            <span className="inline-flex items-center gap-1.5">
              <MapPin className="text-primary size-3.5" /> {location}
            </span>
          )}
          <span className="inline-flex items-center gap-1.5">
            <Star className="text-brand-yellow size-3.5 fill-current" />{" "}
            Self-rated{" "}
            {player.skillLevel
              ? skillLabels[player.skillLevel] || player.skillLevel
              : "open play"}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Heart
              className={`size-3.5 ${isLiked ? "fill-current text-red-500" : "text-muted-foreground"}`}
            />{" "}
            {likesCount} likes
          </span>
        </div>

        {player.bio && (
          <p className="text-foreground/90 max-w-xl text-sm leading-relaxed">
            {player.bio}
          </p>
        )}

        <PlayerHeaderActions
          isOwnProfile={isOwnProfile}
          friendStatus={friendStatus}
          isFollowing={isFollowing}
          isLiked={isLiked}
          handleFriendAction={handleFriendAction}
          renderFriendButtonContent={renderFriendButtonContent}
          onToggleFollow={onToggleFollow}
          handleLike={handleLike}
          onOpenDM={onOpenDM}
          onOpenChallenge={onOpenChallenge}
          currentUser={currentUser}
        />
      </div>
    </div>
  );
}

const getChallengeBadgeClass = (status: string, result?: string) => {
  if (result === "won") {
    return "bg-green-500/15 text-green-400";
  }
  if (result === "lost") {
    return "bg-red-500/15 text-red-400";
  }
  if (status === "accepted") {
    return "bg-green-500/15 text-green-400";
  }
  if (status === "declined") {
    return "bg-red-500/15 text-red-400";
  }
  return "bg-yellow-500/15 text-yellow-400 animate-pulse";
};

const getChallengeBadgeText = (status: string, result?: string) => {
  if (result === "won") {
    return "Won";
  }
  if (result === "lost") {
    return "Lost";
  }
  if (status === "accepted") {
    return "Accepted";
  }
  if (status === "declined") {
    return "Declined";
  }
  return "Upcoming";
};

const getSplitModeText = (splitMode?: string) => {
  if (splitMode === "split_1") {
    return "Challenger pays 100%";
  }
  if (splitMode === "split_2") {
    return "Split 50/50 ($25 each)";
  }
  return "Split 4-ways ($12.50 each)";
};

interface ChallengeModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (challengeData: {
    mode: "singles" | "doubles";
    partner?: string;
    partnerId?: string;
    venue: string;
    venueId?: string;
    courtLabel?: string;
    date: string;
    time: string;
    message: string;
    casted: boolean;
    splitMode: string;
    tipCents: number;
  }) => void;
  playerName: string;
  currentUser: { id: string; name: string } | null;
}

function ChallengeModal({
  isOpen,
  onClose,
  onSubmit,
  playerName,
  currentUser,
}: ChallengeModalProps) {
  const [challengeMode, setChallengeMode] = useState<"singles" | "doubles">(
    "singles"
  );
  const [challengeVenue, setChallengeVenue] = useState("");
  const [challengeDate, setChallengeDate] = useState(() => {
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
    return tomorrow.toISOString().slice(0, 10);
  });
  const [challengeTime, setChallengeTime] = useState("18:00");
  const [courtLabel, setCourtLabel] = useState("Court 1");
  const [tipDollars, setTipDollars] = useState("5");
  const [challengeMsg, setChallengeMsg] = useState("");
  const [requestCasting, setRequestCasting] = useState(false);
  const [castingSplit, setCastingSplit] = useState("split_2");

  const [partnerSearch, setPartnerSearch] = useState("");
  const [selectedPartner, setSelectedPartner] = useState<{
    id: string;
    name: string;
    username: string;
  } | null>(null);

  const { data: playersData } = usePlayers(partnerSearch);
  const searchResults = partnerSearch
    ? (playersData?.players ?? []).filter((p) => p.id !== currentUser?.id)
    : [];

  if (!isOpen) {
    return null;
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (challengeMode === "doubles" && !selectedPartner) {
      toast.error("Please invite a partner to play doubles.");
      return;
    }

    onSubmit({
      casted: requestCasting,
      courtLabel,
      date: challengeDate,
      message: challengeMsg,
      mode: challengeMode,
      partner: selectedPartner?.name,
      partnerId: selectedPartner?.id,
      splitMode: castingSplit,
      time: challengeTime,
      tipCents: requestCasting ? Math.round(Number(tipDollars) * 100) : 0,
      venue: challengeVenue.trim() || "Venue to be confirmed",
      venueId: undefined,
    });

    setChallengeMsg("");
    setRequestCasting(false);
    setSelectedPartner(null);
  };

  return (
    <div className="animate-in fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm duration-200">
      <div className="bg-card border-border animate-in slide-in-from-bottom-4 w-full max-w-md overflow-hidden rounded-xl border shadow-xl duration-300">
        <div className="border-border flex items-center justify-between border-b p-5">
          <h2 className="flex items-center gap-1.5 text-base font-bold">
            <Swords className="text-primary size-4" /> Issue Challenge to{" "}
            {playerName}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="text-muted-foreground hover:text-foreground cursor-pointer transition-colors"
          >
            <XCircle className="size-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="max-h-[65vh] space-y-4 overflow-y-auto p-5">
            <div>
              <span className="text-muted-foreground mb-2 block text-xs font-semibold">
                Match Type
              </span>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setChallengeMode("singles");
                    setSelectedPartner(null);
                  }}
                  className={`flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border p-2.5 text-xs font-semibold transition-all ${
                    challengeMode === "singles"
                      ? "border-primary bg-primary/10 text-primary"
                      : "border-border hover:bg-muted/30 text-muted-foreground"
                  }`}
                >
                  Singles
                </button>
                <button
                  type="button"
                  onClick={() => setChallengeMode("doubles")}
                  className={`flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border p-2.5 text-xs font-semibold transition-all ${
                    challengeMode === "doubles"
                      ? "border-primary bg-primary/10 text-primary"
                      : "border-border hover:bg-muted/30 text-muted-foreground"
                  }`}
                >
                  Doubles
                </button>
              </div>
            </div>

            {challengeMode === "doubles" && (
              <div className="space-y-2">
                <Label htmlFor="partnerInput">Choose Your Partner</Label>
                <Input
                  id="partnerInput"
                  placeholder="Find players..."
                  value={partnerSearch}
                  onChange={(e) => setPartnerSearch(e.target.value)}
                  className="mt-1.5 text-xs"
                />
                {selectedPartner && (
                  <div className="bg-primary/5 border-primary/20 mt-2 flex items-center justify-between rounded-lg border p-2.5 text-xs">
                    <div>
                      <p className="font-semibold">{selectedPartner.name}</p>
                      <p className="text-muted-foreground text-[9px]">
                        @{selectedPartner.username}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedPartner(null)}
                      className="cursor-pointer font-semibold text-red-400 hover:text-red-500"
                    >
                      Remove
                    </button>
                  </div>
                )}
                {!selectedPartner &&
                  partnerSearch &&
                  searchResults.length > 0 && (
                    <div className="border-border bg-card divide-border/50 mt-1 max-h-36 divide-y overflow-y-auto rounded-lg border">
                      {searchResults.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => {
                            setSelectedPartner({
                              id: p.id,
                              name: p.name,
                              username: p.username || p.displayUsername || "",
                            });
                            setPartnerSearch("");
                          }}
                          className="hover:bg-muted/40 flex w-full cursor-pointer items-center justify-between p-2 text-left text-xs"
                        >
                          <span>{p.name}</span>
                          <PlusCircle className="text-primary size-3.5" />
                        </button>
                      ))}
                    </div>
                  )}
              </div>
            )}

            <div className="space-y-1">
              <Label htmlFor="challengeVenueInput">Venue</Label>
              <Input
                id="challengeVenueInput"
                placeholder="Name the venue (optional)"
                value={challengeVenue}
                onChange={(e) => setChallengeVenue(e.target.value)}
                className="mt-1.5 text-xs"
              />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1">
                <Label htmlFor="challengeDateInput">Date</Label>
                <Input
                  id="challengeDateInput"
                  type="date"
                  value={challengeDate}
                  onChange={(e) => setChallengeDate(e.target.value)}
                  required
                  className="mt-1.5 text-xs"
                />
              </div>

              <div className="space-y-1">
                <Label htmlFor="challengeTimeInput">Time</Label>
                <Input
                  id="challengeTimeInput"
                  type="time"
                  value={challengeTime}
                  onChange={(e) => setChallengeTime(e.target.value)}
                  required
                  className="mt-1.5 text-xs"
                />
              </div>
            </div>

            <div className="space-y-1">
              <Label htmlFor="challengeCourtInput">Court number or label</Label>
              <Input
                id="challengeCourtInput"
                onChange={(event) => setCourtLabel(event.target.value)}
                placeholder="Court 4"
                value={courtLabel}
              />
            </div>

            <div className="space-y-1">
              <Label htmlFor="challengeMessageInput">Message</Label>
              <textarea
                id="challengeMessageInput"
                rows={2}
                aria-label="Challenge Message"
                placeholder="E.g. Let's play singles, best of 3 games!"
                value={challengeMsg}
                onChange={(e) => setChallengeMsg(e.target.value)}
                className="bg-card border-border focus:ring-primary text-foreground placeholder:text-muted-foreground mt-1.5 w-full resize-none rounded-md border p-2.5 text-xs leading-normal focus:ring-1 focus:outline-none"
              />
            </div>

            <div className="border-border/50 space-y-3 border-t pt-4">
              <div className="flex items-center justify-between">
                <Label
                  htmlFor="casterCheckbox"
                  className="flex cursor-pointer items-center gap-1"
                >
                  <Video className="size-4 text-red-500" /> Request Caster
                  Recording
                </Label>
                <input
                  id="casterCheckbox"
                  type="checkbox"
                  aria-label="Request Caster Recording"
                  checked={requestCasting}
                  onChange={(e) => setRequestCasting(e.target.checked)}
                  className="border-border bg-card text-primary focus:ring-primary cursor-pointer rounded focus:outline-none"
                />
              </div>

              {requestCasting && (
                <div className="animate-in fade-in space-y-2 duration-200">
                  <span className="text-muted-foreground block text-[11px] font-semibold">
                    Casting Cost Split Setup (Rate: $50)
                  </span>
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2">
                      <input
                        id="split1"
                        type="radio"
                        aria-label="Challenger pays 100%"
                        name="castingSplit"
                        value="split_1"
                        checked={castingSplit === "split_1"}
                        onChange={() => setCastingSplit("split_1")}
                        className="text-primary focus:ring-primary cursor-pointer"
                      />
                      <Label
                        htmlFor="split1"
                        className="text-foreground cursor-pointer text-[11px]"
                      >
                        Challenger pays 100% ($50)
                      </Label>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        id="split2"
                        type="radio"
                        aria-label="Split 50/50 with opponent"
                        name="castingSplit"
                        value="split_2"
                        checked={castingSplit === "split_2"}
                        onChange={() => setCastingSplit("split_2")}
                        className="text-primary focus:ring-primary cursor-pointer"
                      />
                      <Label
                        htmlFor="split2"
                        className="text-foreground cursor-pointer text-[11px]"
                      >
                        Split 50/50 with opponent ($25 each)
                      </Label>
                    </div>
                    {challengeMode === "doubles" && (
                      <div className="flex items-center gap-2">
                        <input
                          id="split4"
                          type="radio"
                          aria-label="Split 4 ways"
                          name="castingSplit"
                          value="split_4"
                          checked={castingSplit === "split_4"}
                          onChange={() => setCastingSplit("split_4")}
                          className="text-primary focus:ring-primary cursor-pointer"
                        />
                        <Label
                          htmlFor="split4"
                          className="text-foreground cursor-pointer text-[11px]"
                        >
                          Split 4 ways ($12.50 each)
                        </Label>
                      </div>
                    )}
                  </div>
                  <div className="space-y-1 pt-2">
                    <Label htmlFor="casterTipInput">Optional caster tip</Label>
                    <Input
                      id="casterTipInput"
                      min="0"
                      onChange={(event) => setTipDollars(event.target.value)}
                      step="1"
                      type="number"
                      value={tipDollars}
                    />
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="border-border flex gap-2 border-t p-5">
            <Button
              type="button"
              variant="outline"
              onClick={onClose}
              className="flex-1 rounded-lg text-xs"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              className="flex-1 cursor-pointer rounded-lg text-xs font-semibold"
            >
              Send Challenge Request
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface DMChatModalProps {
  isOpen: boolean;
  onClose: () => void;
  playerName: string;
  chatLog: { sender: string; text: string; time: string }[];
  dmMessage: string;
  onChangeMessage: (msg: string) => void;
  onSendMessage: (e: React.FormEvent) => void;
}

function DMChatModal({
  isOpen,
  onClose,
  playerName,
  chatLog,
  dmMessage,
  onChangeMessage,
  onSendMessage,
}: DMChatModalProps) {
  if (!isOpen) {
    return null;
  }

  return (
    <div className="animate-in fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm duration-200">
      <div className="bg-card border-border animate-in slide-in-from-bottom-4 flex h-[500px] w-full max-w-md flex-col overflow-hidden rounded-xl border shadow-xl duration-300">
        <div className="border-border flex shrink-0 items-center justify-between border-b p-4">
          <div className="flex items-center gap-2">
            <div className="bg-primary/20 text-primary flex size-8 items-center justify-center rounded-full text-xs font-bold">
              {playerName[0]}
            </div>
            <div>
              <h2 className="text-xs font-bold">{playerName}</h2>
              <p className="text-[10px] text-green-400">Online</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-muted-foreground hover:text-foreground cursor-pointer transition-colors"
          >
            <XCircle className="size-5" />
          </button>
        </div>

        <div className="bg-muted/10 flex-1 space-y-3.5 overflow-y-auto p-4">
          {chatLog.map((chat, idx) => (
            <div
              key={idx}
              className={`flex max-w-[80%] flex-col ${chat.sender === "me" ? "ml-auto items-end" : "mr-auto items-start"}`}
            >
              <div
                className={`rounded-2xl p-3 text-xs ${
                  chat.sender === "me"
                    ? "bg-primary text-primary-foreground rounded-tr-none"
                    : "bg-muted text-foreground rounded-tl-none"
                }`}
              >
                {chat.text}
              </div>
              <span className="text-muted-foreground mt-1 px-1 text-[9px]">
                {chat.time}
              </span>
            </div>
          ))}
        </div>

        <form
          onSubmit={onSendMessage}
          className="border-border flex shrink-0 gap-2 border-t p-3"
        >
          <Input
            aria-label="Message text"
            placeholder="Type a message..."
            value={dmMessage}
            onChange={(e) => onChangeMessage(e.target.value)}
            className="text-xs"
          />
          <Button
            type="submit"
            className="cursor-pointer rounded-lg px-4 text-xs font-semibold"
          >
            Send
          </Button>
        </form>
      </div>
    </div>
  );
}

function useDMChat() {
  const [dmMessage, setDmMessage] = useState("");
  const [chatLog, setChatLog] = useState<
    { sender: string; text: string; time: string }[]
  >([
    {
      sender: "player",
      text: "Hey! Down to play some pickleball this weekend?",
      time: "Yesterday",
    },
  ]);

  const handleSendDM = (e: React.FormEvent) => {
    e.preventDefault();
    const message = dmMessage.trim();
    if (!message) {
      return;
    }

    setChatLog((prev) => [
      ...prev,
      { sender: "me", text: message, time: "Just now" },
    ]);
    setDmMessage("");

    setTimeout(() => {
      setChatLog((prev) => [
        ...prev,
        {
          sender: "player",
          text: "Sounds awesome, let's look at the matches or send a challenge request!",
          time: "Just now",
        },
      ]);
    }, 1000);
  };

  return { chatLog, dmMessage, handleSendDM, setDmMessage };
}

function useProfileActions() {
  const [friendStatus, setFriendStatus] = useState<
    "none" | "pending" | "friends"
  >("none");

  return {
    friendStatus,
    setFriendStatus,
  };
}

function buildFeedItems(
  videos: VideoCardData[],
  photosList: PhotoPost[],
  challenges: Challenge[],
  posts: SocialPost[]
): FeedItem[] {
  const items: FeedItem[] = [];

  for (const vid of videos) {
    items.push({ data: vid, id: `video-${vid.id}`, type: "video" });
  }

  for (const photo of photosList) {
    items.push({ data: photo, id: `photo-${photo.id}`, type: "photo" });
  }

  for (const ch of challenges) {
    if (ch.videoUrl) {
      items.push({ data: ch, id: `challenge-${ch.id}`, type: "challenge" });
    }
  }

  for (const post of posts) {
    items.push({ data: post, id: `post-${post.id}`, type: "post" });
  }

  return items;
}

function ProfileTabs({
  activeTab,
  onTabChange,
}: {
  activeTab: "all" | "videos" | "clips" | "photos" | "challenges";
  onTabChange: (
    tab: "all" | "videos" | "clips" | "photos" | "challenges"
  ) => void;
}) {
  const tabs: {
    icon: React.ReactNode;
    label: string;
    value: "all" | "videos" | "clips" | "photos" | "challenges";
  }[] = [
    { icon: <Grid3X3 className="size-4" />, label: "All", value: "all" },
    { icon: <Video className="size-4" />, label: "Matches", value: "videos" },
    { icon: <Scissors className="size-4" />, label: "Clips", value: "clips" },
    { icon: <Camera className="size-4" />, label: "Photos", value: "photos" },
    {
      icon: <Video className="size-4" />,
      label: "Match Videos",
      value: "challenges",
    },
  ];

  return (
    <div className="border-border flex justify-center gap-6 border-b">
      {tabs.map((tab) => (
        <button
          type="button"
          key={tab.value}
          onClick={() => onTabChange(tab.value)}
          className={`flex cursor-pointer items-center gap-1.5 border-b-2 pb-3 text-xs font-bold tracking-wider uppercase transition-all sm:text-sm ${
            activeTab === tab.value
              ? "border-primary text-primary"
              : "text-muted-foreground hover:text-foreground border-transparent"
          }`}
        >
          {tab.icon} {tab.label}
        </button>
      ))}
    </div>
  );
}

function getFeedItemsForTab(
  activeTab: "all" | "videos" | "clips" | "photos" | "challenges",
  allFeedItems: FeedItem[]
): FeedItem[] {
  switch (activeTab) {
    case "all": {
      return allFeedItems;
    }
    case "videos": {
      return allFeedItems.filter(
        (item) =>
          item.type === "video" &&
          (item.data as VideoCardData).mediaType !== "short"
      );
    }
    case "clips": {
      return allFeedItems.filter(
        (item) =>
          item.type === "video" &&
          (item.data as VideoCardData).mediaType === "short"
      );
    }
    case "photos": {
      return allFeedItems.filter((item) => item.type === "photo");
    }
    case "challenges": {
      return allFeedItems.filter((item) => item.type === "challenge");
    }
    default: {
      return [];
    }
  }
}

function useModals() {
  const [showChallengeModal, setShowChallengeModal] = useState(false);
  const [showDMModal, setShowDMModal] = useState(false);

  return {
    setShowChallengeModal,
    setShowDMModal,
    showChallengeModal,
    showDMModal,
  };
}

function useFeedDetailModal() {
  const [selectedFeedItem, setSelectedFeedItem] = useState<
    (FeedItem & { index: number }) | null
  >(null);
  const [feedItems, setFeedItems] = useState<FeedItem[]>([]);

  return {
    feedItems,
    selectedFeedItem,
    setFeedItems,
    setSelectedFeedItem,
  };
}

interface RawPlayer {
  id: string;
  name: string | null;
  username?: string | null;
  displayUsername?: string | null;
  image?: string | null;
  skillLevel?: string | null;
  bio?: string | null;
  homeCity?: string | null;
  homeState?: string | null;
  onboardingStatus?: string | null;
}

interface RawStats {
  followersCount?: number;
  isFollowing?: boolean;
  isLiked?: boolean;
  likesCount?: number;
  losses?: number;
  matchCount?: number;
  wins?: number;
}

interface RawPhoto {
  id: string;
  description?: string | null;
  title?: string | null;
  thumbnailUrl?: string | null;
  r2Key?: string | null;
}

interface RawChallenge {
  casted?: boolean | null;
  challengedName?: string | null;
  challengerName?: string | null;
  scheduledAt?: string | null;
  id: string;
  message?: string | null;
  matchMode?: string | null;
  partnerName?: string | null;
  result?: string | null;
  castingSplitMode?: string | null;
  status?: string | null;
  venueName?: string | null;
  videoUrl?: string | null;
}

interface RawPost {
  id: string;
  content?: string | null;
  createdAt?: string | null;
}

function transformProfileData(
  player: RawPlayer,
  videos: VideoCardData[],
  photos: RawPhoto[],
  apiChallenges: RawChallenge[],
  apiPosts: RawPost[]
) {
  const location = [player.homeCity, player.homeState]
    .filter(Boolean)
    .join(", ");

  const photosList = photos.map((photo) => ({
    caption: photo.description || photo.title || "",
    comments: [] as { author: string; text: string; time: string }[],
    id: photo.id,
    likes: 0,
    url: photo.thumbnailUrl || photo.r2Key || "",
  }));

  const challenges: Challenge[] = apiChallenges.map((ch) => ({
    casted: ch.casted || false,
    challenged: ch.challengedName || "Unknown",
    challenger: ch.challengerName || "Unknown",
    date: ch.scheduledAt
      ? new Date(ch.scheduledAt).toISOString().split("T")[0]
      : "",
    id: ch.id,
    message: ch.message || "",
    mode: ch.matchMode || "singles",
    partner: ch.partnerName || "",
    result:
      ch.result === "draw" || ch.result === "lost" || ch.result === "won"
        ? ch.result
        : "upcoming",
    splitMode: ch.castingSplitMode || "",
    status: ch.status || "issued",
    time: ch.scheduledAt
      ? new Date(ch.scheduledAt).toISOString().split("T")[1].slice(0, 5)
      : "",
    venue: ch.venueName || "Unknown Venue",
    videoUrl: ch.videoUrl || "",
  }));

  const posts = apiPosts.map((post) => ({
    author: player.name || "",
    avatar: player.name?.[0] || "",
    comments: [] as { author: string; text: string; time: string }[],
    content: post.content || "",
    id: post.id,
    liked: false,
    likes: 0,
    time: post.createdAt ? new Date(post.createdAt).toISOString() : "",
  }));

  const allFeedItems = buildFeedItems(videos, photosList, challenges, posts);

  return {
    allFeedItems,
    challenges,
    location,
    photosList,
    posts,
  };
}

interface ProfileTabContentProps {
  activeTab: string;
  player: RawPlayer;
  tabItems: FeedItem[];
  setFeedItems: (items: FeedItem[]) => void;
  setSelectedFeedItem: (item: (FeedItem & { index: number }) | null) => void;
}

function ProfileTabContent({
  activeTab,
  player,
  tabItems,
  setFeedItems,
  setSelectedFeedItem,
}: ProfileTabContentProps) {
  if (tabItems.length > 0) {
    return (
      <ProfileGrid
        items={tabItems}
        onItemClick={(item, index) => {
          setFeedItems(tabItems);
          setSelectedFeedItem({ ...item, index } as FeedItem & {
            index: number;
          });
        }}
      />
    );
  }
  return (
    <EmptyState
      message={
        activeTab === "challenges"
          ? `@${player.username || "player"} does not have recorded challenge match videos yet.`
          : `@${player.username || "player"} hasn't posted anything here yet.`
      }
      title="No content yet"
    />
  );
}

export const Route = createFileRoute("/players/$username")({
  beforeLoad: async () => {
    const session = await authClient.getSession().catch(() => null);
    if (!session?.data) {
      throw redirect({
        to: "/login",
      });
    }
  },
  component: PlayerProfilePage,
});

// eslint-disable-next-line complexity
function PlayerProfilePage() {
  const { username: rawUsername } = useParams({ from: "/players/$username" });
  const username = rawUsername.startsWith("@")
    ? rawUsername.slice(1)
    : rawUsername;
  const [activeTab, setActiveTab] = useState<
    "all" | "videos" | "clips" | "photos" | "challenges"
  >("all");

  const { friendStatus, setFriendStatus } = useProfileActions();

  const {
    setShowChallengeModal,
    setShowDMModal,
    showChallengeModal,
    showDMModal,
  } = useModals();

  const { chatLog, dmMessage, handleSendDM, setDmMessage } = useDMChat();

  const { feedItems, selectedFeedItem, setFeedItems, setSelectedFeedItem } =
    useFeedDetailModal();

  const { data: sessionData } = authClient.useSession();
  const currentUser = sessionData?.user;

  const {
    data,
    isLoading,
    error: queryError,
  } = useQuery({
    queryFn: async () => {
      try {
        const res = await apiClient.api.v1.players[":username"].$get({
          param: { username },
        });
        if (!res.ok) {
          throw new Error("Failed to fetch player");
        }
        return await res.json();
      } catch (error) {
        if (!demoEnabled) {
          throw error;
        }
        const demoPlayer = demoPlayers.find(
          (p) => p.username === username || p.displayUsername === username
        );
        if (demoPlayer) {
          return {
            challenges: [],
            photos: [],
            player: {
              ...demoPlayer,
              displayUsername:
                demoPlayer.displayUsername ?? demoPlayer.username,
            },
            posts: [],
            stats: {
              followersCount: 0,
              losses: 0,
              matchCount: 0,
              wins: 0,
            },
            videos: [],
          };
        }
        throw error;
      }
    },
    queryKey: ["player", username],
  });

  const isOwnProfile =
    currentUser?.id === username ||
    (currentUser?.username &&
      currentUser.username.toLowerCase() === username.toLowerCase()) ||
    (data?.player?.id && currentUser?.id === data.player.id);

  const playerId = data?.player?.id;
  const followStatusQuery = useFollowStatus(playerId);
  const toggleFollowMutation = useToggleFollow(playerId);
  const profileLikeMutation = useToggleProfileLike(username);
  const isFollowing = followStatusQuery.data?.following ?? false;
  const handleToggleFollow = () => {
    if (!playerId) {
      return;
    }
    toggleFollowMutation.mutate(!isFollowing, {
      onError: () => toast.error("Could not update this follow. Try again."),
      onSuccess: () => {
        toast.success(
          isFollowing
            ? `Unfollowed ${data?.player?.name || "player"}.`
            : `Followed ${data?.player?.name || "player"}!`
        );
      },
    });
  };

  if (isLoading) {
    return (
      <div className="mx-auto max-w-4xl animate-pulse space-y-6 px-4 py-8">
        <div className="border-border/50 flex items-center gap-6 border-b pb-6">
          <div className="bg-muted size-20 rounded-full sm:size-24" />
          <div className="flex-1 space-y-3">
            <div className="bg-muted h-6 w-48 rounded" />
            <div className="bg-muted h-4 w-32 rounded" />
          </div>
        </div>
        <div className="grid gap-6 md:grid-cols-3">
          <div className="bg-muted h-28 rounded-xl" />
          <div className="bg-muted h-28 rounded-xl" />
          <div className="bg-muted h-28 rounded-xl" />
        </div>
      </div>
    );
  }

  if (queryError || !data?.player) {
    return (
      <div className="mx-auto max-w-4xl space-y-4 px-4 py-12 text-center">
        <h2 className="text-destructive text-2xl font-bold">
          Profile not found
        </h2>
        <p className="text-muted-foreground text-sm">
          The player username &quot;@{username}&quot; does not exist or has not
          completed onboarding.
        </p>
        <Link to="/players">
          <Button variant="outline" className="mt-4 rounded-lg text-xs">
            Back to Players
          </Button>
        </Link>
      </div>
    );
  }

  const {
    player,
    videos = [],
    photos = [],
    challenges: apiChallenges = [],
    posts: apiPosts = [],
    stats,
  } = data;
  const profileStats = (stats ?? {}) as RawStats;
  const handleLike = () => {
    if (isOwnProfile) {
      toast.info("You cannot like your own profile.");
      return;
    }
    const nextLiked = !(profileStats.isLiked ?? false);
    profileLikeMutation.mutate(nextLiked, {
      onError: () => toast.error("Could not update this like. Try again."),
      onSuccess: () => {
        toast.success(
          nextLiked
            ? `Liked ${player.name || "player"}'s profile.`
            : `Removed your like from ${player.name || "player"}'s profile.`
        );
      },
    });
  };
  const { location, allFeedItems } = transformProfileData(
    player,
    videos,
    photos,
    apiChallenges,
    apiPosts
  );

  const handleSendChallenge = async (challengeData: {
    mode: "singles" | "doubles";
    partner?: string;
    partnerId?: string;
    venue: string;
    venueId?: string;
    courtLabel?: string;
    date: string;
    time: string;
    message: string;
    casted: boolean;
    splitMode: string;
    tipCents: number;
  }) => {
    if (currentUser?.id === player.id) {
      toast.error("You cannot challenge yourself.");
      setShowChallengeModal(false);
      return;
    }
    const splitModeMap: Record<
      string,
      "challenger" | "challenged" | "split_evenly"
    > = {
      split_1: "challenger",
      split_2: "split_evenly",
      split_4: "split_evenly",
    };
    try {
      await readApiJson(
        apiClient.api.v1.challenges.$post({
          json: {
            castingSplitMode:
              splitModeMap[challengeData.splitMode] ?? "challenger",
            challengedUserId: player.id,
            courtLabel: challengeData.courtLabel,
            isCasted: challengeData.casted,
            matchMode: challengeData.mode,
            message: challengeData.message || undefined,
            partnerUserId: challengeData.partnerId,
            scheduledAt: new Date(
              `${challengeData.date}T${challengeData.time}`
            ).toISOString(),
            tipCents: challengeData.tipCents,
            venueId: challengeData.venueId,
            venueLabel: challengeData.venue,
          },
        })
      );
      setShowChallengeModal(false);
      toast.success(`Challenge successfully issued to ${player.name}!`);
    } catch {
      toast.error("Could not issue that challenge.");
    }
  };

  const tabItems = getFeedItemsForTab(activeTab, allFeedItems);

  return (
    <div className="animate-in fade-in mx-auto max-w-4xl space-y-8 px-4 py-6 duration-300">
      {"onboardingStatus" in player &&
        player.onboardingStatus === "pending" && (
          <div className="animate-in slide-in-from-top-4 flex items-center gap-3 rounded-xl border border-amber-500/20 bg-amber-500/10 p-4 text-sm text-amber-800 duration-300 dark:text-amber-300">
            <div className="rounded-full bg-amber-500/20 p-1.5 text-amber-600 dark:text-amber-400">
              <Info className="size-4" />
            </div>
            <div>
              <p className="text-xs font-semibold sm:text-sm">
                Onboarding Setup Pending
              </p>
              <p className="text-muted-foreground mt-0.5 text-[10px] sm:text-xs">
                This player hasn&apos;t completed their onboarding yet. Some
                stats or records might not be fully configured.
              </p>
            </div>
          </div>
        )}
      <PlayerHeader
        player={player}
        location={location}
        isFollowing={isFollowing}
        onToggleFollow={handleToggleFollow}
        friendStatus={friendStatus}
        setFriendStatus={setFriendStatus}
        likesCount={profileStats.likesCount ?? 0}
        isLiked={profileStats.isLiked ?? false}
        handleLike={handleLike}
        onOpenChallenge={() => {
          if (!currentUser) {
            toast.error("Please log in to challenge this player.");
            return;
          }
          if (isOwnProfile) {
            toast.error("You cannot challenge yourself.");
            return;
          }
          setShowChallengeModal(true);
        }}
        onOpenDM={() => {
          if (!currentUser) {
            toast.error("Please log in to message this player.");
            return;
          }
          setShowDMModal(true);
        }}
        isOwnProfile={Boolean(isOwnProfile)}
        currentUser={currentUser}
      />

      <div className="-mt-4 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 sm:justify-start">
        <p className="text-sm">
          <span className="text-base font-bold">{videos.length}</span>{" "}
          <span className="text-muted-foreground">videos</span>
        </p>
        <p className="text-sm">
          <span className="text-base font-bold">
            {profileStats.followersCount ?? 0}
          </span>{" "}
          <span className="text-muted-foreground">followers</span>
        </p>
        <p className="text-sm">
          <span className="text-base font-bold">
            {profileStats.matchCount ?? 0}
          </span>{" "}
          <span className="text-muted-foreground">matches</span>
        </p>
        <span className="bg-primary/10 text-primary inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold">
          <Trophy className="size-3.5" />
          {profileStats.wins ?? 0}-{profileStats.losses ?? 0}
        </span>
      </div>

      <ProfileTabs activeTab={activeTab} onTabChange={setActiveTab} />

      <div className="pt-2">
        <ProfileTabContent
          activeTab={activeTab}
          player={player}
          tabItems={tabItems}
          setFeedItems={setFeedItems}
          setSelectedFeedItem={setSelectedFeedItem}
        />
      </div>

      <ChallengeModal
        isOpen={showChallengeModal}
        onClose={() => setShowChallengeModal(false)}
        onSubmit={handleSendChallenge}
        playerName={player.name}
        currentUser={currentUser || null}
      />

      <DMChatModal
        isOpen={showDMModal}
        onClose={() => setShowDMModal(false)}
        playerName={player.name}
        chatLog={chatLog}
        dmMessage={dmMessage}
        onChangeMessage={setDmMessage}
        onSendMessage={handleSendDM}
      />

      {/* Feed Detail Modal (Instagram-style) */}
      {selectedFeedItem && (
        <FeedDetailModal
          item={selectedFeedItem}
          items={feedItems}
          onClose={() => setSelectedFeedItem(null)}
          onNavigate={(index) => {
            setSelectedFeedItem({ ...feedItems[index], index });
          }}
          player={player}
        />
      )}
    </div>
  );
}

interface ProfileGridProps {
  items: FeedItem[];
  onItemClick: (item: FeedItem, index: number) => void;
}

function ProfileGrid({ items, onItemClick }: ProfileGridProps) {
  return (
    <div className="animate-in fade-in grid grid-cols-3 gap-1 duration-300 md:gap-3">
      {items.map((item, index) => (
        <button
          key={item.id}
          type="button"
          onClick={() => onItemClick(item, index)}
          className="border-border/40 group/photo bg-muted relative aspect-square h-full w-full cursor-pointer overflow-hidden rounded-lg border border-none p-0 text-left shadow-sm"
        >
          <GridItemContent item={item} />
          <div className="absolute inset-0 flex items-center justify-center gap-2 bg-black/0 text-xs font-bold text-white opacity-0 transition-all group-hover/photo:bg-black/50 group-hover/photo:opacity-100 sm:gap-6 sm:text-sm">
            <GridItemOverlay item={item} />
          </div>
        </button>
      ))}
    </div>
  );
}

const getVideoThumbnail = (video: VideoCardData): string | null =>
  video.thumbnailUrl ??
  (video.muxPlaybackId
    ? `https://image.mux.com/${encodeURIComponent(video.muxPlaybackId)}/thumbnail.webp?time=1`
    : null);

function GridItemContent({ item }: { item: FeedItem }) {
  switch (item.type) {
    case "video": {
      const video = item.data as VideoCardData;
      const thumbnail = getVideoThumbnail(video);
      if (thumbnail) {
        return (
          <img
            alt={video.title}
            className="size-full object-cover transition-transform duration-300 group-hover/photo:scale-105"
            loading="lazy"
            src={thumbnail}
          />
        );
      }
      return (
        <div className="bg-muted flex size-full items-center justify-center">
          <Video className="text-muted-foreground size-8" />
        </div>
      );
    }
    case "photo": {
      const photo = item.data as PhotoPost;
      return (
        <img
          src={photo.url}
          alt={photo.caption}
          className="size-full object-cover transition-transform duration-300 group-hover/photo:scale-105"
        />
      );
    }
    case "challenge": {
      const challenge = item.data as Challenge;
      if (challenge.videoUrl) {
        return (
          <div className="bg-muted flex size-full items-center justify-center">
            <Video className="text-muted-foreground size-8" />
          </div>
        );
      }
      return (
        <div className="bg-muted flex size-full flex-col items-center justify-center p-2">
          <div className="mb-1 flex items-center gap-2">
            <div className="bg-primary/20 flex size-6 items-center justify-center rounded-full text-[10px] font-bold">
              {challenge.challenger[0]}
            </div>
            <span className="text-muted-foreground text-[10px]">vs</span>
            <div className="bg-primary/20 flex size-6 items-center justify-center rounded-full text-[10px] font-bold">
              {challenge.challenged[0]}
            </div>
          </div>
          <span className="text-muted-foreground w-full truncate text-center text-[9px]">
            {challenge.venue}
          </span>
        </div>
      );
    }
    case "post": {
      const post = item.data as SocialPost;
      return (
        <div className="bg-muted flex size-full flex-col items-center justify-center p-3">
          <MessageSquare className="text-muted-foreground mb-1 size-6" />
          <p className="text-muted-foreground line-clamp-2 text-center text-[9px]">
            {post.content}
          </p>
        </div>
      );
    }
    default: {
      return null;
    }
  }
}

function GridItemOverlay({ item }: { item: FeedItem }) {
  switch (item.type) {
    case "video": {
      const video = item.data as VideoCardData;
      return (
        <span className="flex items-center gap-1.5">
          <Video className="size-4 fill-current" /> {video.title}
        </span>
      );
    }
    case "photo": {
      const photo = item.data as PhotoPost;
      return (
        <>
          <span className="flex items-center gap-1.5">
            <Heart className="size-4 fill-current text-red-500" /> {photo.likes}
          </span>
          <span className="flex items-center gap-1.5">
            <MessageSquare className="size-4 fill-current text-sky-400" />{" "}
            {photo.comments.length}
          </span>
        </>
      );
    }
    case "challenge": {
      const challenge = item.data as Challenge;
      return (
        <span className="flex items-center gap-1.5">
          <Swords className="size-4 fill-current" /> {challenge.mode}
        </span>
      );
    }
    case "post": {
      const post = item.data as SocialPost;
      return (
        <span className="flex items-center gap-1.5">
          <ThumbsUp className="size-4 fill-current" /> {post.likes}
        </span>
      );
    }
    default: {
      return null;
    }
  }
}

interface FeedDetailModalProps {
  item: FeedItem & { index: number };
  items: FeedItem[];
  onClose: () => void;
  onNavigate: (index: number) => void;
  player: {
    name: string | null;
    image?: string | null;
    username?: string | null;
    displayUsername?: string | null;
  };
}

function FeedDetailModal({
  item,
  items,
  onClose,
  onNavigate,
  player,
}: FeedDetailModalProps) {
  const currentIndex = item.index;
  const hasPrevious = currentIndex > 0;
  const hasNext = currentIndex < items.length - 1;

  const handlePrevious = () => {
    if (hasPrevious) {
      onNavigate(currentIndex - 1);
    }
  };

  const handleNext = () => {
    if (hasNext) {
      onNavigate(currentIndex + 1);
    }
  };

  return (
    <div className="animate-in fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/90 backdrop-blur-sm duration-200">
      {/* Navigation Arrows */}
      {hasPrevious && (
        <button
          type="button"
          onClick={handlePrevious}
          className="absolute top-1/2 left-4 z-20 -translate-y-1/2 cursor-pointer rounded-full bg-black/60 p-2 text-white transition-colors hover:bg-black/80"
          aria-label="Previous item"
        >
          <ChevronLeft className="size-6" />
        </button>
      )}
      {hasNext && (
        <button
          type="button"
          onClick={handleNext}
          className="absolute top-1/2 right-4 z-20 -translate-y-1/2 cursor-pointer rounded-full bg-black/60 p-2 text-white transition-colors hover:bg-black/80"
          aria-label="Next item"
        >
          <ChevronRight className="size-6" />
        </button>
      )}

      {/* Close Button */}
      <button
        type="button"
        onClick={onClose}
        className="absolute top-4 right-4 z-20 cursor-pointer rounded-full bg-black/60 p-2 text-white transition-colors hover:bg-black/80"
        aria-label="Close"
      >
        <XCircle className="size-6" />
      </button>

      {/* Back Button */}
      <button
        type="button"
        onClick={onClose}
        className="absolute top-4 left-4 z-20 flex cursor-pointer items-center gap-2 rounded-full bg-black/60 p-2 text-white transition-colors hover:bg-black/80"
      >
        <ArrowLeft className="size-5" />
        <span className="text-xs font-semibold">Back to Grid</span>
      </button>

      {/* Content */}
      <div className="bg-card border-border animate-in scale-in flex h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border duration-300 md:grid md:grid-cols-2">
        {/* Left: Content */}
        <div className="border-border/40 relative flex flex-1 items-center justify-center overflow-hidden border-b bg-black md:border-r md:border-b-0">
          <FeedDetailContent item={item} />
        </div>

        {/* Right: Details */}
        <div className="bg-card flex h-full min-h-0 flex-1 flex-col overflow-hidden">
          {/* Header */}
          <div className="border-border/40 bg-card flex shrink-0 items-center gap-3 border-b p-4">
            <div className="border-primary/20 bg-muted flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-full border text-sm font-bold">
              {player.image ? (
                <img
                  src={player.image}
                  alt={player.name || "Player"}
                  className="size-full object-cover"
                />
              ) : (
                (player.name || player.username || "P").at(0)
              )}
            </div>
            <div className="min-w-0 flex-1">
              <h4 className="text-foreground truncate text-sm font-extrabold">
                {player.name || `@${player.username || player.displayUsername}`}
              </h4>
              <p className="text-muted-foreground truncate text-[10px]">
                @{player.username || "player"}
              </p>
            </div>
          </div>

          {/* Scrollable Content */}
          <div className="flex-1 space-y-4 overflow-y-auto p-4 text-xs">
            <FeedDetailInfo item={item} />
          </div>

          {/* Footer: Navigation dots */}
          <div className="border-border/40 bg-card shrink-0 border-t p-3">
            <div className="flex items-center justify-center gap-1.5">
              {items.map((_, index) => (
                <button
                  type="button"
                  key={index}
                  onClick={() => onNavigate(index)}
                  className={`size-2 cursor-pointer rounded-full transition-all ${
                    index === currentIndex
                      ? "bg-primary w-4"
                      : "bg-muted-foreground/30 hover:bg-muted-foreground/50"
                  }`}
                  aria-label={`Go to item ${index + 1}`}
                />
              ))}
            </div>
            <p className="text-muted-foreground mt-2 text-center text-[10px]">
              {currentIndex + 1} of {items.length}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

function FeedDetailContent({ item }: { item: FeedItem }) {
  switch (item.type) {
    case "video": {
      const video = item.data as VideoCardData;
      const aspectRatio = video.mediaType === "short" ? "9 / 16" : "16 / 9";
      if (video.playbackUrl) {
        return (
          <div className="flex size-full items-center justify-center bg-black">
            <video
              aria-label={video.title}
              className="size-full object-contain"
              controls
              playsInline
              poster={getVideoThumbnail(video) ?? undefined}
              preload="metadata"
              src={video.playbackUrl}
              style={{ aspectRatio, maxHeight: "100%", maxWidth: "100%" }}
            >
              <track kind="captions" />
            </video>
          </div>
        );
      }
      return video.muxPlaybackId ? (
        <div className="flex size-full items-center justify-center bg-black">
          <MuxPlayer
            className="size-full"
            playbackId={video.muxPlaybackId}
            style={{
              aspectRatio,
              maxHeight: "100%",
              maxWidth: "100%",
            }}
          />
        </div>
      ) : (
        <div className="flex size-full items-center justify-center">
          <Video className="text-muted-foreground size-16" />
        </div>
      );
    }
    case "photo": {
      const photo = item.data as PhotoPost;
      return (
        <img
          src={photo.url}
          alt={photo.caption}
          className="size-full object-contain"
        />
      );
    }
    case "challenge": {
      const challenge = item.data as Challenge;
      if (challenge.videoUrl) {
        return (
          <div className="flex size-full items-center justify-center">
            <Video className="text-muted-foreground size-16" />
          </div>
        );
      }
      return (
        <div className="flex size-full flex-col items-center justify-center p-6 text-white">
          <div className="mb-4 flex items-center gap-4">
            <div className="bg-primary/30 border-primary flex size-16 items-center justify-center rounded-full border-2 text-2xl font-bold">
              {challenge.challenger[0]}
            </div>
            <span className="text-muted-foreground text-xl font-bold">vs</span>
            <div className="bg-primary/30 border-primary flex size-16 items-center justify-center rounded-full border-2 text-2xl font-bold">
              {challenge.challenged[0]}
            </div>
          </div>
          <h3 className="text-center text-lg font-bold">
            {challenge.challenger} vs {challenge.challenged}
          </h3>
          <p className="text-muted-foreground mt-1 text-sm">
            {challenge.mode} at {challenge.venue}
          </p>
          <span
            className={`mt-3 rounded-full px-3 py-1 text-xs font-bold capitalize ${getChallengeBadgeClass(challenge.status, challenge.result)}`}
          >
            {getChallengeBadgeText(challenge.status, challenge.result)}
          </span>
        </div>
      );
    }
    case "post": {
      const post = item.data as SocialPost;
      return (
        <div className="flex size-full flex-col items-center justify-center p-6 text-white">
          <MessageSquare className="text-muted-foreground mb-3 size-12" />
          <p className="max-w-md text-center text-sm">{post.content}</p>
        </div>
      );
    }
    default: {
      return null;
    }
  }
}

function FeedDetailInfo({ item }: { item: FeedItem }) {
  switch (item.type) {
    case "video": {
      const video = item.data as VideoCardData;
      return (
        <div className="space-y-3">
          <h3 className="text-sm font-bold">{video.title}</h3>
          <p className="text-muted-foreground">Video content details...</p>
        </div>
      );
    }
    case "photo": {
      const photo = item.data as PhotoPost;
      return (
        <div className="space-y-3">
          <p className="text-foreground">{photo.caption}</p>
          <div className="flex items-center gap-4 text-xs font-bold">
            <span className="flex items-center gap-1.5 text-red-500">
              <Heart className="size-4 fill-current" /> {photo.likes} Likes
            </span>
            <span className="text-muted-foreground flex items-center gap-1.5">
              <MessageSquare className="size-4" /> {photo.comments.length}{" "}
              Comments
            </span>
          </div>
          {photo.comments.length > 0 && (
            <div className="border-border/20 space-y-2 border-t pt-2">
              {photo.comments.map((comment, index) => (
                <div key={index} className="flex gap-2">
                  <div className="bg-primary/25 flex size-6 shrink-0 items-center justify-center rounded-full text-[10px] font-bold">
                    {comment.author[0]}
                  </div>
                  <div>
                    <span className="text-[11px] font-bold">
                      {comment.author}
                    </span>
                    <p className="text-muted-foreground">{comment.text}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      );
    }
    case "challenge": {
      const challenge = item.data as Challenge;
      return (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <span className="bg-primary/10 text-primary rounded px-2 py-0.5 text-[10px] font-bold tracking-wider uppercase">
              {challenge.mode}
            </span>
            <span
              className={`rounded px-2 py-0.5 text-xs font-bold capitalize ${getChallengeBadgeClass(challenge.status, challenge.result)}`}
            >
              {getChallengeBadgeText(challenge.status, challenge.result)}
            </span>
          </div>

          <h4 className="text-sm font-extrabold">
            {challenge.challenger} challenged {challenge.challenged}
          </h4>

          <div className="text-muted-foreground grid grid-cols-2 gap-3">
            <div className="flex items-center gap-1.5">
              <Calendar className="text-primary size-3.5" /> {challenge.date}
            </div>
            <div className="flex items-center gap-1.5">
              <Clock className="text-primary size-3.5" /> {challenge.time}
            </div>
            <div className="col-span-2 flex items-center gap-1.5">
              <MapPin className="text-primary size-3.5" /> {challenge.venue}
            </div>
          </div>

          {challenge.message && (
            <div className="bg-muted/40 text-foreground border-border/30 rounded-lg border p-2.5 text-[11px] leading-normal">
              &quot;{challenge.message}&quot;
            </div>
          )}

          {challenge.casted && (
            <div className="flex items-center justify-between rounded-lg border border-red-500/20 bg-red-500/5 p-2.5 text-[11px] font-medium text-red-400">
              <span className="flex items-center gap-1">
                <Video className="size-3.5" /> Recording Requested
              </span>
              <span>{getSplitModeText(challenge.splitMode)}</span>
            </div>
          )}

          {challenge.result === "won" && (
            <div className="flex items-center gap-2 text-green-400">
              <Trophy className="size-4" />
              <span className="text-xs font-bold">Victory</span>
            </div>
          )}
          {challenge.result === "lost" && (
            <div className="flex items-center gap-2 text-red-400">
              <XCircle className="size-4" />
              <span className="text-xs font-bold">Defeat</span>
            </div>
          )}
        </div>
      );
    }
    case "post": {
      const post = item.data as SocialPost;
      return (
        <div className="space-y-3">
          <p className="text-foreground leading-relaxed">{post.content}</p>
          <div className="flex items-center gap-4 text-xs font-bold">
            <span className="text-primary flex items-center gap-1.5">
              <ThumbsUp className="size-4 fill-current" /> {post.likes} Likes
            </span>
          </div>
          {post.comments.length > 0 && (
            <div className="border-border/20 space-y-2 border-t pt-2">
              {post.comments.map((comment, index) => (
                <div key={index} className="flex gap-2">
                  <div className="bg-primary/25 flex size-6 shrink-0 items-center justify-center rounded-full text-[10px] font-bold">
                    {comment.author[0]}
                  </div>
                  <div>
                    <span className="text-[11px] font-bold">
                      {comment.author}
                    </span>
                    <p className="text-muted-foreground">{comment.text}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      );
    }
    default: {
      return null;
    }
  }
}
