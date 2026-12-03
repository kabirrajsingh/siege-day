export type BlockMaterial = 'wood' | 'stone' | 'tnt' | 'crown';

export type AmmoKind = 'boulder' | 'cluster' | 'bomb';

export type SkyThemeId =
  | 'sunlit-meadow'
  | 'golden-sunset'
  | 'alpine-dawn'
  | 'emerald-cove'
  | 'twilight-keep';

export type SkyTheme = {
  id: SkyThemeId;
  name: string;
  skyTop: string;
  skyHorizon: string;
  fogColor: string;
  sunColor: string;
  ambientColor: string;
  waterColor: string;
  grassColor: string;
  cliffColor: string;
};

export type CastleBlockDef = {
  id: string;
  material: BlockMaterial;
  x: number;
  y: number; // center Y above plateau (plateau top = 0)
  z: number;
  sx: number; // full width X
  sy: number; // full height Y
  sz: number; // full depth Z
};

export type CastleDef = {
  id: string;
  name: string;
  subtitle: string;
  theme: SkyThemeId;
  ammoLoadout: AmmoKind[]; // 3 shots
  blocks: CastleBlockDef[];
  crownCount: number;
  difficulty?: 'Easy' | 'Medium' | 'Tricky' | undefined;
  parShots?: number | undefined;
};

export type ShotRecord = {
  ammo: AmmoKind;
  yaw: number; // radians, 0 = straight -Z
  pitch: number; // radians above horizon (0.15 .. 0.85)
  power: number; // 0.35 .. 1.0
  splitAtSec?: number | undefined; // for cluster mid-air split
};

export type SiegeReplay = {
  id: string;
  username: string;
  snoovatarUrl?: string | undefined;
  shots: ShotRecord[];
  crownsClaimed: number;
  crownsTotal: number;
  shotsUsed: number;
  destructionPct: number;
  score: number;
  isSeeded?: boolean | undefined;
};

export type DailySiegeDef = {
  date: string;
  dayNumber: number;
  theme: SkyThemeId;
  castle: CastleDef;
  seededReplays: SiegeReplay[];
};

export type CustomCastleDef = CastleDef & {
  creator: string;
  creatorSnoovatar?: string | undefined;
  createdAt: string;
  proofShots: ShotRecord[];
};

export type PlayerSiegeProgress = {
  completed: boolean;
  attempts: number;
  bestScore: number;
  bestCrowns: number;
  fewestShots: number;
  bestDestructionPct: number;
  bestShots: ShotRecord[];
};

export type SiegeLeaderboardEntry = {
  username: string;
  snoovatarUrl?: string | undefined;
  score: number;
  crowns: number;
  shotsUsed: number;
  rank: number;
};

export type InitSiegePayload = {
  postId: string;
  subredditName?: string | undefined;
  mode: 'daily' | 'custom';
  username: string;
  snoovatarUrl?: string | undefined;
  streak: number;
  bestStreak: number;
  daily?: DailySiegeDef | undefined;
  customCastle?: CustomCastleDef | undefined;
  progress: PlayerSiegeProgress;
  topReplays: SiegeReplay[];
  leaderboard: SiegeLeaderboardEntry[];
  recentDates: string[];
  totalPlayers: number;
};

export type SubmitSiegeRequest = {
  date: string;
  customCastleId?: string | undefined;
  shots: ShotRecord[];
  crownsClaimed: number;
  destructionPct: number;
  attempts: number;
};

export type SubmitSiegeResponse = {
  score: number;
  progress: PlayerSiegeProgress;
  streak: number;
  rank: number;
  topReplays: SiegeReplay[];
  leaderboard: SiegeLeaderboardEntry[];
};

export type CreateCustomCastleRequest = {
  name: string;
  theme: SkyThemeId;
  blocks: CastleBlockDef[];
  proofShots: ShotRecord[];
};

export type CreateCustomCastleResponse = {
  postId: string;
  postUrl: string;
  castleId: string;
};
