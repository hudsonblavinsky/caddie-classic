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

## Model Lab

Upload a putting video, choose the v2 or v3 ball model, and play it back with detections, ball paths and
stats. Frames are sent one at a time through `apps/web/api/detect.js`, which calls the Roboflow Workflow with the
server-side `ROBOFLOW_API_KEY` (optional `LAB_PASSCODE` gate). It's a testing tool: the live game uses
streaming (local agent or Roboflow Cloud Stream), not per-request HTTP.

## Status

Phase 1 (live feed) is built. Phases 2–6 are listed in the architecture doc.
