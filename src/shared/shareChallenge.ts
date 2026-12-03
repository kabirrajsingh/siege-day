export interface FriendChallenge {
  username: string;
  score: number;
  crowns: number;
  totalCrowns: number;
  shotsUsed: number;
  dayNumber?: number | undefined;
  castleName?: string | undefined;
}

/**
 * Encode a compact friend-challenge payload (strictly <= 1024 bytes for Devvit showShareSheet).
 */
export function encodeChallengeData(c: FriendChallenge): string {
  const safeUser = (c.username || 'commander').replace(/[^\w-]/g, '').slice(0, 24) || 'commander';
  const compact: Record<string, string | number> = {
    u: safeUser,
    s: Math.max(0, Math.round(c.score)),
    c: Math.max(0, Math.round(c.crowns)),
    t: Math.max(1, Math.round(c.totalCrowns)),
    sh: Math.max(0, Math.round(c.shotsUsed)),
  };
  if (typeof c.dayNumber === 'number' && Number.isFinite(c.dayNumber)) {
    compact.d = Math.round(c.dayNumber);
  }
  if (c.castleName) {
    compact.n = c.castleName.slice(0, 40);
  }
  return JSON.stringify(compact).slice(0, 900);
}

/**
 * Safely decode an incoming challenge from Devvit `getShareData()`.
 */
export function parseChallengeData(raw: string | undefined): FriendChallenge | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return null;
    const username = typeof parsed.u === 'string' ? parsed.u.replace(/[^\w-]/g, '').slice(0, 32) : '';
    const score = typeof parsed.s === 'number' && Number.isFinite(parsed.s) ? Math.round(parsed.s) : NaN;
    const crowns = typeof parsed.c === 'number' && Number.isFinite(parsed.c) ? Math.round(parsed.c) : NaN;
    const totalCrowns = typeof parsed.t === 'number' && Number.isFinite(parsed.t) ? Math.round(parsed.t) : NaN;
    const shotsUsed = typeof parsed.sh === 'number' && Number.isFinite(parsed.sh) ? Math.round(parsed.sh) : NaN;
    if (!username || Number.isNaN(score) || Number.isNaN(crowns) || Number.isNaN(totalCrowns) || Number.isNaN(shotsUsed)) {
      return null;
    }
    return {
      username,
      score: Math.max(0, score),
      crowns: Math.max(0, crowns),
      totalCrowns: Math.max(1, totalCrowns),
      shotsUsed: Math.max(0, shotsUsed),
      dayNumber: typeof parsed.d === 'number' && Number.isFinite(parsed.d) ? Math.round(parsed.d) : undefined,
      castleName: typeof parsed.n === 'string' ? parsed.n.slice(0, 48) : undefined,
    };
  } catch {
    return null;
  }
}
