"""Runs the Putt Tracker Workflow locally on the booth laptop via InferencePipeline."""

from __future__ import annotations

import logging
import threading
import time
from collections import deque
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

import cv2

from .detections import extract
from .protocol import FrameHeader, encode_frame

log = logging.getLogger(__name__)


@dataclass
class PipelineConfig:
    api_key: str
    workspace: str
    workflow_id: str
    source: str | int
    output_name: str = "ball"
    max_fps: float | None = None
    jpeg_quality: int = 80
    #: Downscale frames sent to the app to this width (detections are scaled to match). 0 = no resize.
    send_width: int = 1280


class PipelineStats:
    def __init__(self) -> None:
        self._times: deque[float] = deque(maxlen=60)
        self.camera_ok = False
        self.error: str | None = None

    def tick(self) -> None:
        self._times.append(time.monotonic())
        self.camera_ok = True

    @property
    def fps(self) -> float:
        if len(self._times) < 2:
            return 0.0
        span = self._times[-1] - self._times[0]
        return (len(self._times) - 1) / span if span > 0 else 0.0


def _source_fps(source: str | int) -> float | None:
    if isinstance(source, int) or str(source).startswith(("rtsp://", "rtmp://", "http")):
        return None
    cap = cv2.VideoCapture(str(source))
    fps = cap.get(cv2.CAP_PROP_FPS)
    cap.release()
    return fps if fps and fps > 0 else None


class BoothPipeline:
    def __init__(self, cfg: PipelineConfig, publish: Callable[[bytes], None]) -> None:
        self.cfg = cfg
        self.publish = publish
        self.stats = PipelineStats()
        self._file_fps = _source_fps(cfg.source)
        self._seq = 0
        self._last_t = time.perf_counter()
        self._pipeline: Any = None
        self._thread: threading.Thread | None = None

    def _on_prediction(self, result: dict[str, Any], frame: Any) -> None:
        now = time.perf_counter()
        infer_ms = (now - self._last_t) * 1000.0
        self._last_t = now
        try:
            image = frame.image
            h, w = image.shape[:2]
            dets = extract(result, self.cfg.output_name)
            scale = 1.0
            if self.cfg.send_width and w > self.cfg.send_width:
                scale = self.cfg.send_width / w
                image = cv2.resize(image, (self.cfg.send_width, round(h * scale)), interpolation=cv2.INTER_AREA)
                for d in dets:
                    d.x, d.y, d.width, d.height = d.x * scale, d.y * scale, d.width * scale, d.height * scale
            ok, jpg = cv2.imencode(".jpg", image, [cv2.IMWRITE_JPEG_QUALITY, self.cfg.jpeg_quality])
            if not ok:
                return
            if self._file_fps:
                t = frame.frame_id / self._file_fps
            else:
                t = frame.frame_timestamp.timestamp()
            self._seq += 1
            header = FrameHeader(
                seq=self._seq,
                t=t,
                inferMs=round(infer_ms, 2),
                width=image.shape[1],
                height=image.shape[0],
                detections=dets,
            )
            self.publish(encode_frame(header, jpg.tobytes()))
            self.stats.tick()
            self.stats.error = None
        except Exception as exc:  # never let one bad frame kill the pipeline
            log.exception("frame handling failed")
            self.stats.error = str(exc)

    def start(self) -> None:
        # Imported lazily so the rest of the agent (and its tests) work without `inference` installed.
        from inference import InferencePipeline

        self._pipeline = InferencePipeline.init_with_workflow(
            api_key=self.cfg.api_key,
            workspace_name=self.cfg.workspace,
            workflow_id=self.cfg.workflow_id,
            video_reference=self.cfg.source,
            max_fps=self.cfg.max_fps,
            on_prediction=self._on_prediction,
        )
        self._pipeline.start()
        self._thread = threading.Thread(target=self._join, name="pipeline-join", daemon=True)
        self._thread.start()
        log.info("pipeline started on %s", self.cfg.source)

    def _join(self) -> None:
        try:
            self._pipeline.join()
        finally:
            self.stats.camera_ok = False
            log.warning("pipeline ended (source closed or stopped)")

    def stop(self) -> None:
        if self._pipeline is not None:
            self._pipeline.terminate()
