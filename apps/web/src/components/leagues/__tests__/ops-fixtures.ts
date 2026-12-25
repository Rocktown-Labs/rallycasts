import type {
  DeskParticipant,
  LeagueSession,
  LeagueTeam,
  PlayerCheckInDetail,
  RosterMember,
} from "@/lib/hooks/use-league-operations";
import type { ManagedLeagueDetail } from "@/lib/hooks/use-leagues";

import { makeLeague } from "./fixtures";

type League = ManagedLeagueDetail["league"];

export const makeManagedLeague = (overrides: Partial<League> = {}): League =>
  ({
    ...makeLeague(),
    timeZone: "America/Chicago",
    ...overrides,
  }) as unknown as League;

export const makeSession = (
  overrides: Partial<LeagueSession> = {}
): LeagueSession => ({
  checkInTokenActive: false,
  checkInTokenExpiresAt: null,
  checkedInCount: 0,
  courtLabels: ["Court 1", "Court 2"],
  currentRound: 0,
  divisionId: null,
  endedAt: null,
  id: "s-1",
  leagueId: "lg-1",
  roundCount: 0,
  scheduledAt: "2027-01-13T00:30:00.000Z",
  sessionFormat: null,
  sessionNumber: 1,
  startedAt: null,
  status: "scheduled",
  title: null,
  weekNumber: 1,
  ...overrides,
});

export const makeMember = (
  overrides: Partial<RosterMember> = {}
): RosterMember => ({
  active: true,
  createdAt: "2026-12-01T00:00:00.000Z",
  displayName: "Jane Doe",
  divisionId: null,
  id: "m-1",
  image: null,
  isSub: false,
  paymentStatus: "free",
  rating: 3.5,
  squadLine: "STARTER",
  subForUserId: null,
  teamId: null,
  teamName: null,
  userId: "u-1",
  username: "jane",
  ...overrides,
});

export const makeTeam = (overrides: Partial<LeagueTeam> = {}): LeagueTeam =>
  ({
    active: true,
    captainUserId: "u-1",
    divisionId: null,
    id: "t-1",
    leagueId: "lg-1",
    name: "Jane / Sam",
    skill: null,
    starters: [
      {
        displayName: "Jane Doe",
        image: null,
        rating: 3.5,
        userId: "u-1",
        username: "jane",
      },
    ],
    subs: [],
    ...overrides,
  }) as LeagueTeam;

export const makeParticipant = (
  overrides: Partial<DeskParticipant> = {}
): DeskParticipant =>
  ({
    availableFromRound: 0,
    checkedIn: false,
    checkedInAt: null,
    displayName: "Jane Doe",
    divisionId: null,
    image: null,
    ladderStep: null,
    late: false,
    method: null,
    rating: 3.5,
    standingRank: 1,
    status: "not_checked_in",
    teamId: null,
    teamName: null,
    userId: "u-1",
    username: "jane",
    ...overrides,
  }) as DeskParticipant;

export const makePlayerCheckIn = (
  overrides: Partial<PlayerCheckInDetail> = {},
  viewer: Partial<PlayerCheckInDetail["viewer"]> = {}
): PlayerCheckInDetail =>
  ({
    expiresAt: "2027-01-13T05:00:00.000Z",
    league: {
      id: "lg-1",
      name: "Tuesday Social",
      organizationSlug: "rock-club",
    },
    opensAt: null,
    session: {
      checkedInCount: 4,
      currentRound: 0,
      id: "s-1",
      scheduledAt: "2027-01-13T00:30:00.000Z",
      sessionNumber: 1,
      status: "check_in",
      title: null,
    },
    viewer: {
      authenticated: true,
      checkIn: null,
      rosterStatus: "active",
      userId: "u-1",
      ...viewer,
    },
    ...overrides,
  }) as PlayerCheckInDetail;

export const loaded = <T>(data: T) => ({
  data,
  error: null,
  isFetching: false,
  isPending: false,
  refetch: () => Promise.resolve(),
});

export const idleMutation = (mutate: (...args: never[]) => unknown) => ({
  error: null,
  isPending: false,
  mutate,
});
