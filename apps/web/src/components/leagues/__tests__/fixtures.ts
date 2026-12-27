import type {
  PublicLeagueDetail,
  PublicLeagueSummary,
} from "@/lib/hooks/use-leagues";

export const makeLeague = (
  overrides: Partial<PublicLeagueSummary> = {}
): PublicLeagueSummary =>
  ({
    bestOf: 1,
    checkInMode: true,
    checkInWindowMinutes: 30,
    containerType: "league",
    courtLabels: ["Court 1", "Court 2"],
    createdAt: "2026-12-01T00:00:00.000Z",
    currentUnits: 6,
    currentWeek: 1,
    dayOfWeek: 2,
    description: null,
    divisionLabel: null,
    entryFeeCents: 0,
    format: "social_rotate",
    id: "lg-1",
    joinCode: null,
    ladderRollingCap: 20,
    ladderStepFloor: 10,
    locationLabel: "Kanis Park",
    matchWindowDays: 7,
    matchupType: "doubles",
    maxUnits: 24,
    name: "Tuesday Social",
    nextSession: null,
    operationMode: "staffed",
    organization: {
      city: "Little Rock",
      id: "org-1",
      logoUrl: null,
      name: "Rock Club",
      slug: "rock-club",
      state: "AR",
    },
    organizationId: "org-1",
    participationGraceSessions: 3,
    participationMinPct: 50,
    playoffEventId: null,
    playoffSeededAt: null,
    pointTarget: 11,
    poolSize: 4,
    roundDurationMinutes: 15,
    roundsPerNight: 4,
    seasonEndAt: null,
    seasonStartAt: null,
    seasonWeeks: 8,
    sessionFormat: "social_rotate",
    skillMax: null,
    skillMin: null,
    standingsSort: "",
    startTime: "18:30",
    startTrigger: "on_full",
    status: "recruiting",
    timeZone: null,
    updatedAt: "2026-12-01T00:00:00.000Z",
    venueId: null,
    visibility: "public",
    winBy: 2,
    ...overrides,
  }) as PublicLeagueSummary;

/** Viewer overrides may leave out Wave 5 fields such as paymentStatus. */
type DetailOverrides = Omit<Partial<PublicLeagueDetail>, "viewer"> & {
  viewer?: Partial<PublicLeagueDetail["viewer"]>;
};

export const makeDetail = (
  overrides: DetailOverrides = {},
  league: Partial<PublicLeagueSummary> = {}
): PublicLeagueDetail =>
  ({
    canJoin: true,
    divisions: [],
    joinCode: "JOIN123",
    league: makeLeague({ joinCode: "JOIN123", ...league }),
    organization: makeLeague().organization,
    playoff: null,
    standings: [],
    upcomingSessions: [],
    viewer: { authenticated: true, onRoster: false, teamId: null },
    ...overrides,
  }) as PublicLeagueDetail;
