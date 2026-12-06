import type {
  AmmoKind,
  BlockMaterial,
  CastleBlockDef,
  CastleDef,
  DailySiegeDef,
  ShotRecord,
  SiegeReplay,
  SkyTheme,
  SkyThemeId,
} from './types';

export const EPOCH_DATE = '2026-12-01';
export const CATAPULT_POS = { x: 0, y: 1.5, z: 14.2 };
export const MIN_LAUNCH_SPEED = 16;
export const MAX_LAUNCH_SPEED = 31;
export const GRAVITY_Y = -18.5;

export const SKY_THEMES: Record<SkyThemeId, SkyTheme> = {
  'sunlit-meadow': {
    id: 'sunlit-meadow',
    name: 'Sunlit Meadow',
    skyTop: '#2b7de9',
    skyHorizon: '#a8dcff',
    fogColor: '#a8dcff',
    sunColor: '#fff5d6',
    ambientColor: '#9bc4e2',
    waterColor: '#1ba8c4',
    grassColor: '#5cb85c',
    cliffColor: '#8d745c',
  },
  'golden-sunset': {
    id: 'golden-sunset',
    name: 'Golden Sunset',
    skyTop: '#3e206d',
    skyHorizon: '#ff9a5a',
    fogColor: '#f5a673',
    sunColor: '#ffd28e',
    ambientColor: '#d99878',
    waterColor: '#1f7a9c',
    grassColor: '#6ca94f',
    cliffColor: '#7a5847',
  },
  'alpine-dawn': {
    id: 'alpine-dawn',
    name: 'Alpine Dawn',
    skyTop: '#234e70',
    skyHorizon: '#f9d5c0',
    fogColor: '#e8d4c8',
    sunColor: '#ffe7c7',
    ambientColor: '#b0c6db',
    waterColor: '#2589a8',
    grassColor: '#4da66a',
    cliffColor: '#7d828a',
  },
  'emerald-cove': {
    id: 'emerald-cove',
    name: 'Emerald Cove',
    skyTop: '#166088',
    skyHorizon: '#8ee4d6',
    fogColor: '#98e2d5',
    sunColor: '#fff8db',
    ambientColor: '#9bd8d1',
    waterColor: '#0e9aa7',
    grassColor: '#48b878',
    cliffColor: '#8c785c',
  },
  'twilight-keep': {
    id: 'twilight-keep',
    name: 'Twilight Keep',
    skyTop: '#131838',
    skyHorizon: '#63417a',
    fogColor: '#453161',
    sunColor: '#ffc299',
    ambientColor: '#7c78a8',
    waterColor: '#164b75',
    grassColor: '#3f8760',
    cliffColor: '#5c586b',
  },
};

const THEME_ORDER: SkyThemeId[] = [
  'sunlit-meadow',
  'golden-sunset',
  'emerald-cove',
  'alpine-dawn',
  'twilight-keep',
];

function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function getTodayUTC(): string {
  return new Date().toISOString().slice(0, 10);
}

export function getRecentDates(days = 7): string[] {
  const now = Date.now();
  const dates = Array.from({ length: days }, (_, i) =>
    new Date(now - i * 86400000).toISOString().slice(0, 10)
  );
  const valid = dates.filter((d) => d >= EPOCH_DATE);
  return valid.length > 0 ? valid : [dates[0]!];
}

export function getDayNumber(dateStr: string): number {
  const epoch = Date.parse(`${EPOCH_DATE}T00:00:00Z`);
  const cur = Date.parse(`${dateStr}T00:00:00Z`);
  if (Number.isNaN(cur)) return 1;
  return Math.max(1, Math.floor((cur - epoch) / 86400000) + 1);
}

const SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

export function formatDisplayDate(dateStr: string): string {
  const parts = dateStr.split('-');
  if (parts.length !== 3) return dateStr;
  const year = Number(parts[0]);
  const monthIdx = Number(parts[1]) - 1;
  const day = Number(parts[2]);
  const month = SHORT_MONTHS[monthIdx];
  if (!month || Number.isNaN(day) || Number.isNaN(year)) return dateStr;
  return `${month} ${day}, ${year}`;
}

export function formatShortDate(dateStr: string): string {
  const parts = dateStr.split('-');
  if (parts.length !== 3) return dateStr;
  const monthIdx = Number(parts[1]) - 1;
  const day = Number(parts[2]);
  const month = SHORT_MONTHS[monthIdx];
  if (!month || Number.isNaN(day)) return dateStr;
  return `${month} ${day}`;
}

export function getTimeUntilNextUTC(): string {
  const now = new Date();
  const nextMidnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  const totalMins = Math.max(0, Math.floor((nextMidnight - now.getTime()) / 60000));
  const hrs = String(Math.floor(totalMins / 60)).padStart(2, '0');
  const mins = String(totalMins % 60).padStart(2, '0');
  return `${hrs}h ${mins}m`;
}

export function computeSiegeScore(
  crownsClaimed: number,
  crownsTotal: number,
  shotsUsed: number,
  maxShots: number,
  destructionPct: number,
  shots?: ShotRecord[]
): number {
  const crownPts = crownsClaimed * 500;
  const cleared = crownsClaimed >= crownsTotal && crownsTotal > 0;
  const clearBonus = cleared ? 1000 : 0;
  const unusedShotsBonus = cleared ? Math.max(0, maxShots - shotsUsed) * 900 : 0;
  const destructPts = Math.round(Math.min(100, Math.max(0, destructionPct)) * 12);

  let finessePts = 0;
  if (cleared && shots && shots.length > 0) {
    const usedBomb = shots.some((s) => s.ammo === 'bomb');
    const usedSplit = shots.some(
      (s) =>
        s.ammo === 'cluster' &&
        typeof s.splitAtSec === 'number' &&
        Number.isFinite(s.splitAtSec) &&
        s.splitAtSec >= 0
    );
    const ammoBonus = (!usedBomb ? 120 : 0) + (usedSplit ? 60 : 0);

    const avgPower =
      shots.reduce((sum, s) => {
        const p = Number.isFinite(s.power) ? Math.max(0.35, Math.min(1.0, s.power)) : 1.0;
        return sum + p;
      }, 0) / shots.length;
    const powerBonus = Math.max(0, Math.min(120, Math.round((1 - avgPower) * 180)));

    finessePts = Math.max(15, Math.min(240, ammoBonus + powerBonus));
  }

  return crownPts + clearBonus + unusedShotsBonus + destructPts + finessePts;
}

export function launchVelocityFromShot(shot: ShotRecord): { x: number; y: number; z: number } {
  const p = Math.max(0.35, Math.min(1.0, shot.power));
  const speed = MIN_LAUNCH_SPEED + p * (MAX_LAUNCH_SPEED - MIN_LAUNCH_SPEED);
  const cosP = Math.cos(shot.pitch);
  return {
    x: Math.sin(shot.yaw) * cosP * speed,
    y: Math.sin(shot.pitch) * speed,
    z: -Math.cos(shot.yaw) * cosP * speed,
  };
}

// Helper to cleanly construct structurally resting 3D towers with zero overlap!
class CastleBuilder {
  private blocks: CastleBlockDef[] = [];
  private seq = 0;

  add(
    material: BlockMaterial,
    x: number,
    bottomY: number,
    z: number,
    sx: number,
    sy: number,
    sz: number
  ) {
    this.blocks.push({
      id: `b${this.seq++}`,
      material,
      x: Math.round(x * 100) / 100,
      y: Math.round((bottomY + sy / 2) * 100) / 100,
      z: Math.round(z * 100) / 100,
      sx,
      sy,
      sz,
    });
  }

  /** Builds a crisp 2-pillar + horizontal lintel archway resting at baseY */
  arch(cx: number, baseY: number, cz: number, span: number, height: number, mat: 'wood' | 'stone') {
    const half = span / 2 - 0.35;
    this.add(mat, cx - half, baseY, cz, 0.65, height, 0.85);
    this.add(mat, cx + half, baseY, cz, 0.65, height, 0.85);
    this.add(mat, cx, baseY + height, cz, span + 0.3, 0.55, 0.95);
    return baseY + height + 0.55;
  }

  crown(x: number, bottomY: number, z: number) {
    this.add('crown', x, bottomY, z, 0.85, 0.85, 0.85);
  }

  tnt(x: number, bottomY: number, z: number) {
    this.add('tnt', x, bottomY, z, 0.95, 1.05, 0.95);
  }

  build(): CastleBlockDef[] {
    return this.blocks;
  }
}

const ARCHETYPES: {
  name: string;
  subtitle: string;
  difficulty: 'Easy' | 'Medium' | 'Tricky';
  parShots: number;
  loadout: AmmoKind[];
  build: (rand: () => number) => { blocks: CastleBlockDef[]; hintShots: ShotRecord[] };
}[] = [
  {
    name: 'Twin Watchtowers',
    subtitle: 'Detonate the bridge keg to topple both spires!',
    difficulty: 'Easy',
    parShots: 2,
    loadout: ['boulder', 'cluster', 'bomb'],
    build: (rand) => {
      const b = new CastleBuilder();
      const shiftX = (rand() - 0.5) * 1.2;
      const z0 = -1.8;

      // Left watchtower (2 tiers)
      const l1 = b.arch(shiftX - 3.0, 0, z0, 2.5, 2.2, 'stone');
      const l2 = b.arch(shiftX - 3.0, l1, z0, 2.1, 1.9, 'wood');
      b.crown(shiftX - 3.0, l2, z0);
      b.crown(shiftX - 3.0, 0, z0);

      // Right watchtower (2 tiers)
      const r1 = b.arch(shiftX + 3.0, 0, z0, 2.5, 2.2, 'stone');
      const r2 = b.arch(shiftX + 3.0, r1, z0, 2.1, 1.9, 'wood');
      b.crown(shiftX + 3.0, r2, z0);
      b.crown(shiftX + 3.0, 0, z0);

      // Central wooden bridge connecting the towers + TNT core!
      b.add('wood', shiftX, l1, z0, 3.6, 0.45, 0.95);
      b.tnt(shiftX, 0, z0);
      b.tnt(shiftX, l1 + 0.45, z0);
      b.crown(shiftX, l1 + 1.5, z0);

      // Front low timber barricade
      b.add('wood', shiftX - 1.2, 0, z0 + 2.3, 1.8, 1.1, 0.55);
      b.add('wood', shiftX + 1.2, 0, z0 + 2.3, 1.8, 1.1, 0.55);

      return {
        blocks: b.build(),
        hintShots: [
          {
            ammo: 'cluster',
            yaw: Math.atan2(shiftX, 16),
            pitch: 0.26,
            power: 0.66,
            splitAtSec: 0.24,
          },
          { ammo: 'bomb', yaw: Math.atan2(shiftX, 16), pitch: 0.34, power: 0.62 },
        ],
      };
    },
  },
  {
    name: 'Powder-Keg Pyramid',
    subtitle: 'One well-placed shot lights the whole pyramid!',
    difficulty: 'Easy',
    parShots: 1,
    loadout: ['boulder', 'bomb', 'cluster'],
    build: (rand) => {
      const b = new CastleBuilder();
      const shiftX = (rand() - 0.5) * 1.4;
      const z0 = -1.6;

      // Ground tier: 3 wooden arches
      const y1 = b.arch(shiftX - 2.9, 0, z0, 2.4, 2.0, 'wood');
      b.arch(shiftX, 0, z0, 2.4, 2.0, 'wood');
      b.arch(shiftX + 2.9, 0, z0, 2.4, 2.0, 'wood');

      // Ground TNT + Crowns
      b.tnt(shiftX, 0, z0);
      b.crown(shiftX - 2.9, 0, z0);
      b.crown(shiftX + 2.9, 0, z0);

      // Middle tier: 2 stone arches (centered between ground arches)
      const y2 = b.arch(shiftX - 1.45, y1, z0, 2.5, 1.9, 'stone');
      b.arch(shiftX + 1.45, y1, z0, 2.5, 1.9, 'stone');
      b.tnt(shiftX - 1.45, y1, z0);
      b.tnt(shiftX + 1.45, y1, z0);
      b.crown(shiftX - 1.45, y2, z0);
      b.crown(shiftX + 1.45, y2, z0);

      // Crown Peak
      const y3 = b.arch(shiftX, y2, z0, 2.2, 1.6, 'wood');
      b.crown(shiftX, y3, z0);

      return {
        blocks: b.build(),
        hintShots: [{ ammo: 'bomb', yaw: Math.atan2(shiftX, 15.8), pitch: 0.36, power: 0.62 }],
      };
    },
  },
  {
    name: 'The Domino Colonnade',
    subtitle: 'Knock the front pillar to trigger a 3-arch domino wave!',
    difficulty: 'Medium',
    parShots: 2,
    loadout: ['boulder', 'cluster', 'bomb'],
    build: (rand) => {
      const b = new CastleBuilder();
      const shiftX = (rand() - 0.5) * 1.2;

      // 3 tall arches lined up front-to-back along -Z
      const zPositions = [1.4, -1.2, -3.8];
      zPositions.forEach((z, idx) => {
        const y1 = b.arch(shiftX, 0, z, 2.8, 2.4, idx === 1 ? 'stone' : 'wood');
        const y2 = b.arch(shiftX, y1, z, 2.2, 1.8, 'wood');
        b.crown(shiftX, y2, z);
        if (idx === 1) {
          b.tnt(shiftX, 0, z);
          b.tnt(shiftX, y1, z);
        }
      });

      // Flanking side shrines with crowns
      const fl = b.arch(shiftX - 3.4, 0, -1.2, 2.1, 1.9, 'wood');
      b.crown(shiftX - 3.4, fl, -1.2);
      const fr = b.arch(shiftX + 3.4, 0, -1.2, 2.1, 1.9, 'wood');
      b.crown(shiftX + 3.4, fr, -1.2);

      return {
        blocks: b.build(),
        hintShots: [
          { ammo: 'bomb', yaw: Math.atan2(shiftX, 15.2), pitch: 0.35, power: 0.62 },
          {
            ammo: 'cluster',
            yaw: Math.atan2(shiftX, 15.5),
            pitch: 0.28,
            power: 0.62,
            splitAtSec: 0.28,
          },
        ],
      };
    },
  },
  {
    name: 'Courtyard Bastion',
    subtitle: 'Tap mid-air with the Cluster Split to rain over the outer wall!',
    difficulty: 'Tricky',
    parShots: 2,
    loadout: ['cluster', 'bomb', 'boulder'],
    build: (rand) => {
      const b = new CastleBuilder();
      const shiftX = (rand() - 0.5) * 1.0;

      // Heavy front stone shield wall
      b.add('stone', shiftX - 2.6, 0, 1.6, 2.0, 2.4, 0.8);
      b.add('stone', shiftX, 0, 1.6, 2.4, 2.4, 0.8);
      b.add('stone', shiftX + 2.6, 0, 1.6, 2.0, 2.4, 0.8);

      // Inner wooden crown pavilions behind the wall
      const p1 = b.arch(shiftX - 2.8, 0, -1.8, 2.3, 2.0, 'wood');
      b.crown(shiftX - 2.8, p1, -1.8);
      b.crown(shiftX - 2.8, 0, -1.8);

      const p2 = b.arch(shiftX + 2.8, 0, -1.8, 2.3, 2.0, 'wood');
      b.crown(shiftX + 2.8, p2, -1.8);
      b.crown(shiftX + 2.8, 0, -1.8);

      // Center explosive keep
      const c1 = b.arch(shiftX, 0, -2.5, 2.4, 2.3, 'wood');
      b.tnt(shiftX, 0, -2.5);
      b.tnt(shiftX - 1.4, 0, -1.8);
      b.tnt(shiftX + 1.4, 0, -1.8);
      b.crown(shiftX, c1, -2.5);

      return {
        blocks: b.build(),
        hintShots: [
          {
            ammo: 'cluster',
            yaw: Math.atan2(shiftX, 16),
            pitch: 0.3,
            power: 0.64,
            splitAtSec: 0.28,
          },
          { ammo: 'bomb', yaw: Math.atan2(shiftX, 16), pitch: 0.38, power: 0.64 },
        ],
      };
    },
  },
  {
    name: 'Cliffside Citadel',
    subtitle: 'High stone keep perched near the sea — tip it into the waves!',
    difficulty: 'Medium',
    parShots: 2,
    loadout: ['bomb', 'boulder', 'cluster'],
    build: (rand) => {
      const b = new CastleBuilder();
      const shiftX = (rand() - 0.5) * 1.4;
      const z0 = -3.4; // close to back ocean cliff!

      const y1 = b.arch(shiftX, 0, z0, 3.2, 2.3, 'wood');
      const y2 = b.arch(shiftX, y1, z0, 2.8, 2.1, 'stone');
      const y3 = b.arch(shiftX, y2, z0, 2.2, 1.8, 'wood');
      b.tnt(shiftX, 0, z0);
      b.tnt(shiftX, y1, z0);
      b.crown(shiftX, y2, z0);
      b.crown(shiftX, y3, z0);

      // Twin wing turrets
      const wl = b.arch(shiftX - 3.3, 0, z0 + 1.2, 2.1, 2.0, 'stone');
      b.crown(shiftX - 3.3, wl, z0 + 1.2);
      const wr = b.arch(shiftX + 3.3, 0, z0 + 1.2, 2.1, 2.0, 'stone');
      b.crown(shiftX + 3.3, wr, z0 + 1.2);
      b.crown(shiftX, 0, z0 + 2.2);
      b.tnt(shiftX - 1.6, 0, z0 + 0.8);
      b.tnt(shiftX + 1.6, 0, z0 + 0.8);

      return {
        blocks: b.build(),
        hintShots: [
          { ammo: 'bomb', yaw: Math.atan2(shiftX, 17.5), pitch: 0.36, power: 0.68 },
          { ammo: 'boulder', yaw: Math.atan2(shiftX - 2.6, 16.5), pitch: 0.32, power: 0.66 },
        ],
      };
    },
  },
];

const dailyCache = new Map<string, DailySiegeDef>();

export function getDailySiege(dateStr: string): DailySiegeDef {
  const cached = dailyCache.get(dateStr);
  if (cached) return cached;

  const dayNumber = getDayNumber(dateStr);
  const rand = mulberry32(hashString(`siege-day:${dateStr}`));
  const theme = THEME_ORDER[(dayNumber - 1) % THEME_ORDER.length]!;
  const arch = ARCHETYPES[(dayNumber - 1) % ARCHETYPES.length]!;
  const built = arch.build(rand);
  const crownCount = built.blocks.filter((bl) => bl.material === 'crown').length;

  const castle: CastleDef = {
    id: `castle-${dateStr}`,
    name: arch.name,
    subtitle: arch.subtitle,
    theme,
    ammoLoadout: [...arch.loadout],
    blocks: built.blocks,
    crownCount,
    difficulty: arch.difficulty,
    parShots: arch.parShots,
  };

  const parCount = built.hintShots.length;
  const seededReplays: SiegeReplay[] = [
    {
      id: `seed-${dateStr}-1`,
      username: 'u/TrebuchetBot',
      shots: built.hintShots,
      crownsClaimed: crownCount,
      crownsTotal: crownCount,
      shotsUsed: parCount,
      destructionPct: 86,
      score: computeSiegeScore(crownCount, crownCount, parCount, 3, 86, built.hintShots),
      isSeeded: true,
    },
  ];

  const daily: DailySiegeDef = {
    date: dateStr,
    dayNumber,
    theme,
    castle,
    seededReplays,
  };
  dailyCache.set(dateStr, daily);
  return daily;
}
