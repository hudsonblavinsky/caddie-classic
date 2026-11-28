"""Latest-frame fan-out to WebSocket clients.

The pipeline thread publishes; each client gets only the newest frame (older
ones are dropped and counted), so a slow browser never builds up latency.
"""

from __future__ import annotations

import asyncio
import threading


class LatestFrameBroadcaster:
    def __init__(self, loop: asyncio.AbstractEventLoop) -> None:
        self._loop = loop
        self._lock = threading.Lock()
        self._latest: bytes | None = None
        self._version = 0
        self._cond = asyncio.Condition()
        self.dropped = 0

    def publish_threadsafe(self, payload: bytes) -> None:
        """Called from the pipeline thread."""
        with self._lock:
            self._latest = payload
            self._version += 1
        self._loop.call_soon_threadsafe(lambda: asyncio.ensure_future(self._notify()))

    async def _notify(self) -> None:
        async with self._cond:
            self._cond.notify_all()

    async def next(self, seen_version: int) -> tuple[int, bytes]:
        """Wait for a frame newer than `seen_version`; returns (version, payload)."""
        async with self._cond:
            await self._cond.wait_for(lambda: self._version > seen_version)
            with self._lock:
                if self._version - seen_version > 1 and seen_version > 0:
                    self.dropped += self._version - seen_version - 1
                assert self._latest is not None
                return self._version, self._latest
