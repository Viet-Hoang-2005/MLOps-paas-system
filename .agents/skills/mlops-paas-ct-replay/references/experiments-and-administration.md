# Experiments and administration

- CT Matrix and Compare Runs: follow [matrix](../../../../services/control-plane/src/apps/experiments/matrix.py) through plan expansion and session execution. Compare the same inputs, revision, seed and complete windows. Distinguish failed or incomplete cells from measured zero.
- Dashboard Experiments: trace [pages](../../../../web/src/features/experiments/pages/) to the replay report, benchmark importer or resilience API. Check ownership and [entitlements](../../../../services/control-plane/src/apps/experiments/entitlements.py) for both reads and commands.
- Web Admin: trace [admin](../../../../web/src/features/admin/) to admin_urls, admin_api and [admin service](../../../../services/control-plane/src/apps/experiments/admin_service.py). Verify backend permission checks with separate accounts. Hidden controls alone cannot enforce access.
- RQ2: distinguish viewing results from starting [operator runs](../../../../services/control-plane/src/apps/experiments/resilience_runner.py). Inspect scope, allowlist, target ownership and cleanup before any authorized intervention.

- Service Plans grant Live CT, Replay, and Candidate independently. Access Mode controls inference authentication. Trace effective Project capabilities through [access.py](../../../../services/control-plane/src/apps/ctconfig/access.py) and execution limits through [entitlements.py](../../../../services/control-plane/src/apps/experiments/entitlements.py). Include a Public Project and a Live-only Plan when verifying changes.
