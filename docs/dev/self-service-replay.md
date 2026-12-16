# Dataset Replay runtime

Project owners with `ctconfig.use_self_service`, `catalog.add_dataset`, and `scoring.run_scoring` can use dataset Replay on private Projects when CT, CT self-service, and scoring are enabled. RQ1 uses its existing demo permission and catalog.

## Replay plans

The `self-service` plan is the default for accounts with the existing self-service permissions, including members of the self-service group. It adds no caps beyond the existing scenario and runtime limits. Operators can assign another `ReplayPlan` through a `ReplayPlanAssignment` for an account. An assignment still requires the existing permissions, feature flags, and Project ownership.

A plan can disable Replay or cap windows, scored predictions, and Candidate vCPU-seconds per run. A null field leaves that dimension to the existing limits. The API checks the plan when previewing, creating, and starting a run. Replay and scoring workers recheck it against the sealed manifest, and Candidate workers recheck their compute cap before advancing work.

1. Publish a Replay configuration revision and compute its baseline for the active Champion. Use a ready snapshot containing a Replay split.
2. Preview a `ReplayScenarioPreviewRequest` with `POST /api/projects/{project_id}/replay/scenarios/preview/`. The response includes the window count, effective row cap, label quotas, estimated wall time, and blocking conditions. Submit the same document to `POST /api/projects/{project_id}/replay/scenarios/` to seal the server-generated manifest. The response includes the scenario ID and checksum. GET on that collection lists sealed scenarios.
3. Send `ReplaySessionCreateRequest` to `POST /api/experiments/replays/` with an `Idempotency-Key`. Repeat the same request to recover its session after a lost response. Use a fresh key and the terminal session ID in `rerun_of_session_id` for Run again. Each session has its own policy, label budget, and sample IDs.
4. POST the current `expected_version` and an `Idempotency-Key` to `/api/experiments/replays/{session_id}/{action}/`. The session exposes the available actions. Pause lets a registered window settle and pauses scoring between batches. Stop discards late scoring results, releases reservations, and waits for outstanding Replay work.

The manifest pins the Version, deployment, image digest, revision checksum, dataset digest, and simulated period. The policy seed controls pool assignments. The scenario seed controls fixed label delays. Window pace limits how often new windows can start. The content-addressed label key and digest remain server-side. Dataset-column label times use the dataset clock when sending the signed grant.

Scoring claims and commits a batch with a lease. HTTP inference and dataset reads run outside the Project lock. The reconciler registers only a complete window and rechecks the session, lease and pins before writing evidence. Each logical prediction uses `uuid5(session_id, source_sample_id)`. Live Django selectors and Evidently's live SQL exclude records scoped to a Replay session. Replay drift reads the sealed window through its CT-managed monitor.

Apply the `production` and `experiments` migrations before starting updated workers or Evidently. Enable the existing service token and Evaluator session delivery for the integration lane. Record-only sessions can log RETRAIN and leave the serving deployment untouched. Candidate-only runs require the P4 recipe and Gate wiring.
