# RoboGolf (The Caddie Classic)

A conference-booth putting game that shows off Roboflow. An overhead camera watches a putting mat; a Roboflow
Workflow (RF-DETR ball detector → ByteTrack → Velocity) finds and tracks the ball; the app turns it into a
broadcast-style game with live ball speed, distance to the hole, a route corridor, live odds of dropping,
scoring, leaderboards and lead capture. 60–90 seconds per player.

## Layout

```
apps/web            Vercel: Model Lab (upload a video, run the ball model) + future backend
packages/core       pure TS game logic (tested)
packages/protocol   agent ⇄ app wire format
apps/booth          TV + staff UI (React + Vite), served locally by the agent
agent/              Python booth agent: runs the Workflow locally, streams frames + detections
db/migrations       Postgres schema for the event backend
docs/               architecture and booth runbook
```

See [docs/architecture.md](docs/architecture.md) for how the pieces fit and [docs/booth-runbook.md](docs/booth-runbook.md)
to run it.

## Quick start

```bash
pnpm install
pnpm test            # core + protocol unit tests
pnpm --filter @caddie/booth build

cd agent && pip install -e . && cp .env.example .env   # add ROBOFLOW_API_KEY
python -m caddie_agent --source 0                       # or a video file
# open http://localhost:8765
```

## Roboflow pieces

| | |
|---|---|
| Workspace | `hudsons-workspace-7m230` |
| Workflow | `caddie-classic-putt-tracker-1795630911678` (output `ball`) |
| Ball model | `caddie-classic-putting-2-rfdetr-nas-t1--7e23f6` (v3 candidate: `caddie-classic-putting-3-rfdetr-nas-t1--79e298`) |

## Web app: RoboGolf (caddie-classic.vercel.app)

`apps/web` is the game as a web page. Video sources: **Webcam** (default; frames go to `/api/detect` a few times a
second), **Upload a video**, and **Phone stream** (a Roboflow Cloud Streaming job; WHEP video + results WebSocket).

- **Setup:** drag a box around the hole, then around the tee. The golf ball's size (1.68 in) is the ruler.
- **Turns:** a putt counts when a ball resting in the tee box rolls out of it. The last ball stays labelled until a
  new ball is placed in the tee box, which means the next player is up. 2 players × 3 putts; lowest total distance
  wins. A ball that touches, drops into or bounces off the hole counts as made (checked between frames, plus
  sharp-turn detection).
- **Auto-learning:** frames where the ball was lost go to Roboflow Vision Events via a Workflow.
- Game logic is `packages/core`, compiled into `apps/web/lab/core` by `node scripts/build-web-core.mjs`.
  The Roboflow key lives only in Vercel env (`ROBOFLOW_API_KEY`).

## Status

Phase 1 (live feed) is built. Phases 2–6 are listed in the architecture doc.
