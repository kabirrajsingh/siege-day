import './index.css';

import { getShareData, requestExpandedMode } from '@devvit/web/client';
import { telemetry } from '@devvit/analytics/client/reddit';
import { StrictMode, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { formatDisplayDate, getDailySiege, getTodayUTC, SKY_THEMES } from '../shared/castles';
import { parseChallengeData } from '../shared/shareChallenge';
import type { InitSiegePayload } from '../shared/types';
import { SiegeEngine } from './siegeEngine';

export const Splash = () => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<SiegeEngine | null>(null);
  const readySentRef = useRef(false);
  const [init, setInit] = useState<InitSiegePayload | null>(null);

  const challenge = useMemo(() => {
    try {
      return parseChallengeData(getShareData());
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetch('/api/init')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('no api'))))
      .then((data: InitSiegePayload) => {
        if (active) setInit(data);
      })
      .catch(() => {
        if (!active) return;
        const today = getTodayUTC();
        const daily = getDailySiege(today);
        setInit({
          postId: 'local',
          subredditName: 'siegeday_dev',
          mode: 'daily',
          username: 'commander',
          streak: 0,
          bestStreak: 0,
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
          leaderboard: [],
          recentDates: [today],
          totalPlayers: 0,
        });
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;
    const engine = new SiegeEngine(el);
    engineRef.current = engine;
    const initialDaily = getDailySiege(getTodayUTC());
    engine.loadCastle(initialDaily.castle);
    engine.setAutoTurntable(true);
    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || !init) return;
    const castle =
      init.mode === 'custom' && init.customCastle
        ? init.customCastle
        : (init.daily ?? getDailySiege(getTodayUTC())).castle;
    engine.loadCastle(castle);
    engine.setAutoTurntable(true);
    if (!readySentRef.current) {
      readySentRef.current = true;
      void telemetry.appReady().catch(() => {});
    }
  }, [init]);

  const isCustom = init?.mode === 'custom' && Boolean(init.customCastle);
  const daily = init?.daily ?? getDailySiege(getTodayUTC());
  const castle = isCustom && init?.customCastle ? init.customCastle : daily.castle;
  const theme = SKY_THEMES[castle.theme];

  return (
    <div className="relative w-full h-full min-h-[360px] overflow-hidden select-none">
      {/* Live 3D Turntable Canvas */}
      <div ref={mountRef} className="absolute inset-0 w-full h-full" />

      {/* Subtle top & bottom vignettes so diegetic text reads crisply over sunlit 3D */}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-black/50 to-transparent" />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-40 bg-gradient-to-t from-black/75 via-black/35 to-transparent" />

      {/* Top Corner Badges */}
      <div className="relative z-10 flex items-center justify-between gap-2 px-4 pt-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="px-3 py-1 rounded-lg text-[11px] font-black tracking-wide uppercase bg-[#2c1d12]/85 border border-[#d4a853]/70 text-[#fde68a] shadow">
            {isCustom
              ? '⚔️ Architect Castle'
              : `🏰 Day #${daily.dayNumber} • ${formatDisplayDate(daily.date)}`}
          </span>
          <span className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-[#f5ecd7]/92 text-[#2c1d12] border border-[#b48a46]/50 shadow">
            {castle.difficulty ?? 'Medium'} • Par {castle.parShots ?? 2}
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-1.5 text-xs font-bold">
          {init && init.streak > 0 && (
            <span className="px-2.5 py-1 rounded-lg bg-[#9a3412]/90 border border-amber-300/60 text-amber-100 shadow">
              🔥 {init.streak}d
            </span>
          )}
          {init && init.progress.completed && (
            <span className="px-2.5 py-1 rounded-lg bg-[#2c1d12]/85 border border-emerald-400/60 text-emerald-200 shadow">
              ⭐ {init.progress.bestScore} pts
            </span>
          )}
          {init && init.totalPlayers > 0 && (
            <span className="px-2.5 py-1 rounded-lg bg-[#2c1d12]/80 border border-[#d4a853]/40 text-[#f5ecd7]">
              {init.totalPlayers} sieges
            </span>
          )}
        </div>
      </div>

      {/* Bottom Title + Play CTA */}
      <div className="absolute inset-x-0 bottom-4 z-10 px-5 flex flex-col items-center text-center gap-1.5">
        {challenge && (
          <div className="px-3 py-1 rounded-full bg-[#2c1d12]/90 border border-[#fde68a]/80 text-[#fde68a] text-[11px] font-black shadow-lg">
            ⚔️ CHALLENGE: Beat u/{challenge.username}&apos;s {challenge.score.toLocaleString()} pts ({challenge.shotsUsed}-shot)
          </div>
        )}
        <div>
          <h1 className="text-3xl sm:text-4xl font-black tracking-[0.16em] text-[#fde68a] drop-shadow-[0_3px_12px_rgba(0,0,0,0.85)]">
            SIEGE DAY
          </h1>
          <p className="text-xs sm:text-sm font-semibold text-[#fdf6e3] drop-shadow mt-0.5">
            {castle.name} — {castle.crownCount} 👑 Crowns • {castle.subtitle}
          </p>
          <p className="text-[11px] font-semibold text-[#fde68a]/90 drop-shadow mt-0.5">
            {isCustom && init?.customCastle
              ? `Built by u/${init.customCastle.creator} • Verified in ${init.customCastle.proofShots.length} shot${init.customCastle.proofShots.length === 1 ? '' : 's'}`
              : `Daily 3D Catapult Puzzle • ${theme.name}${init?.subredditName ? ` • r/${init.subredditName}` : ''}`}
          </p>
        </div>

        <button
          onClick={(e) => {
            void telemetry
              .interaction({
                action: 'cta_click',
                actionDetails: isCustom ? 'custom_siege' : 'daily_siege',
              })
              .catch(() => {});
            try {
              void requestExpandedMode(e.nativeEvent, 'game');
            } catch {
              window.location.href = '/game.html';
            }
          }}
          className="mt-0.5 px-8 py-2.5 rounded-xl font-black text-sm tracking-wider uppercase text-[#2c1d12] bg-gradient-to-b from-[#fde68a] to-[#d99b26] hover:brightness-105 border-b-4 border-[#855209] shadow-[0_8px_24px_rgba(0,0,0,0.55)] active:translate-y-0.5 transition cursor-pointer"
        >
          {init?.progress.completed
            ? `CHASE 1-SHOT (${init.progress.bestScore} pts) →`
            : '⚔️ MAN THE CATAPULT →'}
        </button>
      </div>
    </div>
  );
};

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Splash />
  </StrictMode>
);
