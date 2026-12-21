# Select the smallest failing boundary

From services/control-plane run `python -m pytest src/apps/<app>/tests` for ctconfig, scoring, experiments or ct, narrowing to the failing test first. Use PostgreSQL for lock, ordering and duplicate-dispatch races. From services/evaluation-gate run `python -m pytest tests`. From root inspect [replay tests](../../../../replay/tests/) for evaluator and protocol coverage. For UI, follow [frontend checks](../../mlops-paas-frontend/references/i18n-and-quality-gates.md).

| Symptom | First observations |
|---|---|
| Setup blocked | readiness reason, serving Version, pins, tenant and recipe |
| Replay stalled | session state, task claim, scoring results, label cutoff, signed delivery, feedback |
| Gate never starts | admission, Candidate staging, backend agreement and workflow result |
| PASS without switch | mode, pending approval, baseline, revision, probe and rollback |
| Missing report | session terminal state, importer validation, account and permission |

Read [production operations](../../../../docs/dev/self-service-production-operations.md) for rollout and smoke checks. Render manifests offline first. Report separately what the checkout specifies, what tests prove and what was observed on a live cluster.

## Regression entry points

- [Pinned dataset replay](../../../../services/control-plane/src/apps/experiments/tests/test_dataset_replay.py) and [feedback delivery](../../../../services/control-plane/src/apps/experiments/tests/test_session_feedback.py).
- [Candidate on Argo](../../../../services/control-plane/src/apps/experiments/tests/test_candidate_replay_argo.py), [live modes](../../../../services/control-plane/src/apps/experiments/tests/test_ct_stage_a.py) and [PostgreSQL locks](../../../../services/control-plane/src/apps/ct/tests/test_predict_lock_postgres.py).
- [Matrix](../../../../services/control-plane/src/apps/experiments/tests/test_r3_matrix.py), [operator controls](../../../../services/control-plane/src/apps/experiments/tests/test_r4_admin_rq2.py), [tenant isolation](../../../../services/control-plane/src/apps/experiments/tests/test_r5_multitenant_isolation.py) and [benchmark import](../../../../services/control-plane/src/apps/experiments/tests/test_benchmarks.py).
