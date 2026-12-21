# Evaluation Gate

Start with [runner](../../../../services/evaluation-gate/runner.py). Trace the operation, attempt, pinned targets, health checks, dataset digests, predictions and result PUT. Gate compares Candidate and Champion across evaluation sets. Baseline computes Candidate evidence for publication. Keep error results distinguishable from scored outcomes.

Trace [Gate ownership](../../../../services/control-plane/src/apps/ct/gate.py), [Argo adapter](../../../../services/control-plane/src/apps/ct/argo_gate.py) and [workflow](../../../../k8s/argo/workflows/evaluation-gate/). Confirm the current attempt and Candidate match before accepting results. A successful workflow alone cannot authorize cutover. Follow [publication](../../mlops-paas-ct-replay/references/candidate-gate-and-cutover.md).

Run `python -m pytest tests` from services/evaluation-gate and the affected CT tests. Include malformed scores, dataset mismatch, stale result and unavailable target. Keep signed URLs out of diagnostics.
