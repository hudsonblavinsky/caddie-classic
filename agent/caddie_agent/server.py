"""Local HTTP + WebSocket server: serves the built booth app and streams frames to it."""

from __future__ import annotations

import asyncio
import logging
from pathlib import Path

from aiohttp import WSMsgType, web

from . import __version__
from .broadcaster import LatestFrameBroadcaster
from .pipeline import BoothPipeline
from .protocol import hello, status

log = logging.getLogger(__name__)


def build_app(pipeline: BoothPipeline, broadcaster: LatestFrameBroadcaster, static_dir: Path | None) -> web.Application:
    app = web.Application()
    cfg = pipeline.cfg

    async def ws_handler(request: web.Request) -> web.WebSocketResponse:
        ws = web.WebSocketResponse(heartbeat=10, max_msg_size=0)
        await ws.prepare(request)
        log.info("booth app connected from %s", request.remote)
        await ws.send_str(hello(__version__, str(cfg.source), cfg.workflow_id, cfg.workspace))

        async def pump_frames() -> None:
            seen = 0
            while not ws.closed:
                seen, payload = await broadcaster.next(seen)
                await ws.send_bytes(payload)

        async def pump_status() -> None:
            while not ws.closed:
                s = pipeline.stats
                await ws.send_str(status(s.camera_ok, s.fps, broadcaster.dropped, s.error))
                await asyncio.sleep(1.0)

        tasks = [asyncio.create_task(pump_frames()), asyncio.create_task(pump_status())]
        try:
            async for msg in ws:
                if msg.type == WSMsgType.ERROR:
                    break
        finally:
            for t in tasks:
                t.cancel()
            log.info("booth app disconnected")
        return ws

    async def health(_: web.Request) -> web.Response:
        s = pipeline.stats
        return web.json_response(
            {"ok": s.camera_ok, "fps": round(s.fps, 1), "dropped": broadcaster.dropped, "error": s.error, "version": __version__}
        )

    app.router.add_get("/ws", ws_handler)
    app.router.add_get("/health", health)

    if static_dir and (static_dir / "index.html").exists():

        async def index(_: web.Request) -> web.FileResponse:
            return web.FileResponse(static_dir / "index.html")

        app.router.add_get("/", index)
        app.router.add_static("/", static_dir, show_index=False)
    else:
        log.warning("booth app build not found at %s — run `pnpm --filter @caddie/booth build`, or use the Vite dev server", static_dir)

    return app
