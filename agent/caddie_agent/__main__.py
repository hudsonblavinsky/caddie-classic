"""Booth agent entry point.

    python -m caddie_agent --source 0                 # USB/overhead camera
    python -m caddie_agent --source IMG_4449.mov      # replay a recorded session

Reads ROBOFLOW_API_KEY from the environment (or agent/.env). The key never
leaves this machine: the Workflow runs locally, and the browser only sees frames
and detections.
"""

from __future__ import annotations

import argparse
import asyncio
import logging
import os
from pathlib import Path

from aiohttp import web

from .broadcaster import LatestFrameBroadcaster
from .pipeline import BoothPipeline, PipelineConfig
from .server import build_app

REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_STATIC = REPO_ROOT / "apps" / "booth" / "dist"


def _load_dotenv(path: Path) -> None:
    if not path.exists():
        return
    for line in path.read_text().splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


def parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(prog="caddie_agent", description="Caddie Classic booth agent")
    p.add_argument("--source", default="0", help="camera index, video file, or RTSP URL")
    p.add_argument("--workspace", default=os.environ.get("ROBOFLOW_WORKSPACE", "hudsons-workspace-7m230"))
    p.add_argument("--workflow", default=os.environ.get("ROBOFLOW_WORKFLOW", "caddie-classic-putt-tracker-1795630911678"))
    p.add_argument("--output", default="ball", help="Workflow output holding the ball detections")
    p.add_argument("--max-fps", type=float, default=None)
    p.add_argument("--send-width", type=int, default=1280, help="resize frames sent to the app (0 = full size)")
    p.add_argument("--jpeg-quality", type=int, default=80)
    p.add_argument("--host", default="127.0.0.1")
    p.add_argument("--port", type=int, default=8765)
    p.add_argument("--static", type=Path, default=DEFAULT_STATIC, help="built booth app to serve")
    p.add_argument("-v", "--verbose", action="store_true")
    return p.parse_args()


async def main() -> None:
    _load_dotenv(Path(__file__).resolve().parents[1] / ".env")
    args = parse_args()
    logging.basicConfig(level=logging.DEBUG if args.verbose else logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    api_key = os.environ.get("ROBOFLOW_API_KEY")
    if not api_key:
        raise SystemExit("ROBOFLOW_API_KEY is not set (put it in agent/.env)")

    source: str | int = int(args.source) if str(args.source).isdigit() else args.source
    loop = asyncio.get_running_loop()
    broadcaster = LatestFrameBroadcaster(loop)
    pipeline = BoothPipeline(
        PipelineConfig(
            api_key=api_key,
            workspace=args.workspace,
            workflow_id=args.workflow,
            source=source,
            output_name=args.output,
            max_fps=args.max_fps,
            jpeg_quality=args.jpeg_quality,
            send_width=args.send_width,
        ),
        publish=broadcaster.publish_threadsafe,
    )
    app = build_app(pipeline, broadcaster, args.static)
    runner = web.AppRunner(app)
    await runner.setup()
    await web.TCPSite(runner, args.host, args.port).start()
    logging.info("booth app: http://%s:%d   (WebSocket /ws, health /health)", args.host, args.port)
    pipeline.start()
    try:
        await asyncio.Event().wait()
    finally:
        pipeline.stop()
        await runner.cleanup()


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        pass
