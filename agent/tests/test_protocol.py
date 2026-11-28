import json
import struct
from types import SimpleNamespace

import numpy as np

from caddie_agent.detections import extract
from caddie_agent.protocol import PROTOCOL_VERSION, Detection, FrameHeader, encode_frame


def test_encode_frame_matches_wire_format():
    header = FrameHeader(seq=1, t=0.5, inferMs=4.2, width=1280, height=720, detections=[Detection(1, 2, 3, 4, 0.9, 7, "ball", None)])
    buf = encode_frame(header, b"\xff\xd8jpeg\xff\xd9")
    (n,) = struct.unpack(">I", buf[:4])
    decoded = json.loads(buf[4 : 4 + n])
    assert decoded["v"] == PROTOCOL_VERSION
    assert decoded["type"] == "frame"
    assert decoded["detections"][0]["trackerId"] == 7
    assert buf[4 + n :] == b"\xff\xd8jpeg\xff\xd9"


class FakeDetections(SimpleNamespace):
    """Duck-types the parts of supervision.Detections the agent reads."""

    def __len__(self):
        return len(self.xyxy)


def test_extract_supervision_like_detections():
    dets = FakeDetections(
        xyxy=np.array([[10.0, 20.0, 50.0, 60.0]]),
        confidence=np.array([0.94]),
        tracker_id=np.array([3]),
        data={"class_name": np.array(["ball"]), "smoothed_speed": np.array([1.25])},
    )
    out = extract({"ball": dets}, "ball")
    assert len(out) == 1
    assert out[0].x == 30.0 and out[0].y == 40.0
    assert out[0].trackerId == 3 and out[0].speedMps == 1.25


def test_extract_serialized_predictions():
    out = extract({"ball": {"predictions": [{"x": 5, "y": 6, "width": 10, "height": 10, "confidence": 0.8, "class": "ball"}]}}, "ball")
    assert out[0].x == 5.0 and out[0].className == "ball" and out[0].trackerId is None
