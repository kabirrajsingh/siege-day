# SIEGE DAY — Daily 3D Physics Fortress Demolition for Reddit

**Aim the catapult. Smash the 3D castle. Claim every Golden Crown in 1 shot.**

SIEGE DAY is a sunlit low-poly 3D physics destruction game built natively for Reddit on **Devvit Web** (**Three.js + cannon-es** + React 19 + Hono + built-in Redis). Every day at `00:00 UTC`, a brand-new floating 3D fortress island rises above the ocean across 5 rotating archetypes and sky themes.

## Live Demo & Links

- **Play Live on Reddit:** https://www.reddit.com/r/siege_day_3d_dev
- **Daily Demo Post:** https://www.reddit.com/r/siege_day_3d_dev/comments/1ybwjk2/siege_day_3_the_domino_colonnade_emerald_cove/
- **Custom Architect UGC Post:** https://www.reddit.com/r/siege_day_3d_dev/comments/1ybx3so/siege_day_architect_skyline_bastion_by_usame_wave/
- **Demo Video (<1 min):** https://youtu.be/X2wJAJEr9qw
- **Devvit App:** https://developers.reddit.com/apps/siege-day-3d
- **Devpost Submission:** https://devpost.com/software/siege-day

## Updated from Player Feedback (Dec 5)

- **Landing marker:** a pulsing bullseye ring shows where the shot will land, plus a one-time hint on your first shot.
- **Castle switcher:** the `🏰 Castles` button lets you play all 5 fortress designs, and the victory card has a `⚔️ Next Castle` button.
- **Architect builder fixes:** blocks stay put while you build, aiming works in Test & Verify, resetting keeps you in test mode, an Undo button, and a TNT Spire starter layout.

---

## How to Play

1. **Click "⚔️ MAN THE CATAPULT"** on the live spinning 3D island splash card inside the Reddit feed.
2. **Aim in 3D:** Drag anywhere across the sky to steer Yaw & Pitch while watching the glowing ballistic trajectory arc + ground target reticle. Adjust `PWR` or toggle `🔄 Orbit` to inspect weak points from any angle!
3. **Choose Your Munition (3 Shots):**
   - **🪨 Heavy Boulder:** High-mass stone crusher that punches straight through masonry.
   - **💥 Cluster Split (×3):** Tap anywhere (or press `Space`) mid-air to split into 3 iron cannonballs!
   - **💣 Impact Bomb:** Detonates on contact with slow-motion shockwave + blasts nearby TNT kegs into chain reactions!
4. **Claim All Golden Crowns (`👑`):** Knock every crown off its pedestal or into the ocean in as few shots as possible — **1-Shot Collapses** earn massive bonus points and `🏰 1-Shot Legend` flair!
5. **Watch `👑 #1 Replay` & Build Your Own:** Replay the #1 commander's exact recorded 3D siege shots live in-engine, post your Siege Report to the comments, or open **`🔨 Build`** to design and verify your own 3D castle post!

---

## Features Built for Reddit

- **Live 3D Feed Turntable (`splash.tsx`):** Renders today's actual 3D fortress island, drifting clouds, shimmering waves, circling sailboats, and Snoo-Knight crowns live inside the Reddit feed post — with Day #, calendar date, Par/difficulty rating, streak, and attribution.
- **Three.js + `cannon-es` 3D Physics (`src/client/siegeEngine.ts`):** Soft PCF sunlight shadows, procedural timber/stone/TNT textures, Snoo-Knight crown guards with crimson capes, fluttering castle pennants, animated catapult, block-accurate target-lock reticle (`🧨 TNT LOCKED!`, `👑 CROWN TARGET!`), TNT chain explosions, explosion light bursts & smoke puffs, collision splinters, 0.35s slow-mo impact juice, camera shake, and water splash particles.
- **Focused Gameplay & End-State Loop (`game.tsx`):** Zero setup screens, contextual ammo micro-hints, collapsed secondary menu (`☰`) during active combat, and a single unified Victory card with leaderboard, `#1` 3D replay, comment Siege Report, native Share Sheet friend challenges (`showShareSheet` / `getShareData`), UTC next-fortress countdown, and 1-tap `Join r/{subreddit}` subscribe CTA.
- **Devvit Journeys & Reddit Games Tab Telemetry:** Wires `@devvit/analytics` Journeys (`appReady`, `startJourney`, `progress`, `interaction`, `endJourney`) with `permissions.journeys` enabled and privacy-clean non-PII events.
- **3D Siege Replays in Redis:** Stores each player's compact `ShotRecord[]` (`{ ammo, yaw, pitch, power, splitAtSec }`) so anyone can watch the `#1` commander's winning demolition play out live in 3D.
- **3D Castle Architect (UGC):** Snap-grid 3D block builder (`Timber`, `Stone`, `TNT`, `Crown`, `Erase`, Undo) with sky theme picker and a TNT Spire starter layout — requires landing a verified demolition test before publishing as a playable Reddit post.
- **`🏰 Castles` Switcher:** Jump between all 5 fortress designs from the HUD, with a cleared counter and a `⚔️ Next Castle` button on the victory card.
- **Automated Daily Posts, 7-Day Archive & Web Audio SFX:** `00:00 UTC` Devvit scheduler + zero-asset procedural sound effects.

---

## Development & Deployment

```bash
npm install
npm run test:types   # TypeScript verification
npm run lint         # ESLint check
npm run build        # Production Devvit Web bundle
npm run dev          # Live playtest in your Reddit test subreddit
npm run deploy       # Upload to developers.reddit.com (upload-only for hackathon)
```
