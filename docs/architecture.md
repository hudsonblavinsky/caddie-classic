# Architecture

```
 overhead camera
       │ USB / RTSP
       ▼
┌──────────────────────── booth laptop ────────────────────────┐
│ agent/ (Python)                                              │
│   InferencePipeline → Putt Tracker Workflow (runs locally)   │
│   → frames + ball detections over WebSocket (/ws)            │
│   → serves the built booth app at http://localhost:8765      │
│                                                              │
│ apps/booth (browser, full screen on the TV)                  │
│   pixels → mat inches (calibration)                          │
│   @caddie/core: active-ball state machine, distance,         │
│   physics + live odds, corridor, scoring                     │
│   canvas overlay + HUD + screens                             │
│   offline queue of results ──────────────┐                   │
└──────────────────────────────────────────┼───────────────────┘
                                           │ HTTPS when online
                                           ▼
                         apps/web on Vercel (phase 4)
                         players · rounds · putts · prizes
                         leaderboards · lead CSV export · email
```

## Why it's split this way

- **Detection stays on the laptop.** Conference wifi is unreliable and live odds need low latency. The
  Workflow runs in-process with the `inference` package, so the game never waits on the network. The
  Roboflow API key lives only in `agent/.env`.
- **Game logic is pure TypeScript (`packages/core`).** No DOM, no network, deterministic given a seed. It is
  unit-tested with synthetic putts from its own simulator and can be replayed against recorded sessions.
- **One wire format (`packages/protocol`, mirrored in `agent/caddie_agent/protocol.py`).** Versioned; the app
  rejects a mismatched agent instead of misreading it.
- **The cloud is for people data, not for play.** Results are queued locally with client-generated ids and
  synced when online, so reconnects never double-count.

## Units and frames

- Detections arrive in **frame pixels** (after the agent's resize to `--send-width`).
- Calibration maps pixels → **mat inches**. All game state, hole configs and stored putts are in inches, so a
  bumped camera only needs re-calibration, not new holes.
- Times are **capture time in seconds** from the agent (`frame.t`), never browser time, so replays of recorded
  video behave exactly like live play.

## Packages

| Path | What | Tests |
|---|---|---|
| `packages/core` | geometry, kinematics, physics, odds, route/corridor, session state machine, engine, scoring, friction fit | `node --test` |
| `packages/protocol` | agent ⇄ app message types and binary frame codec | `node --test` |
| `apps/booth` | React + Vite booth UI (TV screens + staff panel) | typecheck + build in CI |
| `agent` | Python booth agent | `pytest` |
| `db/migrations` | Postgres schema for the web app | — |

## Build phases

1. **Live feed** — agent → booth canvas with ball outlines and a health strip. ✅
2. Staff setup — calibration, hole pick, tee zone, saved holes, re-pick hole only.
3. Game loop — wire `GameEngine` into the booth: active ball, fade-out, distance, result card.
4. Scoring & players — sign-up, rounds, leaderboards, prizes, staff override; `apps/web` on Vercel.
5. Wow layer — corridor, live odds meter, projected path, instant replay, attract loop, sound.
6. Optional — stroke camera (pose Workflow), head-to-head, shot map.
