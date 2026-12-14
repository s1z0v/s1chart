"""Optional offline test. Run in the Kronos environment with both weights cached."""

import os
from pathlib import Path
import runpy
import sys

demo = Path(__file__).resolve().parents[1] / "demo"
sys.path.insert(0, str(demo))
os.environ["KRONOS_KV_CACHE"] = "0"
worker = runpy.run_path(str(demo / "kronos.py"))
predict = worker["predict"]
predictor = worker["predictor"]
decode = predictor.model.decode_s1
case = {
    "start": 1797102000000,
    "step": 60000,
    "bars": [[120 + i / 50, 126, 119, 121 + i / 50] for i in range(128)],
}
reference = predict(case)
worker["cpu_cache"](predictor, worker["torch"])
optimized = predict(case)
assert optimized == predict(case)
assert predictor.model.decode_s1 == decode
assert optimized["cutoff"] == reference["cutoff"] == case["start"] + 128 * case["step"]
assert len(optimized["paths"]) == 24
assert all(len(path) == 12 for path in optimized["paths"])
delta = max(
    abs(x - y)
    for a, b in zip(reference["paths"], optimized["paths"])
    for x, y in zip(a, b)
)
print("24 x 12 deterministic paths. Max delta from uncached worker:", delta)
