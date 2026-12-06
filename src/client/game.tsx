import './index.css';

import { getShareData, navigateTo, showShareSheet } from '@devvit/web/client';
import { telemetry } from '@devvit/analytics/client/reddit';
import {
  type PointerEvent as ReactPointerEvent,
  StrictMode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createRoot } from 'react-dom/client';
import {
  computeSiegeScore,
  formatDisplayDate,
  formatShortDate,
  getDailySiege,
  getRecentDates,
  getTimeUntilNextUTC,
  getTodayUTC,
  SKY_THEMES,
} from '../shared/castles';
import { encodeChallengeData, parseChallengeData } from '../shared/shareChallenge';
import type {
  AmmoKind,
  BlockMaterial,
  CastleBlockDef,
  CastleDef,
  CreateCustomCastleResponse,
  InitSiegePayload,
  ShotRecord,
  SiegeReplay,
  SkyThemeId,
  SubmitSiegeResponse,
} from '../shared/types';
import { siegeAudio } from './audio';
import { type ArchitectTool, SiegeEngine } from './siegeEngine';

type ModalView = 'none' | 'victory' | 'leaderboard' | 'archive' | 'architect';

const AMMO_INFO: Record<AmmoKind, { icon: string; name: string; hint: string }> = {
  boulder: { icon: '🪨', name: 'Boulder', hint: 'Heavy stone crusher — smashes through walls' },
  cluster: {
    icon: '💥',
    name: 'Split ×3',
    hint: 'Split ×3 — FIRE, then tap anywhere mid-air to split into 3!',
  },
  bomb: { icon: '💣', name: 'Bomb', hint: 'Explosive shockwave — aim for red 🧨 TNT kegs!' },
};

function getStartingAim(
  castleId?: string,
  dayNumber?: number
): { yaw: number; pitch: number; power: number } {
  let parity = 0;
  if (typeof dayNumber === 'number') {
    parity = dayNumber % 2;
  } else if (castleId) {
    let hash = 0;
    for (let i = 0; i < castleId.length; i++) {
      hash = (hash * 31 + castleId.charCodeAt(i)) | 0;
    }
    parity = Math.abs(hash) % 2;
  }
  return {
    yaw: parity === 0 ? 0.25 : -0.25,
    pitch: 0.23,
    power: 0.4,
  };
}

function makeLocalFallback(date: string): InitSiegePayload {
  const daily = getDailySiege(date);
  const par = daily.seededReplays[0]!;
  return {
    postId: 'local',
    subredditName: 'siegeday_dev',
    mode: 'daily',
    username: 'commander',
    streak: 1,
    bestStreak: 1,
    daily,
    progress: {
      completed: false,
      attempts: 0,
      bestScore: 0,
      bestCrowns: 0,
      fewestShots: 99,
      bestDestructionPct: 0,
      bestShots: [],
    },
    topReplays: daily.seededReplays,
    leaderboard: [
      {
        username: 'TrebuchetBot (Par)',
        score: par.score,
        crowns: par.crownsClaimed,
        shotsUsed: par.shotsUsed,
        rank: 1,
      },
    ],
    recentDates: getRecentDates(7),
    totalPlayers: 1,
  };
}

function starterArchitectBlocks(): CastleBlockDef[] {
  return [
    { id: 'a0', material: 'stone', x: -1.5, y: 1.0, z: -1.5, sx: 0.7, sy: 2.0, sz: 0.85 },
    { id: 'a1', material: 'stone', x: 1.5, y: 1.0, z: -1.5, sx: 0.7, sy: 2.0, sz: 0.85 },
    { id: 'a2', material: 'wood', x: 0, y: 2.28, z: -1.5, sx: 3.8, sy: 0.55, sz: 0.95 },
    { id: 'a3', material: 'tnt', x: 0, y: 0.53, z: -1.5, sx: 0.95, sy: 1.05, sz: 0.95 },
    { id: 'a4', material: 'crown', x: 0, y: 2.98, z: -1.5, sx: 0.85, sy: 0.85, sz: 0.85 },
  ];
}

function tntSpireArchitectBlocks(): CastleBlockDef[] {
  return [
    { id: 's0', material: 'wood', x: -2.0, y: 1.0, z: -1.5, sx: 0.75, sy: 2.0, sz: 0.85 },
    { id: 's1', material: 'wood', x: 2.0, y: 1.0, z: -1.5, sx: 0.75, sy: 2.0, sz: 0.85 },
    { id: 's2', material: 'tnt', x: 0, y: 0.53, z: -1.5, sx: 0.95, sy: 1.05, sz: 0.95 },
    { id: 's3', material: 'stone', x: 0, y: 2.45, z: -1.5, sx: 4.8, sy: 0.55, sz: 0.95 },
    { id: 's4', material: 'tnt', x: -1.2, y: 3.25, z: -1.5, sx: 0.95, sy: 1.05, sz: 0.95 },
    { id: 's5', material: 'tnt', x: 1.2, y: 3.25, z: -1.5, sx: 0.95, sy: 1.05, sz: 0.95 },
    { id: 's6', material: 'crown', x: -2.0, y: 3.15, z: -1.5, sx: 0.85, sy: 0.85, sz: 0.85 },
    { id: 's7', material: 'crown', x: 0, y: 3.15, z: -1.5, sx: 0.85, sy: 0.85, sz: 0.85 },
    { id: 's8', material: 'crown', x: 2.0, y: 3.15, z: -1.5, sx: 0.85, sy: 0.85, sz: 0.85 },
  ];
}

export const App = () => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<SiegeEngine | null>(null);

  const [init, setInit] = useState<InitSiegePayload | null>(null);
  const [modal, setModal] = useState<ModalView>('none');
  const [orbitOn, setOrbitOn] = useState(false);
  const [muted, setMuted] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);
  const [reported, setReported] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [subscribed, setSubscribed] = useState(false);
  const [subscribing, setSubscribing] = useState(false);
  const [challengeDismissed, setChallengeDismissed] = useState(false);
  const [nextCountdown, setNextCountdown] = useState<string>(() => getTimeUntilNextUTC());

  const friendChallenge = useMemo(() => {
    try {
      return parseChallengeData(getShareData());
    } catch {
      return null;
    }
  }, []);

  // Siege combat state
  const [usedSlots, setUsedSlots] = useState<boolean[]>([false, false, false]);
  const [selectedSlot, setSelectedSlot] = useState(0);
  const [aim, setAim] = useState<{ yaw: number; pitch: number; power: number }>({
    yaw: 0.25,
    pitch: 0.23,
    power: 0.4,
  });
  const [shotsFired, setShotsFired] = useState<ShotRecord[]>([]);
  const [hasEverFired, setHasEverFired] = useState(false);
  const [clearedDates, setClearedDates] = useState<string[]>([]);
  const [attempts, setAttempts] = useState(0);
  const [hudStats, setHudStats] = useState({
    crownsClaimed: 0,
    crownsTotal: 5,
    destructionPct: 0,
    projectileFlying: false,
    canSplit: false,
  });
  const [roundScore, setRoundScore] = useState<number | null>(null);
  const [watchingReplay, setWatchingReplay] = useState<string | null>(null);
  const [aimTarget, setAimTarget] = useState<BlockMaterial | 'ground' | 'water' | null>(null);
  const [eventPopup, setEventPopup] = useState<{
    id: number;
    label: string;
    color: 'gold' | 'red' | 'blue';
  } | null>(null);

  // Architect UGC state
  const [archName, setArchName] = useState('Skyline Bastion');
  const [archTheme, setArchTheme] = useState<SkyThemeId>('sunlit-meadow');
  const [archTool, setArchTool] = useState<ArchitectTool>('wood');
  const [archBlocks, setArchBlocks] = useState<CastleBlockDef[]>(() => starterArchitectBlocks());
  const [archTesting, setArchTesting] = useState(false);
  const [archProofShots, setArchProofShots] = useState<ShotRecord[] | null>(null);
  const [publishing, setPublishing] = useState(false);

  // Refs for callbacks inside Three.js engine loop
  const dragRef = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const activeShotRef = useRef<ShotRecord | null>(null);
  const shotsFiredRef = useRef<ShotRecord[]>([]);
  const replayCancelRef = useRef(false);
  const archTestingRef = useRef(false);
  const victoryAudioPlayedRef = useRef(false);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 2800);
  }, []);

  const activeCastle: CastleDef | null = useMemo(() => {
    if (!init) return null;
    if (init.mode === 'custom' && init.customCastle) return init.customCastle;
    return init.daily?.castle ?? null;
  }, [init]);

  const currentAmmo: AmmoKind = useMemo(() => {
    if (archTesting) {
      const loadout: AmmoKind[] = ['boulder', 'cluster', 'bomb'];
      return loadout[selectedSlot] ?? 'boulder';
    }
    return activeCastle?.ammoLoadout[selectedSlot] ?? 'boulder';
  }, [activeCastle, archTesting, selectedSlot]);

  // Fetch initial data & signal Devvit Journey start
  useEffect(() => {
    let active = true;
    void telemetry.appReady().catch(() => {});
    void telemetry.startJourney().catch(() => {});
    fetch('/api/init')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('no api'))))
      .then((data: InitSiegePayload) => {
        if (active) {
          const initialCastle =
            data.mode === 'custom' && data.customCastle ? data.customCastle : data.daily?.castle;
          if (initialCastle) {
            setAim(getStartingAim(initialCastle.id, data.daily?.dayNumber));
          }
          setInit(data);
          if (data.progress.completed && data.daily?.date) {
            setClearedDates((prev) =>
              prev.includes(data.daily!.date) ? prev : [...prev, data.daily!.date]
            );
          }
        }
      })
      .catch(() => {
        if (active) {
          const fallback = makeLocalFallback(getTodayUTC());
          if (fallback.daily?.castle) {
            setAim(getStartingAim(fallback.daily.castle.id, fallback.daily.dayNumber));
          }
          setInit(fallback);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const submitSiegeResult = useCallback(
    async (
      finalShots: ShotRecord[],
      crownsClaimed: number,
      crownsTotal: number,
      destructionPct: number,
      nextAttempts: number
    ) => {
      if (!init || !activeCastle) return;
      const computed = computeSiegeScore(
        crownsClaimed,
        crownsTotal,
        Math.max(1, finalShots.length),
        activeCastle.ammoLoadout.length,
        destructionPct,
        finalShots
      );
      setRoundScore(computed);

      try {
        let finalScore = computed;
        const res = await fetch('/api/submit-siege', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            date: init.daily?.date ?? getTodayUTC(),
            customCastleId: init.mode === 'custom' ? init.customCastle?.id : undefined,
            shots: finalShots,
            crownsClaimed,
            destructionPct,
            attempts: nextAttempts,
          }),
        });
        if (res.ok) {
          const data = (await res.json()) as SubmitSiegeResponse;
          finalScore = data.score;
          setRoundScore(data.score);
          setInit((prev) =>
            prev
              ? {
                  ...prev,
                  progress: data.progress,
                  streak: data.streak,
                  topReplays: data.topReplays,
                  leaderboard: data.leaderboard,
                }
              : prev
          );
        }
        void telemetry
          .endJourney({
            complete: crownsClaimed >= crownsTotal,
            game: {
              win: crownsClaimed >= crownsTotal,
              score: finalScore,
            },
          })
          .catch(() => {});
      } catch {
        // Standalone fallback local progress update
        const cleared = crownsClaimed >= crownsTotal;
        void telemetry
          .endJourney({
            complete: cleared,
            game: { win: cleared, score: computed },
          })
          .catch(() => {});
        setInit((prev) => {
          if (!prev) return prev;
          const p = prev.progress;
          const better = computed >= p.bestScore;
          return {
            ...prev,
            progress: {
              completed: p.completed || cleared,
              attempts: nextAttempts,
              bestScore: better ? computed : p.bestScore,
              bestCrowns: Math.max(p.bestCrowns, crownsClaimed),
              fewestShots: cleared ? Math.min(p.fewestShots, finalShots.length) : p.fewestShots,
              bestDestructionPct: Math.max(p.bestDestructionPct, destructionPct),
              bestShots: better ? finalShots : p.bestShots,
            },
          };
        });
      }
    },
    [activeCastle, init]
  );

  // Ref for latest submit callback so SiegeEngine mounts cleanly once
  const onSettledLatestRef = useRef<
    (stats: { crownsClaimed: number; crownsTotal: number; destructionPct: number }) => void
  >(() => {});

  useEffect(() => {
    onSettledLatestRef.current = ({ crownsClaimed, crownsTotal, destructionPct }) => {
      const committedShot = activeShotRef.current;
      const updatedShots = committedShot
        ? [...shotsFiredRef.current, committedShot]
        : [...shotsFiredRef.current];
      shotsFiredRef.current = updatedShots;
      activeShotRef.current = null;
      setShotsFired(updatedShots);

      const cleared = crownsClaimed >= crownsTotal && crownsTotal > 0;

      if (archTestingRef.current) {
        if (cleared) {
          setArchProofShots(updatedShots);
          siegeAudio.playVictory();
          showToast(`Verified in ${updatedShots.length} shot(s)! Ready to publish!`);
        } else if (updatedShots.length >= 3) {
          showToast('Out of shots — tap Reset Test or adjust your castle!');
        } else {
          const nextSlot = [0, 1, 2].find((i) => i !== selectedSlot && !usedSlots[i]);
          if (nextSlot !== undefined) setSelectedSlot(nextSlot);
        }
        return;
      }

      if (watchingReplay) {
        return;
      }

      if (cleared) {
        if (!victoryAudioPlayedRef.current) {
          victoryAudioPlayedRef.current = true;
          siegeAudio.playVictory();
        }
        const curDate = init?.daily?.date;
        if (curDate) {
          setClearedDates((prev) => (prev.includes(curDate) ? prev : [...prev, curDate]));
        }
        const nextAtt = attempts + 1;
        setAttempts(nextAtt);
        void submitSiegeResult(updatedShots, crownsClaimed, crownsTotal, destructionPct, nextAtt);
        setModal('victory');
      } else if (updatedShots.length >= (activeCastle?.ammoLoadout.length ?? 3)) {
        const nextAtt = attempts + 1;
        setAttempts(nextAtt);
        void submitSiegeResult(updatedShots, crownsClaimed, crownsTotal, destructionPct, nextAtt);
        setModal('victory');
      } else {
        // Record progress milestone & select next unused ammo slot automatically
        const pctProgress = Math.min(
          0.95,
          Math.max(0.25, crownsClaimed / Math.max(1, crownsTotal), updatedShots.length / 3)
        );
        void telemetry
          .progress({
            progress: Number(pctProgress.toFixed(2)),
            action: 'shot_settled',
            actionDetails: `shot_${updatedShots.length}`,
          })
          .catch(() => {});
        const nextSlot = [0, 1, 2].find(
          (i) => i !== selectedSlot && !usedSlots[i]
        );
        if (nextSlot !== undefined) setSelectedSlot(nextSlot);
      }
    };
  }, [
    activeCastle?.ammoLoadout.length,
    attempts,
    init?.daily?.date,
    selectedSlot,
    showToast,
    submitSiegeResult,
    usedSlots,
    watchingReplay,
  ]);

  // Mount Three.js SiegeEngine once
  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;
    const engine = new SiegeEngine(el, {
      onStateChange: (st) => setHudStats(st),
      onShotSettled: (stats) => onSettledLatestRef.current(stats),
      onArchitectPlace: (blocks) => {
        setArchBlocks(blocks);
        setArchProofShots(null);
      },
      onAimTarget: (t) => setAimTarget(t),
      onEventPopup: (label, color) => {
        const id = Date.now() + Math.random();
        setEventPopup({ id, label, color });
        window.setTimeout(() => {
          setEventPopup((prev) => (prev?.id === id ? null : prev));
        }, 1350);
      },
    });
    engineRef.current = engine;
    return () => {
      replayCancelRef.current = true;
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  const resetFortress = useCallback(
    (castleToLoad?: CastleDef, aimOverride?: { yaw: number; pitch: number; power: number }) => {
      const target = castleToLoad ?? activeCastle;
      const engine = engineRef.current;
      if (!target || !engine) return;
      const nextAim = aimOverride ?? aim;
      replayCancelRef.current = true;
      setWatchingReplay(null);
      victoryAudioPlayedRef.current = false;
      activeShotRef.current = null;
      shotsFiredRef.current = [];
      setShotsFired([]);
      setUsedSlots([false, false, false]);
      setSelectedSlot(0);
      setRoundScore(null);
      setReported(false);
      setModal('none');
      setOrbitOn(false);
      engine.setOrbitMode(false);
      engine.loadCastle(target);
      engine.setAim({
        ammo: target.ammoLoadout[0] ?? 'boulder',
        yaw: nextAim.yaw,
        pitch: nextAim.pitch,
        power: nextAim.power,
      });
      void telemetry.startJourney().catch(() => {});
    },
    [activeCastle, aim]
  );

  // Load daily/custom castle into engine when init changes
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || !activeCastle) return;
    const startAim = getStartingAim(activeCastle.id, init?.daily?.dayNumber);
    engine.loadCastle(activeCastle);
    engine.setAim({
      ammo: activeCastle.ammoLoadout[0] ?? 'boulder',
      yaw: startAim.yaw,
      pitch: startAim.pitch,
      power: startAim.power,
    });
  }, [activeCastle, init?.daily?.dayNumber]);

  // Sync aim with Three.js catapult + arc dots (including Architect Test mode!)
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || (modal === 'architect' && !archTesting)) return;
    if (!hudStats.projectileFlying) {
      engine.setAim({ ammo: currentAmmo, ...aim }, true);
    }
  }, [aim, archTesting, currentAmmo, hudStats.projectileFlying, modal]);

  const handleFire = useCallback(() => {
    const engine = engineRef.current;
    if (!engine || !activeCastle) return;

    // If Cluster is flying mid-air, Fire button doubles as instant Split!
    if (hudStats.projectileFlying && hudStats.canSplit) {
      const splitSec = engine.triggerMidAirSplit();
      if (splitSec !== null && activeShotRef.current) {
        activeShotRef.current.splitAtSec = splitSec;
        void telemetry.interaction({ action: 'cluster_split', actionDetails: 'button' }).catch(() => {});
      }
      return;
    }

    if (hudStats.projectileFlying) return;
    if (usedSlots[selectedSlot]) return;

    const shot: ShotRecord = {
      ammo: currentAmmo,
      yaw: aim.yaw,
      pitch: aim.pitch,
      power: aim.power,
    };
    activeShotRef.current = shot;
    setHasEverFired(true);
    setMenuOpen(false);
    setOrbitOn(false);
    setUsedSlots((prev) => prev.map((u, idx) => (idx === selectedSlot ? true : u)));
    void telemetry.interaction({ action: 'shot_fired', actionDetails: currentAmmo }).catch(() => {});
    engine.fire(shot);
  }, [activeCastle, aim, currentAmmo, hudStats.canSplit, hudStats.projectileFlying, selectedSlot, usedSlots]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNextCountdown(getTimeUntilNextUTC());
    }, 60000);
    return () => window.clearInterval(timer);
  }, []);

  // Keyboard controls: Space to fire/split, Arrows/WASD to fine-tune aim, Q/E for power
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (modal !== 'none' && !(modal === 'architect' && archTesting)) return;
      const tag = (e.target as HTMLElement | null)?.tagName?.toUpperCase();
      if (tag && ['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) return;
      if (e.code === 'Space') {
        e.preventDefault();
        handleFire();
        return;
      }
      if (hudStats.projectileFlying) return;
      if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
        e.preventDefault();
        setAim((prev) => ({ ...prev, yaw: Math.max(-0.56, prev.yaw - 0.025) }));
      } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
        e.preventDefault();
        setAim((prev) => ({ ...prev, yaw: Math.min(0.56, prev.yaw + 0.025) }));
      } else if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') {
        e.preventDefault();
        setAim((prev) => ({ ...prev, pitch: Math.min(0.82, prev.pitch + 0.022) }));
      } else if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') {
        e.preventDefault();
        setAim((prev) => ({ ...prev, pitch: Math.max(0.18, prev.pitch - 0.022) }));
      } else if (e.key === 'e' || e.key === 'E' || e.key === '=' || e.key === '+') {
        e.preventDefault();
        setAim((prev) => ({ ...prev, power: Math.min(1.0, prev.power + 0.04) }));
      } else if (e.key === 'q' || e.key === 'Q' || e.key === '-') {
        e.preventDefault();
        setAim((prev) => ({ ...prev, power: Math.max(0.35, prev.power - 0.04) }));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [archTesting, handleFire, hudStats.projectileFlying, modal]);

  // Watch #1 (or any) 3D Siege Replay
  const playReplay = useCallback(
    async (replay: SiegeReplay) => {
      const engine = engineRef.current;
      if (!engine || !activeCastle || replay.shots.length === 0) return;

      replayCancelRef.current = true;
      await new Promise((r) => setTimeout(r, 40));

      replayCancelRef.current = false;
      setModal('none');
      setOrbitOn(false);
      setWatchingReplay(replay.username);
      engine.setOrbitMode(false);
      engine.loadCastle(activeCastle);
      void telemetry.interaction({ action: 'replay_watch', actionDetails: `shots_${replay.shotsUsed}` }).catch(() => {});
      showToast(`Watching ${replay.username}'s ${replay.shotsUsed}-shot siege!`);

      for (let i = 0; i < replay.shots.length; i++) {
        if (replayCancelRef.current) return;
        const shot = replay.shots[i]!;
        engine.fire(shot);
        if (shot.ammo === 'cluster' && shot.splitAtSec) {
          const splitDelay = Math.max(120, shot.splitAtSec * 1000);
          window.setTimeout(() => {
            if (!replayCancelRef.current) {
              engine.triggerMidAirSplit();
            }
          }, splitDelay);
        }
        // Wait for shot to settle cleanly before firing next
        await new Promise<void>((resolve) => {
          const check = window.setInterval(() => {
            if (replayCancelRef.current) {
              window.clearInterval(check);
              resolve();
            }
          }, 120);
          window.setTimeout(() => {
            window.clearInterval(check);
            resolve();
          }, 3600);
        });
      }

      if (!replayCancelRef.current) {
        setWatchingReplay(null);
      }
    },
    [activeCastle, showToast]
  );

  // Canvas pointer gestures (Aim drag / Orbit drag / Architect drag-to-orbit + tap-to-place)
  const onCanvasPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    setMenuOpen(false);
    const engine = engineRef.current;
    if (!engine) return;

    if (hudStats.projectileFlying && hudStats.canSplit) {
      const splitSec = engine.triggerMidAirSplit();
      if (splitSec !== null && activeShotRef.current) {
        activeShotRef.current.splitAtSec = splitSec;
        void telemetry.interaction({ action: 'cluster_split', actionDetails: 'mid_air' }).catch(() => {});
      }
      return;
    }

    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { x: e.clientX, y: e.clientY, moved: false };
  };

  const onCanvasPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const engine = engineRef.current;
    if (!engine) return;

    const isArchitectEdit = modal === 'architect' && !archTesting;
    if (isArchitectEdit && !dragRef.current) {
      engine.hoverArchitect(e.clientX, e.clientY);
      return;
    }

    if (!dragRef.current) return;
    const dx = e.clientX - dragRef.current.x;
    const dy = e.clientY - dragRef.current.y;
    dragRef.current.x = e.clientX;
    dragRef.current.y = e.clientY;
    if (Math.abs(dx) + Math.abs(dy) > 3) dragRef.current.moved = true;

    if (isArchitectEdit || orbitOn) {
      if (dragRef.current.moved) {
        engine.orbitBy(dx, dy);
      }
    } else if (!hudStats.projectileFlying) {
      setAim((prev) => ({
        yaw: Math.max(-0.56, Math.min(0.56, prev.yaw + dx * 0.0026)),
        pitch: Math.max(0.18, Math.min(0.82, prev.pitch - dy * 0.0025)),
        power: prev.power,
      }));
    }
  };

  const onCanvasPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const wasDrag = dragRef.current;
    dragRef.current = null;
    if (modal === 'architect' && !archTesting && wasDrag && !wasDrag.moved) {
      engineRef.current?.tapArchitect(e.clientX, e.clientY);
    }
  };

  const loadArchiveDate = async (date: string) => {
    setModal('none');
    try {
      const res = await fetch(`/api/init?date=${encodeURIComponent(date)}`);
      if (!res.ok) throw new Error('no api');
      const data = (await res.json()) as InitSiegePayload;
      const startAim = data.daily
        ? getStartingAim(data.daily.castle.id, data.daily.dayNumber)
        : undefined;
      if (startAim) setAim(startAim);
      setInit(data);
      if (data.daily) {
        resetFortress(data.daily.castle, startAim);
        showToast(`🏰 ${data.daily.castle.name} (${data.daily.castle.difficulty ?? 'Medium'})`);
      }
    } catch {
      const fallback = makeLocalFallback(date);
      const startAim = fallback.daily
        ? getStartingAim(fallback.daily.castle.id, fallback.daily.dayNumber)
        : undefined;
      if (startAim) setAim(startAim);
      setInit(fallback);
      if (fallback.daily) {
        resetFortress(fallback.daily.castle, startAim);
        showToast(`🏰 ${fallback.daily.castle.name} (${fallback.daily.castle.difficulty ?? 'Medium'})`);
      }
    }
  };

  const castleTotal = Math.max(1, Math.min(5, init?.recentDates?.length ?? 5));
  const castlesCleared = Math.min(clearedDates.length, castleTotal);

  const playNextFortress = () => {
    const recent = init?.recentDates?.length ? init.recentDates : getRecentDates(5);
    const dates = recent.slice(0, 5);
    const curDate = init?.daily?.date;
    // Prefer next uncleared fortress; otherwise cycle cleanly through all 5 archetypes
    const curIdx = curDate ? dates.indexOf(curDate) : -1;
    const ordered =
      curIdx >= 0 ? [...dates.slice(curIdx + 1), ...dates.slice(0, curIdx)] : dates;
    const nextDate = ordered.find((d) => !clearedDates.includes(d)) ?? ordered[0] ?? dates[0];
    if (nextDate) {
      void loadArchiveDate(nextDate);
    }
  };

  const buildSiegeReport = (): string => {
    if (!init || !activeCastle) return '';
    const crowns = hudStats.crownsClaimed || init.progress.bestCrowns;
    const total = activeCastle.crownCount;
    const used = shotsFired.length || Math.min(3, init.progress.fewestShots);
    const sc = roundScore ?? init.progress.bestScore;
    const badge = crowns >= total && used === 1 ? '🔥 1-SHOT COLLAPSE!' : crowns >= total ? '⚔️ FORTRESS CLEARED!' : '🏰 SIEGE REPORT';
    const crownBar = '👑'.repeat(crowns) + '▫️'.repeat(Math.max(0, total - crowns));
    const header =
      init.mode === 'custom'
        ? `⚔️ **SIEGE DAY Architect** — "${activeCastle.name}"`
        : `🏰 **SIEGE DAY #${init.daily?.dayNumber}** — ${activeCastle.name}`;
    return [
      header,
      `${badge} ${crownBar} (${used}/3 shots • ${hudStats.destructionPct}% rubble)`,
      `🏆 **${sc} pts**${init.streak > 0 ? ` • 🔥 ${init.streak}d streak` : ''}`,
    ].join('\n');
  };

  const handleShareComment = async () => {
    const text = buildSiegeReport();
    setSharing(true);
    try {
      const res = await fetch('/api/share-comment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      });
      if (res.ok) {
        setReported(true);
        void telemetry.interaction({ action: 'share_comment', actionDetails: init?.mode ?? 'daily' }).catch(() => {});
        showToast('Siege Report posted to Reddit comments!');
      } else {
        await navigator.clipboard?.writeText(text);
        showToast('Copied Siege Report to clipboard!');
      }
    } catch {
      await navigator.clipboard?.writeText(text);
      showToast('Copied Siege Report to clipboard!');
    } finally {
      setSharing(false);
    }
  };

  const handleChallengeFriend = async () => {
    if (!init || !activeCastle) return;
    const crowns = hudStats.crownsClaimed || init.progress.bestCrowns;
    const total = activeCastle.crownCount;
    const used = shotsFired.length || Math.min(3, init.progress.fewestShots);
    const sc = roundScore ?? init.progress.bestScore;
    const data = encodeChallengeData({
      username: init.username,
      score: sc,
      crowns,
      totalCrowns: total,
      shotsUsed: used,
      dayNumber: init.daily?.dayNumber,
      castleName: activeCastle.name,
    });
    const label =
      init.mode === 'custom'
        ? `SIEGE DAY "${activeCastle.name}"`
        : `SIEGE DAY #${init.daily?.dayNumber ?? ''}`;
    const text = `⚔️ I scored ${sc.toLocaleString()} pts (${crowns}/${total} 👑 in ${used} shot${used === 1 ? '' : 's'}) on ${label}! Think you can beat my siege?`;

    void telemetry
      .interaction({ action: 'share_sheet', actionDetails: crowns >= total ? 'win' : 'attempt' })
      .catch(() => {});
    try {
      await showShareSheet({
        title: `Challenge on ${label}`,
        text,
        data,
      });
    } catch {
      await navigator.clipboard?.writeText(text);
      showToast('Copied friend challenge to clipboard!');
    }
  };

  const handleSubscribe = async () => {
    if (subscribed || subscribing) return;
    setSubscribing(true);
    try {
      const res = await fetch('/api/subscribe', { method: 'POST' });
      if (res.ok) {
        setSubscribed(true);
        void telemetry.interaction({ action: 'subscribe', actionDetails: 'victory_cta' }).catch(() => {});
        showToast(`Joined r/${init?.subredditName ?? 'this subreddit'} for daily castles!`);
      } else {
        if (init?.subredditName) {
          try {
            navigateTo(`https://www.reddit.com/r/${init.subredditName}`);
          } catch {
            // ignore outside Reddit
          }
        }
        showToast('Join from the subreddit header when playing on Reddit!');
      }
    } catch {
      if (init?.subredditName) {
        try {
          navigateTo(`https://www.reddit.com/r/${init.subredditName}`);
        } catch {
          // ignore outside Reddit
        }
      }
      showToast('Join from the subreddit header when playing on Reddit!');
    } finally {
      setSubscribing(false);
    }
  };

  const enterArchitect = () => {
    const engine = engineRef.current;
    if (!engine) return;
    replayCancelRef.current = true;
    archTestingRef.current = false;
    setArchTesting(false);
    setArchProofShots(null);
    setOrbitOn(false);
    setModal('architect');
    engine.setArchitectMode(true, archBlocks, archTheme);
    engine.setArchitectTool(archTool);
    void telemetry.interaction({ action: 'architect_open', actionDetails: 'builder' }).catch(() => {});
  };

  const exitArchitect = () => {
    const engine = engineRef.current;
    if (!engine) return;
    archTestingRef.current = false;
    setArchTesting(false);
    engine.setArchitectMode(false);
    setModal('none');
    if (activeCastle) resetFortress(activeCastle);
  };

  const startArchitectTest = useCallback(
    (blocksToTest: CastleBlockDef[]) => {
      const engine = engineRef.current;
      if (!engine) return;
      const crownCount = blocksToTest.filter((b) => b.material === 'crown').length;
      if (blocksToTest.length < 3 || crownCount < 1) {
        showToast('Place at least 3 blocks and 1 Golden Crown before testing!');
        return;
      }
      const draftCastle: CastleDef = {
        id: 'architect-test',
        name: archName,
        subtitle: 'Proof Test',
        theme: archTheme,
        ammoLoadout: ['boulder', 'cluster', 'bomb'],
        blocks: blocksToTest,
        crownCount,
      };
      archTestingRef.current = true;
      setArchTesting(true);
      setArchProofShots(null);
      setUsedSlots([false, false, false]);
      setSelectedSlot(0);
      activeShotRef.current = null;
      shotsFiredRef.current = [];
      setShotsFired([]);
      setOrbitOn(false);
      engine.setArchitectMode(false);
      engine.setOrbitMode(false);
      engine.loadCastle(draftCastle);
      engine.setAim({ ammo: 'boulder', ...aim }, true);
    },
    [aim, archName, archTheme, showToast]
  );

  const toggleArchitectTest = () => {
    const engine = engineRef.current;
    if (!engine) return;
    if (!archTesting) {
      startArchitectTest(archBlocks);
    } else {
      archTestingRef.current = false;
      setArchTesting(false);
      engine.setArchitectMode(true, archBlocks, archTheme);
      engine.setArchitectTool(archTool);
    }
  };

  const loadArchitectPreset = (preset: 'starter' | 'spire' | 'clear') => {
    const next =
      preset === 'starter'
        ? starterArchitectBlocks()
        : preset === 'spire'
          ? tntSpireArchitectBlocks()
          : [];
    setArchBlocks(next);
    setArchProofShots(null);
    engineRef.current?.setArchitectMode(true, next, archTheme);
    engineRef.current?.setArchitectTool(archTool);
  };

  const handlePublishCastle = async () => {
    if (!archProofShots || archProofShots.length === 0) {
      showToast('Demolish all crowns in Test mode first to verify your castle!');
      return;
    }
    setPublishing(true);
    try {
      const res = await fetch('/api/create-custom', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: archName,
          theme: archTheme,
          blocks: archBlocks,
          proofShots: archProofShots,
        }),
      });
      if (!res.ok) {
        const err = (await res.json()) as { message?: string };
        showToast(err.message ?? 'Could not publish castle');
        return;
      }
      const data = (await res.json()) as CreateCustomCastleResponse;
      void telemetry
        .interaction({
          action: 'architect_publish',
          actionDetails: `shots_${archProofShots.length}`,
        })
        .catch(() => {});
      showToast('Castle published to subreddit! Opening post...');
      exitArchitect();
      try {
        navigateTo(data.postUrl);
      } catch {
        window.open(data.postUrl, '_blank');
      }
    } catch {
      showToast('Publishing requires running inside Reddit Devvit');
    } finally {
      setPublishing(false);
    }
  };

  const topReplay = init?.topReplays[0];

  return (
    <div className="relative w-full h-full overflow-hidden select-none">
      {/* FULL-BLEED 100% 3D THREE.JS VIEWPORT */}
      <div
        ref={mountRef}
        onPointerDown={onCanvasPointerDown}
        onPointerMove={onCanvasPointerMove}
        onPointerUp={onCanvasPointerUp}
        onPointerCancel={() => {
          dragRef.current = null;
        }}
        className="fixed inset-0 w-full h-full cursor-grab active:cursor-grabbing"
      />

      {/* DIEGETIC TOP-LEFT CREST (Floating over 3D sky, zero mobile overlap) */}
      {activeCastle && (() => {
        const shotsRemaining = usedSlots.filter((u) => !u).length;
        return (
          <div className="fixed top-3 left-3 z-20 flex flex-col items-start sm:flex-row sm:items-center gap-1.5 max-w-[calc(100%-10.25rem)] sm:max-w-[calc(100%-14rem)] pointer-events-none">
            <div className="px-2.5 sm:px-3 py-1.5 rounded-xl bg-[#2c1d12]/88 border border-[#d4a853]/70 text-[#fde68a] shadow-lg backdrop-blur-sm max-w-full min-w-0">
              <div className="text-[10px] font-black tracking-wider uppercase opacity-85 truncate">
                {modal === 'architect'
                  ? '🔨 Architect Studio'
                  : watchingReplay
                    ? `👑 Replay: ${watchingReplay}`
                    : init?.mode === 'custom' && init.customCastle
                      ? `⚔️ Built by u/${init.customCastle.creator}`
                      : init?.daily
                        ? (
                          <>
                            🏰 Day #{init.daily.dayNumber}
                            <span className="sm:hidden"> • {formatShortDate(init.daily.date)}</span>
                            <span className="hidden sm:inline"> • {formatDisplayDate(init.daily.date)}</span>
                            {activeCastle.parShots ? ` • Par ${activeCastle.parShots}` : ''}
                          </>
                        )
                        : `🏰 ${SKY_THEMES[activeCastle.theme].name}`}
              </div>
              <div className="text-xs sm:text-sm font-black text-[#fff8e7] leading-tight truncate">
                {modal === 'architect' ? archName : activeCastle.name}
              </div>
            </div>

            <div className="px-2.5 py-1.5 rounded-xl bg-[#f5ecd7]/92 border-2 border-[#b48a46] text-[#2c1d12] font-black text-xs shadow-lg flex items-center gap-1.5 shrink-0">
              <span>
                👑 {hudStats.crownsClaimed}/{hudStats.crownsTotal}
              </span>
              <span className="opacity-35">|</span>
              <span>💥 {hudStats.destructionPct}%</span>
              {(modal === 'none' || archTesting) && (
                <>
                  <span className="opacity-35">|</span>
                  <span className={shotsRemaining === 1 ? 'text-[#b91c1c]' : ''} title="Shots remaining">
                    🎯 {shotsRemaining}
                  </span>
                </>
              )}
            </div>
          </div>
        );
      })()}

      {/* DIEGETIC TOP-RIGHT UTILITY PILLS (Focused during play; Castles directly accessible!) */}
      <div className="fixed top-3 right-3 z-20 flex items-center gap-1.5">
        {modal !== 'architect' ? (
          <>
            <button
              onClick={() => {
                setMenuOpen(false);
                setModal('archive');
              }}
              className="px-2.5 py-1.5 rounded-xl text-xs font-extrabold border shadow cursor-pointer transition bg-[#fde68a] border-[#855209] text-[#2c1d12] hover:brightness-105"
              title="Play all 5 Fortress Archetypes & 7-Day Archive"
            >
              🏰<span className="hidden sm:inline"> Castles</span> ({castlesCleared}/{castleTotal})
            </button>
            <button
              onClick={() => {
                const next = !orbitOn;
                setOrbitOn(next);
                setMenuOpen(false);
                engineRef.current?.setOrbitMode(next);
              }}
              className={`px-2.5 py-1.5 rounded-xl text-xs font-extrabold border shadow cursor-pointer transition ${
                orbitOn
                  ? 'bg-[#fde68a] border-[#855209] text-[#2c1d12]'
                  : 'bg-[#2c1d12]/85 border-[#d4a853]/50 text-[#f5ecd7] hover:bg-[#3e2919]'
              }`}
              title="Toggle 360° Free Orbit Camera"
            >
              🔄<span className="hidden sm:inline"> Orbit</span>
            </button>
            <button
              onClick={() => {
                const next = !muted;
                siegeAudio.muted = next;
                setMuted(next);
              }}
              className="px-2.5 py-1.5 rounded-xl text-xs bg-[#2c1d12]/85 border border-[#d4a853]/50 text-white shadow cursor-pointer"
              aria-label={muted ? 'Unmute audio' : 'Mute audio'}
            >
              {muted ? '🔇' : '🔊'}
            </button>
            <button
              onClick={() => setMenuOpen((prev) => !prev)}
              className={`px-2.5 py-1.5 rounded-xl text-xs font-black border shadow cursor-pointer transition ${
                menuOpen
                  ? 'bg-[#fde68a] border-[#855209] text-[#2c1d12]'
                  : 'bg-[#2c1d12]/85 border-[#d4a853]/50 text-[#fde68a] hover:bg-[#3e2919]'
              }`}
              aria-label="More options"
              title="Leaderboard, Replays, Archive & Builder"
            >
              ☰
            </button>
          </>
        ) : (
          <>
            <button
              onClick={() => {
                const next = !muted;
                siegeAudio.muted = next;
                setMuted(next);
              }}
              className="px-2.5 py-1.5 rounded-xl text-xs bg-[#2c1d12]/85 border border-[#d4a853]/50 text-white shadow cursor-pointer"
              aria-label={muted ? 'Unmute audio' : 'Mute audio'}
            >
              {muted ? '🔇' : '🔊'}
            </button>
            <button
              onClick={exitArchitect}
              className="px-3 py-1.5 rounded-xl text-xs font-black bg-[#f5ecd7] border-2 border-[#b48a46] text-[#2c1d12] shadow cursor-pointer"
            >
              ← Back to Daily
            </button>
          </>
        )}
      </div>

      {/* INCOMING FRIEND CHALLENGE BANNER */}
      {friendChallenge && !challengeDismissed && modal === 'none' && !archTesting && (
        <div className="fixed top-16 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 px-3 py-1 rounded-full bg-[#2c1d12]/92 border border-[#fde68a]/80 text-[#fde68a] text-[11px] font-black shadow-lg">
          <span>
            ⚔️ Challenge: Beat u/{friendChallenge.username}&apos;s {friendChallenge.score.toLocaleString()} pts (
            {friendChallenge.shotsUsed}-shot)
          </span>
          <button
            onClick={() => setChallengeDismissed(true)}
            className="text-white/70 hover:text-white cursor-pointer"
            aria-label="Dismiss challenge banner"
          >
            ✕
          </button>
        </div>
      )}

      {/* COMPACT DROPDOWN MENU FOR SECONDARY ACTIONS */}
      {menuOpen && modal !== 'architect' && (
        <div className="fixed top-14 right-3 z-30 w-48 rounded-2xl bg-[#2c1d12]/95 border-2 border-[#d4a853]/75 shadow-2xl backdrop-blur-md p-1.5 flex flex-col gap-1">
          <button
            onClick={() => {
              setMenuOpen(false);
              setModal('leaderboard');
            }}
            className="w-full px-3 py-2 rounded-xl text-left text-xs font-extrabold text-[#fde68a] hover:bg-white/10 cursor-pointer"
          >
            🏆 Leaderboard
          </button>
          {topReplay && (
            <button
              onClick={() => {
                setMenuOpen(false);
                void playReplay(topReplay);
              }}
              className="w-full px-3 py-2 rounded-xl text-left text-xs font-extrabold text-[#fff8e7] hover:bg-white/10 cursor-pointer"
            >
              👑 #1 Replay
            </button>
          )}
          <button
            onClick={() => {
              setMenuOpen(false);
              setModal('archive');
            }}
            className="w-full px-3 py-2 rounded-xl text-left text-xs font-extrabold text-[#f5ecd7] hover:bg-white/10 cursor-pointer"
          >
            📅 7-Day Archive
          </button>
          <button
            onClick={() => {
              setMenuOpen(false);
              enterArchitect();
            }}
            className="w-full px-3 py-2 rounded-xl text-left text-xs font-black bg-[#f5ecd7]/95 text-[#2c1d12] hover:bg-white cursor-pointer"
          >
            🔨 Build Castle
          </button>
        </div>
      )}

      {/* BOTTOM FLOATING SIEGE CONTROLS (During active play or Architect Test) */}
      {activeCastle && (modal === 'none' || (modal === 'architect' && archTesting)) && (
        <div className="fixed bottom-3 left-1/2 -translate-x-1/2 z-20 w-[calc(100%-1.5rem)] max-w-2xl flex flex-col items-center gap-2 pointer-events-none">
          {hudStats.projectileFlying && hudStats.canSplit && (
            <div className="px-3.5 py-1 rounded-full bg-sky-400/95 border border-sky-100 text-slate-950 text-[11px] font-black tracking-wide shadow-lg animate-pulse text-center">
              ⚡ TAP ANYWHERE MID-AIR TO SPLIT ×3!
            </div>
          )}

          {!hudStats.projectileFlying &&
            (() => {
              const isFirstShotAiming =
                !hasEverFired &&
                !watchingReplay &&
                shotsFired.length === 0 &&
                !usedSlots.some(Boolean);
              if (aimTarget === 'water') {
                return (
                  <div className="px-3 py-1 rounded-full bg-sky-950/90 border border-sky-400/75 text-[11px] font-bold text-sky-100 shadow-lg backdrop-blur-sm text-center">
                    🌊 Overshooting island — drag down or lower PWR
                  </div>
                );
              }
              if (aimTarget && aimTarget !== 'ground') {
                const targetLabel =
                  aimTarget === 'tnt'
                    ? '🧨 TNT LOCKED!'
                    : aimTarget === 'crown'
                      ? '👑 CROWN TARGET!'
                      : aimTarget === 'wood'
                        ? '🪵 TIMBER HIT'
                        : '🧱 STONE WALL';
                return (
                  <div
                    className={`px-3 py-1 rounded-full border text-[11px] font-black tracking-wide shadow-lg backdrop-blur-sm text-center ${
                      aimTarget === 'tnt'
                        ? 'bg-red-950/90 border-red-400 text-red-200 animate-pulse'
                        : aimTarget === 'crown'
                          ? 'bg-amber-950/90 border-amber-300 text-amber-200 animate-pulse'
                          : aimTarget === 'wood'
                            ? 'bg-[#2c1d12]/85 border-amber-500/60 text-amber-200'
                            : 'bg-slate-900/85 border-slate-400/60 text-slate-200'
                    }`}
                  >
                    {targetLabel}
                    {currentAmmo === 'cluster' ? (
                      <span className="font-semibold opacity-95">
                        {' '}
                        • 💥 FIRE, then tap mid-air to split ×3!
                      </span>
                    ) : (
                      isFirstShotAiming && (
                        <span className="font-semibold opacity-90">
                          {' '}
                          • Drag anywhere to move 🎯 onto 🧨 TNT or 👑
                        </span>
                      )
                    )}
                  </div>
                );
              }
              if (currentAmmo === 'cluster') {
                return (
                  <div className="px-3 py-1 rounded-full bg-sky-950/90 border border-sky-400/75 text-[11px] font-bold text-sky-100 shadow-lg backdrop-blur-sm text-center">
                    💥 Split ×3 — FIRE, then tap anywhere mid-air to split into 3!
                  </div>
                );
              }
              return (
                <div className="px-3 py-1 rounded-full bg-[#2c1d12]/80 border border-[#d4a853]/40 text-[11px] font-semibold text-[#fde68a] shadow text-center">
                  {isFirstShotAiming
                    ? 'Drag anywhere to aim • Move 🎯 onto 🧨 TNT or 👑'
                    : `${AMMO_INFO[currentAmmo].icon} ${AMMO_INFO[currentAmmo].hint}`}
                </div>
              );
            })()}

          <div className="w-full pointer-events-auto px-3 py-2.5 rounded-2xl bg-[#2c1d12]/90 border-2 border-[#d4a853]/70 shadow-2xl backdrop-blur-md flex flex-wrap items-center justify-between gap-2.5">
            {/* 3 Ammo Loadout Slots */}
            <div className="flex items-center gap-1.5">
              {(archTesting ? (['boulder', 'cluster', 'bomb'] as AmmoKind[]) : activeCastle.ammoLoadout).map(
                (ammo, idx) => {
                  const used = usedSlots[idx];
                  const selected = selectedSlot === idx;
                  const meta = AMMO_INFO[ammo];
                  return (
                    <button
                      key={idx}
                      disabled={used || hudStats.projectileFlying}
                      onClick={() => setSelectedSlot(idx)}
                      className={`px-2.5 py-1.5 rounded-xl text-xs font-extrabold border transition flex items-center gap-1.5 ${
                        used
                          ? 'bg-black/30 border-white/10 text-white/30 line-through cursor-not-allowed'
                          : selected
                            ? 'bg-[#fde68a] border-amber-700 text-[#2c1d12] shadow scale-105 cursor-pointer'
                            : 'bg-white/10 border-white/20 text-[#fdf6e3] hover:bg-white/20 cursor-pointer'
                      }`}
                      title={meta.hint}
                    >
                      <span>{meta.icon}</span>
                      <span className="hidden sm:inline">{meta.name}</span>
                    </button>
                  );
                }
              )}
            </div>

            {/* Power Slider */}
            <div className="flex items-center gap-2 text-[11px] font-bold text-[#fde68a]">
              <span>PWR</span>
              <input
                type="range"
                min={35}
                max={100}
                value={Math.round(aim.power * 100)}
                disabled={hudStats.projectileFlying}
                onChange={(e) =>
                  setAim((prev) => ({ ...prev, power: Number(e.target.value) / 100 }))
                }
                className="w-20 sm:w-28 accent-[#f59e0b] cursor-pointer"
              />
              <span className="w-8 text-right">{Math.round(aim.power * 100)}%</span>
            </div>

            {/* Action Buttons: FIRE / SPLIT / NEXT / RESET */}
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => {
                  if (archTesting) {
                    startArchitectTest(archBlocks);
                  } else {
                    resetFortress();
                  }
                }}
                className="px-2.5 py-2 rounded-xl text-xs font-bold bg-white/10 hover:bg-white/20 border border-white/20 text-[#fdf6e3] cursor-pointer"
                title="Reset Fortress"
              >
                ↺
              </button>

              {hudStats.projectileFlying && !hudStats.canSplit ? (
                <button
                  onClick={() => engineRef.current?.forceSettle()}
                  className="px-4 py-2 rounded-xl font-black text-xs bg-[#f5ecd7] text-[#2c1d12] cursor-pointer"
                >
                  Next Shot →
                </button>
              ) : (
                <button
                  disabled={!hudStats.canSplit && usedSlots[selectedSlot]}
                  onClick={handleFire}
                  className={`px-5 py-2 rounded-xl font-black text-xs sm:text-sm tracking-wider uppercase border-b-4 transition cursor-pointer ${
                    hudStats.canSplit
                      ? 'bg-gradient-to-b from-sky-300 to-blue-500 border-blue-800 text-slate-950 animate-pulse shadow-[0_0_20px_rgba(56,189,248,0.75)]'
                      : 'bg-gradient-to-b from-[#ff7a29] to-[#dc2626] border-[#7f1d1d] text-white hover:brightness-110 active:translate-y-0.5'
                  }`}
                >
                  {hudStats.canSplit ? '⚡ TAP TO SPLIT (×3)!' : '🔥 FIRE!'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ARCHITECT BOTTOM PALETTE */}
      {modal === 'architect' && !archTesting && (
        <div className="fixed bottom-3 left-1/2 -translate-x-1/2 z-20 w-[calc(100%-1.5rem)] max-w-3xl flex flex-col items-center gap-1.5 pointer-events-none">
          <div className="px-3 py-1 rounded-full bg-[#2c1d12]/85 border border-[#d4a853]/50 text-[11px] font-semibold text-[#fde68a] shadow text-center">
            Tap island or block top to {archTool === 'erase' ? 'erase a block' : 'snap block'} • Drag anywhere to rotate camera ({archBlocks.length}/45 blocks)
          </div>
          <div className="w-full pointer-events-auto px-2.5 py-2 rounded-2xl bg-[#2c1d12]/92 border-2 border-[#d4a853]/75 shadow-2xl backdrop-blur-md flex flex-col gap-1.5">
            <div className="flex flex-wrap items-center gap-1">
              {(
                [
                  ['wood', '🏛️ Pillar', 'Vertical wooden pillar (0.75 × 2.0)'],
                  ['plank', '🪵 Plank', 'Horizontal wooden lintel beam (3.0 × 0.48)'],
                  ['stone', '🧱 Stone', 'Heavy masonry block (1.8 × 0.9)'],
                  ['tnt', '🧨 TNT', 'Explosive powder keg'],
                  ['crown', '👑 Crown', 'Golden Snoo Crown target'],
                  ['erase', '🗑️ Erase', 'Tap any block to remove it'],
                ] as [ArchitectTool, string, string][]
              ).map(([t, label, tip]) => (
                <button
                  key={t}
                  onClick={() => {
                    setArchTool(t);
                    engineRef.current?.setArchitectTool(t);
                  }}
                  title={tip}
                  className={`px-2 py-1.5 rounded-xl text-[11px] sm:text-xs font-extrabold border cursor-pointer ${
                    archTool === t
                      ? 'bg-[#fde68a] border-amber-700 text-[#2c1d12]'
                      : 'bg-white/10 border-white/15 text-[#fdf6e3] hover:bg-white/20'
                  }`}
                >
                  {label}
                </button>
              ))}
              <button
                onClick={() => engineRef.current?.undoArchitectBlock()}
                disabled={archBlocks.length === 0}
                className="px-2 py-1.5 rounded-xl text-[11px] sm:text-xs font-bold border bg-white/10 text-white border-white/15 hover:bg-white/20 disabled:opacity-35 cursor-pointer"
                title="Undo last block"
              >
                ↩ Undo
              </button>
              <button
                onClick={() => loadArchitectPreset('spire')}
                className="px-2 py-1.5 rounded-xl text-[11px] sm:text-xs font-bold border bg-amber-500/20 text-[#fde68a] border-amber-400/40 hover:bg-amber-500/30 cursor-pointer"
                title="Load explosive TNT Spire starter"
              >
                ⚡ Spire
              </button>
              <button
                onClick={() => loadArchitectPreset('clear')}
                className="px-2 py-1.5 rounded-xl text-[11px] sm:text-xs font-bold border bg-white/10 text-rose-200 border-white/15 hover:bg-rose-950/60 cursor-pointer"
                title="Clear all blocks"
              >
                Clear
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <input
                  value={archName}
                  onChange={(e) => setArchName(e.target.value)}
                  maxLength={32}
                  placeholder="Castle Name"
                  className="px-2.5 py-1.5 rounded-xl text-xs font-bold bg-black/30 border border-[#d4a853]/50 text-white w-28 sm:w-36 focus:outline-none"
                />
                <select
                  value={archTheme}
                  onChange={(e) => {
                    const th = e.target.value as SkyThemeId;
                    setArchTheme(th);
                    engineRef.current?.applyTheme(th);
                  }}
                  className="px-2 py-1.5 rounded-xl text-xs font-bold bg-[#1d120a] border border-[#d4a853]/50 text-[#fde68a]"
                >
                  {Object.values(SKY_THEMES).map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  onClick={toggleArchitectTest}
                  className="px-3 py-1.5 rounded-xl text-xs font-black bg-emerald-400 hover:bg-emerald-300 text-slate-950 cursor-pointer"
                >
                  🎯 Test &amp; Verify
                </button>
                <button
                  disabled={!archProofShots || publishing}
                  onClick={handlePublishCastle}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-black ${
                    archProofShots && !publishing
                      ? 'bg-gradient-to-b from-[#fde68a] to-[#d99b26] text-[#2c1d12] cursor-pointer'
                      : 'bg-white/10 text-white/35 cursor-not-allowed'
                  }`}
                >
                  {publishing ? 'Publishing...' : 'Publish →'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ARCHITECT TESTING BAR OVERLAY (Exit test or Publish) */}
      {modal === 'architect' && archTesting && (
        <div className="fixed top-14 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2">
          <button
            onClick={toggleArchitectTest}
            className="px-3 py-1.5 rounded-xl text-xs font-bold bg-[#2c1d12]/90 border border-[#d4a853]/60 text-[#fde68a] cursor-pointer"
          >
            ✏️ Back to Editing
          </button>
          {archProofShots && (
            <button
              disabled={publishing}
              onClick={handlePublishCastle}
              className="px-4 py-1.5 rounded-xl text-xs font-black bg-gradient-to-b from-[#fde68a] to-[#d99b26] text-[#2c1d12] shadow-lg cursor-pointer"
            >
              {publishing ? 'Publishing...' : '🚀 Publish Castle to Subreddit →'}
            </button>
          )}
        </div>
      )}

      {/* VICTORY / SHIFT END MODAL */}
      {(modal === 'victory' || modal === 'leaderboard') && init && activeCastle && (
        <div className="fixed inset-0 z-30 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-[#f5ecd7] text-[#2c1d12] border-4 border-[#b48a46] p-5 shadow-2xl flex flex-col gap-3.5 max-h-[90vh] overflow-y-auto">
            <div className="text-center border-b-2 border-dashed border-[#b48a46]/50 pb-3 relative">
              <button
                onClick={() => setModal('none')}
                className="absolute right-0 top-0 w-7 h-7 rounded-full bg-[#e6d7b8] font-black text-xs cursor-pointer"
              >
                ✕
              </button>
              <div className="text-xs font-black uppercase tracking-widest text-[#9a3412]">
                {modal === 'leaderboard'
                  ? `Leaderboard • ${activeCastle.name}`
                  : hudStats.crownsClaimed >= activeCastle.crownCount
                    ? shotsFired.length === 1
                      ? '🔥 1-SHOT LEGEND!'
                      : '⚔️ FORTRESS DEMOLISHED!'
                    : '💥 OUT OF MUNITIONS!'}
              </div>
              <div className="text-3xl font-black text-[#2c1d12] mt-1">
                {roundScore ?? init.progress.bestScore} pts
              </div>
              <div className="text-xs font-bold text-[#5e4733]">
                👑 {hudStats.crownsClaimed}/{activeCastle.crownCount} Crowns • 💥{' '}
                {hudStats.destructionPct}% Rubble • 🔥 {init.streak}d Streak
              </div>
              {activeCastle.parShots && (
                <div className="text-[11px] font-bold text-[#7c5c3e] mt-0.5">
                  Par {activeCastle.parShots} Shot{activeCastle.parShots === 1 ? '' : 's'} •{' '}
                  {activeCastle.difficulty ?? 'Medium'}
                </div>
              )}
              {friendChallenge && (() => {
                const myScore = roundScore ?? init.progress.bestScore;
                const delta = myScore - friendChallenge.score;
                return (
                  <div
                    className={`mt-2 px-2.5 py-1 rounded-lg text-[11px] font-black border ${
                      delta > 0
                        ? 'bg-emerald-100 border-emerald-500 text-emerald-900'
                        : 'bg-amber-100 border-amber-500 text-[#2c1d12]'
                    }`}
                  >
                    {delta > 0
                      ? `🏆 CHALLENGE BEATEN! (+${delta.toLocaleString()} pts over u/${friendChallenge.username})`
                      : `⚔️ Target: Beat u/${friendChallenge.username}'s ${friendChallenge.score.toLocaleString()} pts`}
                  </div>
                );
              })()}
            </div>

            {/* Leaderboard */}
            <div>
              <div className="text-[11px] font-black uppercase tracking-wider text-[#6e5239] mb-1.5">
                Subreddit Siege Commanders
              </div>
              <div className="flex flex-col gap-1.5">
                {init.leaderboard.slice(0, 5).map((entry) => (
                  <div
                    key={entry.username}
                    className={`flex items-center justify-between px-3 py-1.5 rounded-xl text-xs border ${
                      entry.username === init.username
                        ? 'bg-amber-200/80 border-amber-600 font-bold'
                        : 'bg-[#eadcbe] border-[#b48a46]/40'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-black text-[#9a3412] w-5">#{entry.rank}</span>
                      {entry.snoovatarUrl ? (
                        <img
                          src={entry.snoovatarUrl}
                          alt=""
                          className="w-5 h-5 rounded-full object-cover"
                        />
                      ) : (
                        <span>🏰</span>
                      )}
                      <span className="truncate">{entry.username}</span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span>👑{entry.crowns}</span>
                      <span>({entry.shotsUsed}sh)</span>
                      <span className="font-black">{entry.score}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {(() => {
              const isCleared = hudStats.crownsClaimed >= activeCastle.crownCount;
              const subName = init.subredditName ?? 'siegeday';
              return (
                <div className="flex flex-col gap-2">
                  {/* Single Bold Full-Width Primary CTA */}
                  {isCleared ? (
                    <button
                      onClick={playNextFortress}
                      className="w-full py-3 rounded-xl font-black text-sm sm:text-base text-slate-950 bg-gradient-to-b from-emerald-300 to-emerald-500 border-b-4 border-emerald-800 hover:brightness-105 active:translate-y-0.5 cursor-pointer shadow-md transition"
                    >
                      ⚔️ Next Castle →
                    </button>
                  ) : (
                    <button
                      onClick={() => resetFortress()}
                      className="w-full py-3 rounded-xl font-black text-sm sm:text-base text-white bg-gradient-to-b from-[#ff7a29] to-[#dc2626] border-b-4 border-[#7f1d1d] hover:brightness-105 active:translate-y-0.5 cursor-pointer shadow-md transition"
                    >
                      ↺ Retry Fortress!
                    </button>
                  )}

                  {/* Secondary 3-Column Strip */}
                  <div className="grid grid-cols-3 gap-2">
                    {isCleared ? (
                      <button
                        onClick={() => resetFortress()}
                        className="py-2 px-1.5 rounded-xl text-xs font-extrabold bg-[#eadcbe] hover:bg-[#dfd0ae] border border-[#b48a46] text-[#2c1d12] cursor-pointer transition"
                      >
                        ↺ {shotsFired.length === 1 ? 'Smash Again' : 'Chase 1-Shot'}
                      </button>
                    ) : (
                      <button
                        onClick={playNextFortress}
                        className="py-2 px-1.5 rounded-xl text-xs font-extrabold bg-[#eadcbe] hover:bg-[#dfd0ae] border border-[#b48a46] text-[#2c1d12] cursor-pointer transition"
                      >
                        ⚔️ Next Castle
                      </button>
                    )}

                    <button
                      disabled={sharing || reported}
                      onClick={handleShareComment}
                      className={`py-2 px-1.5 rounded-xl text-xs font-extrabold border transition ${
                        reported
                          ? 'bg-emerald-100 border-emerald-500 text-emerald-800 cursor-default'
                          : 'bg-[#eadcbe] hover:bg-[#dfd0ae] border-[#b48a46] text-[#2c1d12] cursor-pointer'
                      }`}
                    >
                      {reported ? '✅ Posted!' : sharing ? 'Posting...' : '💬 Report'}
                    </button>

                    {topReplay ? (
                      <button
                        onClick={() => void playReplay(topReplay)}
                        className="py-2 px-1.5 rounded-xl text-xs font-extrabold bg-[#2c1d12] text-[#fde68a] hover:brightness-110 cursor-pointer transition"
                      >
                        👑 #1 Replay
                      </button>
                    ) : (
                      <button
                        onClick={enterArchitect}
                        className="py-2 px-1.5 rounded-xl text-xs font-extrabold bg-[#fde68a] hover:brightness-95 border border-[#b48a46] text-[#2c1d12] cursor-pointer transition"
                      >
                        🔨 Build
                      </button>
                    )}
                  </div>

                  {/* Compact Low-Emphasis Utility Row */}
                  <div className="flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 pt-0.5 text-[11px] font-bold text-[#5e4733]">
                    <button
                      onClick={() => void handleChallengeFriend()}
                      className="hover:text-[#2c1d12] hover:underline cursor-pointer transition"
                      title="Send challenge link with your score via Reddit Share Sheet"
                    >
                      📲 Challenge
                    </button>
                    {topReplay && (
                      <>
                        <span className="opacity-40">·</span>
                        <button
                          onClick={enterArchitect}
                          className="hover:text-[#2c1d12] hover:underline cursor-pointer transition"
                        >
                          🔨 Build
                        </button>
                      </>
                    )}
                    <span className="opacity-40">·</span>
                    <button
                      disabled={subscribed || subscribing}
                      onClick={handleSubscribe}
                      className={`transition ${
                        subscribed
                          ? 'text-emerald-800 cursor-default'
                          : 'hover:text-[#2c1d12] hover:underline cursor-pointer'
                      }`}
                    >
                      {subscribed
                        ? `✅ Joined r/${subName}`
                        : subscribing
                          ? 'Joining...'
                          : `🔔 Join r/${subName}`}
                    </button>
                  </div>
                </div>
              );
            })()}

            {/* Countdown Footer */}
            <div className="flex items-center justify-center pt-2 border-t border-dashed border-[#b48a46]/50 text-[11px]">
              <span className="font-bold text-[#5e4733]">
                {init.mode === 'daily'
                  ? `⏳ Next fortress in ${nextCountdown}`
                  : '⚔️ New daily castles at 00:00 UTC'}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* FORTRESS SELECT / 7-DAY GAUNTLET MODAL */}
      {modal === 'archive' && init && (
        <div className="fixed inset-0 z-30 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-[#f5ecd7] text-[#2c1d12] border-4 border-[#b48a46] p-5 shadow-2xl flex flex-col gap-3 max-h-[88vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-black">🏰 Play All Fortresses</h2>
                <div className="text-[11px] font-bold text-[#6e5239]">
                  {castlesCleared}/{castleTotal} unique castles smashed this session
                </div>
              </div>
              <button
                onClick={() => setModal('none')}
                className="w-7 h-7 rounded-full bg-[#e6d7b8] font-bold text-xs cursor-pointer"
              >
                ✕
              </button>
            </div>
            <div className="flex flex-col gap-1.5">
              {init.recentDates.map((d, idx) => {
                const s = getDailySiege(d);
                const isCurrent = init.daily?.date === d && init.mode === 'daily';
                const isCleared = clearedDates.includes(d);
                const theme = SKY_THEMES[s.theme];
                return (
                  <button
                    key={d}
                    onClick={() => void loadArchiveDate(d)}
                    className={`flex items-center justify-between px-3 py-2.5 rounded-xl text-xs border-2 cursor-pointer text-left transition ${
                      isCurrent
                        ? 'bg-amber-200/85 border-amber-700'
                        : 'bg-[#eadcbe] hover:bg-amber-200/60 border-[#b48a46]/50'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className="w-3.5 h-3.5 rounded-full border border-black/30 shrink-0"
                        style={{ background: `linear-gradient(135deg, ${theme.skyTop}, ${theme.skyHorizon})` }}
                      />
                      <div className="min-w-0">
                        <div className="font-black truncate">
                          {s.castle.name}{' '}
                          {idx === 0 && <span className="text-[#9a3412]">(Today)</span>}
                        </div>
                        <div className="text-[10px] font-bold text-[#5e4733]">
                          Day #{s.dayNumber} • {s.castle.difficulty ?? 'Medium'} • Par {s.castle.parShots ?? 2}
                        </div>
                      </div>
                    </div>
                    <span className="shrink-0 font-black text-[11px]">
                      {isCleared ? '✅ Smashed' : isCurrent ? '▶ Playing' : 'Play →'}
                    </span>
                  </button>
                );
              })}
            </div>
            <button
              onClick={() => {
                setModal('none');
                enterArchitect();
              }}
              className="w-full py-2.5 rounded-xl text-xs font-black bg-[#2c1d12] text-[#fde68a] hover:brightness-110 cursor-pointer"
            >
              🔨 Or Build &amp; Publish Your Own Castle →
            </button>
          </div>
        </div>
      )}

      {eventPopup && (
        <div
          key={eventPopup.id}
          className={`fixed top-20 left-1/2 -translate-x-1/2 z-40 pointer-events-none px-4 py-1.5 rounded-full border-2 text-sm font-black tracking-wide shadow-2xl transition-opacity duration-300 ${
            eventPopup.color === 'gold'
              ? 'bg-amber-500/95 border-amber-200 text-[#2c1d12]'
              : eventPopup.color === 'red'
                ? 'bg-red-600/95 border-orange-200 text-white'
                : 'bg-sky-600/95 border-sky-200 text-white'
          }`}
        >
          {eventPopup.label}
        </div>
      )}

      {toast && (
        <div className="fixed top-16 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-full bg-[#2c1d12] border-2 border-[#d4a853] text-xs font-bold text-[#fde68a] shadow-xl">
          {toast}
        </div>
      )}
    </div>
  );
};

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
