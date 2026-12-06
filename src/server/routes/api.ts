import { Hono } from 'hono';
import { context, reddit, redis } from '@devvit/web/server';
import {
  computeSiegeScore,
  getDailySiege,
  getRecentDates,
  getTodayUTC,
} from '../../shared/castles';
import type {
  CastleDef,
  CreateCustomCastleRequest,
  CreateCustomCastleResponse,
  CustomCastleDef,
  InitSiegePayload,
  PlayerSiegeProgress,
  SiegeLeaderboardEntry,
  SiegeReplay,
  SubmitSiegeRequest,
  SubmitSiegeResponse,
} from '../../shared/types';
import { createCustomCastlePost } from '../core/post';

type ErrorResponse = { status: 'error'; message: string };

export const api = new Hono();

function emptyProgress(): PlayerSiegeProgress {
  return {
    completed: false,
    attempts: 0,
    bestScore: 0,
    bestCrowns: 0,
    fewestShots: 99,
    bestDestructionPct: 0,
    bestShots: [],
  };
}

async function getCurrentCommander(): Promise<{
  username: string;
  snoovatarUrl?: string | undefined;
}> {
  try {
    const user = await reddit.getCurrentUser();
    if (user) {
      let snoovatarUrl: string | undefined;
      try {
        snoovatarUrl = (await user.getSnoovatarUrl()) ?? undefined;
      } catch {
        snoovatarUrl = undefined;
      }
      return { username: user.username, snoovatarUrl };
    }
  } catch {
    // Fallback
  }
  try {
    const username = await reddit.getCurrentUsername();
    return { username: username ?? 'anonymous' };
  } catch {
    return { username: 'anonymous' };
  }
}

async function loadReplays(scopeKey: string, seeded: SiegeReplay[]): Promise<SiegeReplay[]> {
  const raw = await redis.get(`replays:${scopeKey}`);
  const real: SiegeReplay[] = raw ? (JSON.parse(raw) as SiegeReplay[]) : [];
  const merged = [...real];
  for (const s of seeded) {
    if (merged.length >= 15) break;
    merged.push(s);
  }
  merged.sort((a, b) => b.score - a.score);
  return merged.slice(0, 15);
}

async function loadLeaderboard(
  lbKey: string,
  seeded: SiegeReplay[]
): Promise<SiegeLeaderboardEntry[]> {
  const top = await redis.zRange(lbKey, 0, 9, { by: 'rank', reverse: true });
  const entries: SiegeLeaderboardEntry[] = [];

  for (let i = 0; i < top.length; i++) {
    const row = top[i]!;
    const metaRaw = await redis.get(`lbmeta:${lbKey}:${row.member}`);
    const meta = metaRaw
      ? (JSON.parse(metaRaw) as { crowns: number; shotsUsed: number; snoovatarUrl?: string })
      : { crowns: 0, shotsUsed: 3 };
    entries.push({
      username: row.member,
      snoovatarUrl: meta.snoovatarUrl,
      score: Math.round(row.score),
      crowns: meta.crowns,
      shotsUsed: meta.shotsUsed,
      rank: i + 1,
    });
  }

  if (entries.length < 3 && seeded.length > 0) {
    const par = seeded[0]!;
    entries.push({
      username: 'TrebuchetBot (Par)',
      score: par.score,
      crowns: par.crownsClaimed,
      shotsUsed: par.shotsUsed,
      rank: entries.length + 1,
    });
    entries.sort((a, b) => b.score - a.score);
    entries.forEach((e, idx) => {
      e.rank = idx + 1;
    });
  }

  return entries.slice(0, 10);
}

async function loadStreak(username: string): Promise<{ streak: number; bestStreak: number }> {
  if (!username || username === 'anonymous') return { streak: 0, bestStreak: 0 };
  const raw = await redis.get(`streak:${username}`);
  if (!raw) return { streak: 0, bestStreak: 0 };
  const parsed = JSON.parse(raw) as { streak: number; bestStreak: number };
  return { streak: parsed.streak ?? 0, bestStreak: parsed.bestStreak ?? 0 };
}

async function updateStreak(
  username: string,
  date: string
): Promise<{ streak: number; bestStreak: number }> {
  if (!username || username === 'anonymous') return { streak: 0, bestStreak: 0 };
  const key = `streak:${username}`;
  const raw = await redis.get(key);
  const state = raw
    ? (JSON.parse(raw) as { lastDate: string; streak: number; bestStreak: number })
    : { lastDate: '', streak: 0, bestStreak: 0 };

  if (state.lastDate === date) return { streak: state.streak, bestStreak: state.bestStreak };
  const prevDay = new Date(Date.parse(`${date}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
  const nextStreak = state.lastDate === prevDay ? state.streak + 1 : 1;
  const nextBest = Math.max(state.bestStreak, nextStreak);
  await redis.set(key, JSON.stringify({ lastDate: date, streak: nextStreak, bestStreak: nextBest }));
  return { streak: nextStreak, bestStreak: nextBest };
}

async function tryUpdateFlair(username: string, streak: number, shotsUsed: number, cleared: boolean) {
  if (!username || username === 'anonymous' || !context.subredditName || !cleared) return;
  try {
    const title = shotsUsed === 1 ? '1-Shot Legend' : 'Siege Master';
    const icon = shotsUsed === 1 ? '🏰' : '⚔️';
    await reddit.setUserFlair({
      subredditName: context.subredditName,
      username,
      text: `${icon} ${title} • 🔥 ${streak}d`,
    });
  } catch {
    // Ignore if subreddit flairs are disabled
  }
}

api.get('/init', async (c) => {
  const { postId } = context;
  const queryDate = c.req.query('date');
  const commander = await getCurrentCommander();
  const streakInfo = await loadStreak(commander.username);

  let mode: 'daily' | 'custom' = 'daily';
  let date = queryDate && /^\d{4}-\d{2}-\d{2}$/.test(queryDate) ? queryDate : getTodayUTC();
  let customCastle: CustomCastleDef | undefined;

  if (postId && !queryDate) {
    const metaRaw = await redis.get(`post:${postId}:meta`);
    if (metaRaw) {
      const meta = JSON.parse(metaRaw) as {
        mode: 'daily' | 'custom';
        date?: string;
        customCastleId?: string;
      };
      if (meta.mode === 'custom' && meta.customCastleId) {
        const raw = await redis.get(`custom:${meta.customCastleId}`);
        if (raw) {
          mode = 'custom';
          customCastle = JSON.parse(raw) as CustomCastleDef;
        }
      } else if (meta.date) {
        date = meta.date;
      }
    }
  }

  if (mode === 'custom' && customCastle) {
    const progRaw = await redis.get(`prog:custom:${customCastle.id}:${commander.username}`);
    const progress: PlayerSiegeProgress = progRaw
      ? (JSON.parse(progRaw) as PlayerSiegeProgress)
      : emptyProgress();

    const creatorReplay: SiegeReplay = {
      id: `creator-${customCastle.id}`,
      username: `u/${customCastle.creator}`,
      snoovatarUrl: customCastle.creatorSnoovatar,
      shots: customCastle.proofShots,
      crownsClaimed: customCastle.crownCount,
      crownsTotal: customCastle.crownCount,
      shotsUsed: customCastle.proofShots.length,
      destructionPct: 80,
      score: computeSiegeScore(
        customCastle.crownCount,
        customCastle.crownCount,
        customCastle.proofShots.length,
        customCastle.ammoLoadout.length,
        80,
        customCastle.proofShots
      ),
    };

    const [topReplays, leaderboard, playerCount] = await Promise.all([
      loadReplays(`custom:${customCastle.id}`, [creatorReplay]),
      loadLeaderboard(`lb:custom:${customCastle.id}`, [creatorReplay]),
      redis.zCard(`lb:custom:${customCastle.id}`),
    ]);

    return c.json<InitSiegePayload>({
      postId: postId ?? 'local',
      subredditName: context.subredditName,
      mode: 'custom',
      username: commander.username,
      snoovatarUrl: commander.snoovatarUrl,
      streak: streakInfo.streak,
      bestStreak: streakInfo.bestStreak,
      customCastle,
      progress,
      topReplays,
      leaderboard,
      recentDates: getRecentDates(7),
      totalPlayers: Number(playerCount ?? 0),
    });
  }

  const daily = getDailySiege(date);
  const progRaw = await redis.get(`prog:daily:${date}:${commander.username}`);
  const progress: PlayerSiegeProgress = progRaw
    ? (JSON.parse(progRaw) as PlayerSiegeProgress)
    : emptyProgress();

  const [topReplays, leaderboard, playerCount] = await Promise.all([
    loadReplays(`daily:${date}`, daily.seededReplays),
    loadLeaderboard(`lb:daily:${date}`, daily.seededReplays),
    redis.zCard(`lb:daily:${date}`),
  ]);

  return c.json<InitSiegePayload>({
    postId: postId ?? 'local',
    subredditName: context.subredditName,
    mode: 'daily',
    username: commander.username,
    snoovatarUrl: commander.snoovatarUrl,
    streak: streakInfo.streak,
    bestStreak: streakInfo.bestStreak,
    daily,
    progress,
    topReplays,
    leaderboard,
    recentDates: getRecentDates(7),
    totalPlayers: Number(playerCount ?? 0),
  });
});

api.post('/submit-siege', async (c) => {
  const body = await c.req.json<SubmitSiegeRequest>();
  const commander = await getCurrentCommander();

  let castle: CastleDef;
  let progKey: string;
  let scopeKey: string;
  let lbKey: string;
  let seeded: SiegeReplay[] = [];

  if (body.customCastleId) {
    const raw = await redis.get(`custom:${body.customCastleId}`);
    if (!raw) {
      return c.json<ErrorResponse>({ status: 'error', message: 'Custom castle not found' }, 404);
    }
    const custom = JSON.parse(raw) as CustomCastleDef;
    castle = custom;
    progKey = `prog:custom:${custom.id}:${commander.username}`;
    scopeKey = `custom:${custom.id}`;
    lbKey = `lb:custom:${custom.id}`;
  } else {
    const date = /^\d{4}-\d{2}-\d{2}$/.test(body.date) ? body.date : getTodayUTC();
    const daily = getDailySiege(date);
    castle = daily.castle;
    progKey = `prog:daily:${date}:${commander.username}`;
    scopeKey = `daily:${date}`;
    lbKey = `lb:daily:${date}`;
    seeded = daily.seededReplays;
  }

  const shots = (body.shots ?? []).slice(0, castle.ammoLoadout.length);
  const crownsClaimed = Math.max(0, Math.min(castle.crownCount, Math.round(body.crownsClaimed)));
  const destructionPct = Math.max(0, Math.min(100, Math.round(body.destructionPct)));
  const shotsUsed = Math.max(1, shots.length);
  const score = computeSiegeScore(
    crownsClaimed,
    castle.crownCount,
    shotsUsed,
    castle.ammoLoadout.length,
    destructionPct,
    shots
  );

  const progRaw = await redis.get(progKey);
  const progress: PlayerSiegeProgress = progRaw
    ? (JSON.parse(progRaw) as PlayerSiegeProgress)
    : emptyProgress();

  const cleared = crownsClaimed >= castle.crownCount;
  progress.completed = progress.completed || cleared;
  progress.attempts = Math.max(progress.attempts + 1, body.attempts || 1);

  if (score >= progress.bestScore) {
    progress.bestScore = score;
    progress.bestCrowns = Math.max(progress.bestCrowns, crownsClaimed);
    progress.bestDestructionPct = Math.max(progress.bestDestructionPct, destructionPct);
    progress.bestShots = shots;
  }
  if (cleared) {
    progress.fewestShots = Math.min(progress.fewestShots, shotsUsed);
  }

  await redis.set(progKey, JSON.stringify(progress));

  if (commander.username !== 'anonymous' && shots.length > 0) {
    const replaysKey = `replays:${scopeKey}`;
    const existingRaw = await redis.get(replaysKey);
    const existing: SiegeReplay[] = existingRaw ? (JSON.parse(existingRaw) as SiegeReplay[]) : [];
    const filtered = existing.filter((r) => r.username !== `u/${commander.username}`);
    filtered.push({
      id: `${scopeKey}-${commander.username}`,
      username: `u/${commander.username}`,
      snoovatarUrl: commander.snoovatarUrl,
      shots: progress.bestShots,
      crownsClaimed: progress.bestCrowns,
      crownsTotal: castle.crownCount,
      shotsUsed: progress.bestShots.length || shotsUsed,
      destructionPct: progress.bestDestructionPct,
      score: progress.bestScore,
    });
    filtered.sort((a, b) => b.score - a.score);
    await redis.set(replaysKey, JSON.stringify(filtered.slice(0, 15)));

    await Promise.all([
      redis.zAdd(lbKey, { member: commander.username, score: progress.bestScore }),
      redis.set(
        `lbmeta:${lbKey}:${commander.username}`,
        JSON.stringify({
          crowns: progress.bestCrowns,
          shotsUsed: progress.fewestShots < 99 ? progress.fewestShots : shotsUsed,
          snoovatarUrl: commander.snoovatarUrl,
        })
      ),
    ]);
  }

  let streak = (await loadStreak(commander.username)).streak;
  if (!body.customCastleId && cleared) {
    const st = await updateStreak(commander.username, body.date || getTodayUTC());
    streak = st.streak;
    await tryUpdateFlair(commander.username, streak, shotsUsed, cleared);
  }

  const [topReplays, leaderboard] = await Promise.all([
    loadReplays(scopeKey, seeded),
    loadLeaderboard(lbKey, seeded),
  ]);
  const rank = leaderboard.find((e) => e.username === commander.username)?.rank ?? 0;

  return c.json<SubmitSiegeResponse>({
    score,
    progress,
    streak,
    rank,
    topReplays,
    leaderboard,
  });
});

api.post('/share-comment', async (c) => {
  const { postId } = context;
  if (!postId) return c.json<ErrorResponse>({ status: 'error', message: 'Missing postId' }, 400);
  const { text } = await c.req.json<{ text: string }>();
  if (!text || text.trim().length === 0 || text.length > 600) {
    return c.json<ErrorResponse>({ status: 'error', message: 'Invalid Siege Report' }, 400);
  }
  try {
    await reddit.submitComment({ id: postId, text: text.trim(), runAs: 'USER' });
    return c.json({ status: 'ok' });
  } catch (err) {
    console.error('share-comment error:', err);
    return c.json<ErrorResponse>(
      { status: 'error', message: 'Could not post comment — copied to clipboard!' },
      400
    );
  }
});

api.post('/subscribe', async (c) => {
  try {
    await reddit.subscribeToCurrentSubreddit();
    return c.json({
      status: 'ok',
      subredditName: context.subredditName ?? 'this subreddit',
    });
  } catch (err) {
    console.error('subscribe error:', err);
    return c.json<ErrorResponse>(
      {
        status: 'error',
        message: 'Join works live inside Reddit — tap Join in the subreddit header!',
      },
      400
    );
  }
});

api.post('/create-custom', async (c) => {
  const body = await c.req.json<CreateCustomCastleRequest>();
  const commander = await getCurrentCommander();
  const name = (body.name || 'Custom Citadel').trim().slice(0, 38);
  const blocks = (body.blocks ?? []).slice(0, 45);
  const crownCount = blocks.filter((b) => b.material === 'crown').length;
  const proofShots = (body.proofShots ?? []).slice(0, 3);

  if (blocks.length < 3 || blocks.length > 45) {
    return c.json<ErrorResponse>(
      { status: 'error', message: 'Castle must have between 3 and 45 blocks.' },
      400
    );
  }
  if (crownCount < 1) {
    return c.json<ErrorResponse>(
      { status: 'error', message: 'Place at least 1 Golden Crown in your castle!' },
      400
    );
  }
  if (proofShots.length < 1) {
    return c.json<ErrorResponse>(
      { status: 'error', message: 'Test & demolish all crowns first to verify solvability!' },
      400
    );
  }

  const castleId = `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const custom: CustomCastleDef = {
    id: castleId,
    name,
    subtitle: `Built by u/${commander.username} — Can you 1-shot it?`,
    theme: body.theme ?? 'sunlit-meadow',
    ammoLoadout: ['boulder', 'cluster', 'bomb'],
    blocks,
    crownCount,
    creator: commander.username,
    creatorSnoovatar: commander.snoovatarUrl,
    createdAt: new Date().toISOString(),
    proofShots,
  };

  try {
    const { post, postUrl } = await createCustomCastlePost(custom);
    return c.json<CreateCustomCastleResponse>({ postId: post.id, postUrl, castleId: custom.id });
  } catch (err) {
    console.error('create-custom error:', err);
    return c.json<ErrorResponse>(
      { status: 'error', message: 'Failed to publish custom castle post.' },
      500
    );
  }
});
