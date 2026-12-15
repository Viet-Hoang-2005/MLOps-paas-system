"""Load the dependency-free CT algorithms from the Control Plane source tree."""

import importlib.util
from pathlib import Path

_SOURCE = (
    Path(__file__).resolve().parents[1] / "services/control-plane/src/ct_statistics.py"
)
_spec = importlib.util.spec_from_file_location("ct_statistics", _SOURCE)
if _spec is None or _spec.loader is None:
    raise ImportError(f"Missing shared CT algorithms: {_SOURCE}")
_module = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_module)

stable_hash = _module.stable_hash
pool_and_rank = _module.pool_and_rank
wilson = _module.wilson
newcombe = _module.newcombe
cbpe_error = _module.cbpe_error
fit_atc = _module.fit_atc
atc_error = _module.atc_error
verify_error = _module.verify_error
decide_b4 = _module.decide_b4
verdict = _module.verdict
