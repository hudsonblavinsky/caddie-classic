"""Turn a Workflow output into wire Detections.

InferencePipeline hands workflow outputs over as `supervision.Detections` for
detection outputs; serialized runs return dicts with a "predictions" list.
Both shapes are handled so the agent survives Workflow output changes.
"""

from __future__ import annotations

from typing import Any

from .protocol import Detection


def _f(x: Any) -> float | None:
    try:
        return None if x is None else float(x)
    except (TypeError, ValueError):
        return None


def from_supervision(dets: Any) -> list[Detection]:
    out: list[Detection] = []
    n = len(dets)
    data = getattr(dets, "data", {}) or {}
    names = data.get("class_name")
    speeds = data.get("smoothed_speed", data.get("speed"))
    tracker = getattr(dets, "tracker_id", None)
    conf = getattr(dets, "confidence", None)
    for i in range(n):
        x1, y1, x2, y2 = (float(v) for v in dets.xyxy[i])
        out.append(
            Detection(
                x=(x1 + x2) / 2,
                y=(y1 + y2) / 2,
                width=x2 - x1,
                height=y2 - y1,
                confidence=float(conf[i]) if conf is not None else 1.0,
                trackerId=int(tracker[i]) if tracker is not None and tracker[i] is not None else None,
                className=str(names[i]) if names is not None else "ball",
                speedMps=_f(speeds[i]) if speeds is not None else None,
            )
        )
    return out


def from_dict(obj: dict[str, Any]) -> list[Detection]:
    preds = obj.get("predictions", obj if isinstance(obj, list) else [])
    out: list[Detection] = []
    for p in preds:
        out.append(
            Detection(
                x=float(p["x"]),
                y=float(p["y"]),
                width=float(p["width"]),
                height=float(p["height"]),
                confidence=float(p.get("confidence", 1.0)),
                trackerId=p.get("tracker_id"),
                className=str(p.get("class", p.get("class_name", "ball"))),
                speedMps=_f(p.get("smoothed_speed", p.get("speed"))),
            )
        )
    return out


def extract(result: dict[str, Any], output_name: str) -> list[Detection]:
    value = result.get(output_name)
    if value is None:
        return []
    if hasattr(value, "xyxy"):
        return from_supervision(value)
    if isinstance(value, dict | list):
        return from_dict(value if isinstance(value, dict) else {"predictions": value})
    return []
