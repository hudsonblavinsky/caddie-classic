# Booth runbook

## One-time laptop setup

1. Install Node 22+ and pnpm (`corepack enable`), and Python 3.10+.
2. Clone the repo, then:
   ```bash
   pnpm install
   pnpm --filter @caddie/booth build
   cd agent
   python -m venv .venv && source .venv/bin/activate
   pip install -e .
   cp .env.example .env   # paste the Roboflow API key into ROBOFLOW_API_KEY
   ```
3. First run downloads the ball model weights; do it once on good wifi before the event.

## Every morning

```bash
cd agent && source .venv/bin/activate
python -m caddie_agent --source 0
```

Open **http://localhost:8765** full screen on the TV (Chrome: View → Enter Full Screen).

Check the health strip at the bottom:

| Item | Good | If not |
|---|---|---|
| Agent | Connected | Is the agent running? Check its terminal for errors. |
| Camera | OK | Wrong `--source` index, or another app has the camera. |
| FPS | 25+ | Lower `--send-width`, close other apps, plug in power. |
| Latency | < 80 ms | Same as FPS. |
| Last ball | now / a few s | Is a ball on the mat and in view? Lighting changed? |

## Replaying a recorded session (no camera needed)

```bash
python -m caddie_agent --source ~/Movies/IMG_4449.mov --max-fps 60
```

## Developing the UI

Run the agent as above, then in another terminal `pnpm dev:booth` and open http://localhost:5173 (Vite proxies
`/ws` to the agent). Add `?agent=ws://other-host:8765/ws` to point at an agent on another machine.
