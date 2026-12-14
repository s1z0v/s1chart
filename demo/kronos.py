"""Optional local inference endpoint for S1 Chart. Use the Python environment of the Kronos checkout."""

import json
import hashlib
import math
import os
import sys
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

os.environ["HF_HUB_OFFLINE"] = "1"
root = Path(os.environ["KRONOS_ROOT"])
sys.path.insert(0, str(root))
from cache_cpu import cpu_cache

for key in (
    "OMP_NUM_THREADS",
    "MKL_NUM_THREADS",
    "OPENBLAS_NUM_THREADS",
    "NUMEXPR_NUM_THREADS",
):
    os.environ[key] = "1"
os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"
os.environ["HF_HUB_DISABLE_IMPLICIT_TOKEN"] = "1"
import pandas as pd
import torch
from model import Kronos, KronosPredictor, KronosTokenizer

torch.set_num_threads(1)
torch.set_num_interop_threads(1)
predictor = KronosPredictor(
    Kronos.from_pretrained("NeoQuasar/Kronos-base", local_files_only=True).eval(),
    KronosTokenizer.from_pretrained(
        "NeoQuasar/Kronos-Tokenizer-base", local_files_only=True
    ).eval(),
    device="cpu",
    max_context=512,
)
# HTTPServer handles one request at a time. The cache must never span predictions.
if os.getenv("KRONOS_KV_CACHE", "1") == "1":
    cpu_cache(predictor, torch)
origin = os.getenv("S1_CHART_ORIGIN")
allowed = (
    {origin}
    if origin
    else {
        "http://127.0.0.1:" + str(port)
        for port in (8792, 8796, int(os.getenv("MARKET_CHART_PORT", "8792")))
    }
)
horizon = 12


@torch.inference_mode()
def predict(data):
    if not isinstance(data, dict):
        raise ValueError()
    start, step, rows = data.get("start"), data.get("step"), data.get("bars")
    if (
        type(start) is not int
        or not 0 <= start < 4102444800000
        or type(step) is not int
        or step not in (60000, 300000, 900000)
        or start % step
    ):
        raise ValueError()
    if not isinstance(rows, list) or len(rows) != 128:
        raise ValueError()
    for row in rows:
        if (
            not isinstance(row, list)
            or len(row) != 4
            or not all(type(x) in (int, float) and 0 < x < 1e12 for x in row)
        ):
            raise ValueError()
        o, h, l, c = row
        if not (l <= min(o, c) <= max(o, c) <= h):
            raise ValueError()
    stamps = pd.Series(
        pd.date_range(
            pd.to_datetime(start, unit="ms", utc=True),
            periods=len(rows) + horizon,
            freq=pd.Timedelta(milliseconds=step),
        )
    )
    # Price-only source. Kronos supplies zero volume/amount when these fields are absent.
    frame = pd.DataFrame(rows, columns=["open", "high", "low", "close"])
    frame["volume"] = frame["amount"] = 0.0
    seed = hashlib.sha256(json.dumps([start, step, rows]).encode()).digest()
    torch.manual_seed(int.from_bytes(seed[:4], "big"))
    count = 24
    # One batch element per path. Averaging samples here would discard the spread.
    outputs = predictor.predict_batch(
        [frame] * count,
        [stamps.iloc[:-horizon]] * count,
        [stamps.iloc[-horizon:].reset_index(drop=True)] * count,
        pred_len=horizon,
        sample_count=1,
        verbose=False,
    )
    paths = [out.close.tolist() for out in outputs]
    if len(paths) != count or any(
        len(path) != horizon or not all(math.isfinite(x) and x > 0 for x in path)
        for path in paths
    ):
        raise RuntimeError("Invalid output")
    return {
        "model": "Kronos-base",
        "paths": paths,
        "cutoff": start + step * len(rows),
        "step": step,
    }


class Handler(BaseHTTPRequestHandler):
    def setup(self):
        super().setup()
        self.connection.settimeout(5)

    def authorized(self):
        return (
            self.path == "/forecast"
            and self.headers.get("Host") == "127.0.0.1:8798"
            and self.headers.get("Origin") in allowed
        )

    def reply(self, code, data=None):
        body = json.dumps(data).encode() if data else b""
        self.send_response(code)
        self.send_header("Access-Control-Allow-Origin", self.headers["Origin"])
        self.send_header("Access-Control-Allow-Methods", "POST")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if body:
            self.wfile.write(body)

    def do_OPTIONS(self):
        if not self.authorized():
            return self.send_error(403)
        self.reply(204)

    def do_POST(self):
        if not self.authorized():
            return self.send_error(403)
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if (
                self.headers.get_content_type() != "application/json"
                or not 0 < size <= 65536
            ):
                raise ValueError()
            data = predict(json.loads(self.rfile.read(size)))
        except (ValueError, TypeError, RecursionError):
            return self.reply(400)
        except Exception:
            return self.reply(503)
        self.reply(200, data)

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    HTTPServer(("127.0.0.1", 8798), Handler).serve_forever()
