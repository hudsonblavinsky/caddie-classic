"""Wire protocol v1. Mirrors packages/protocol/src/index.ts — keep them in sync."""

from __future__ import annotations

import json
import struct
import time
from dataclasses import asdict, dataclass, field

PROTOCOL_VERSION = 1


@dataclass
class Detection:
    x: float
    y: float
    width: float
    height: float
    confidence: float
    trackerId: int | None  # noqa: N815 (wire field name)
    className: str  # noqa: N815
    speedMps: float | None  # noqa: N815


@dataclass
class FrameHeader:
    seq: int
    t: float
    inferMs: float  # noqa: N815
    width: int
    height: int
    detections: list[Detection] = field(default_factory=list)
    v: int = PROTOCOL_VERSION
    type: str = "frame"
    sentAtMs: float = 0.0  # noqa: N815


def encode_frame(header: FrameHeader, jpeg: bytes) -> bytes:
    header.sentAtMs = time.time() * 1000.0
    h = json.dumps(asdict(header), separators=(",", ":")).encode("utf-8")
    return struct.pack(">I", len(h)) + h + jpeg


def hello(agent_version: str, source: str, workflow_id: str, workspace: str) -> str:
    return json.dumps(
        {
            "type": "hello",
            "v": PROTOCOL_VERSION,
            "agentVersion": agent_version,
            "source": source,
            "workflowId": workflow_id,
            "workspace": workspace,
        }
    )


def status(camera_ok: bool, fps: float, dropped: int, error: str | None) -> str:
    return json.dumps({"type": "status", "cameraOk": camera_ok, "fps": round(fps, 1), "dropped": dropped, "error": error})
