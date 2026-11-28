# The Caddie Classic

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

## Web app (caddie-classic.vercel.app)

`apps/web` is the game as a web page, with two video sources:

- **Upload a video:** frames are sampled in the browser and sent one by one through `/api/detect` to the ball-detection
  Workflow (v2 or v3 model). Good for testing; not real time.
- **Live camera:** a Roboflow Cloud Streaming job (e.g. a phone streaming over RTMP with Larix, running the Putt Tracker
  Workflow). The page plays the job's annotated video over WHEP (`/api/stream/watch`, renewed every 30 s) and reads ball
  results from the job's live results WebSocket (`/api/stream/subscribe` hands the browser a 10-minute results-only token).

Both feed the same game: staff set up the hole by clicking the mat corners (plus its size in feet), the hole centre and
edge, and the tee; `packages/core` (compiled into `apps/web/lab/core` by `node scripts/build-web-core.mjs`) turns pixels
into inches, tracks the putted ball and measures speed and final distance. Two players alternate 3 putts each; lowest
total distance to the hole wins. The Roboflow key lives only in Vercel env (`ROBOFLOW_API_KEY`); `LAB_PASSCODE` gates
the API.

## Status

Phase 1 (live feed) is built. Phases 2–6 are listed in the architecture doc.
