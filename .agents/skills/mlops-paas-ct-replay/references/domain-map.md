# Follow a CT request

Start at the [router](../../../../web/src/app/router/AppRouter.tsx), match the feature API to [Django routes](../../../../services/control-plane/src/config/urls.py), then trace the owner below. Keep the public project, revision, session, run and version IDs distinct. Map internal IDs inside the tenant-scoped lookup.

| Question | First owner under Control Plane | Next boundary |
|---|---|---|
| Which revision and inputs are pinned? | [ctconfig](../../../../services/control-plane/src/apps/ctconfig/) | snapshots, bindings, baseline, execution |
| Can this evidence cause a maintenance action? | [ct](../../../../services/control-plane/src/apps/ct/) | evidence, policy, pipeline, publication |
| Who advances sessions and matrices? | [experiments](../../../../services/control-plane/src/apps/experiments/) | session feedback, reports, tasks |
| Which Version scored a sample? | [scoring](../../../../services/control-plane/src/apps/scoring/) | internal model client and result persistence |
| When can a label be delivered? | [session feedback](../../../../services/control-plane/src/apps/experiments/session_feedback.py) | [Replay Evaluator](../../../../replay/ct_evaluator.py) |
| Does a Candidate qualify? | [CT Gate](../../../../services/control-plane/src/apps/ct/gate.py) | [Evaluation Gate](../../mlops-paas-backend/references/evaluation-gate.md) |

Read the [architecture](../../../../docs/dev/ct-replay-self-service-architecture.md) for terminology. Verify state guards against the current code and tests. Separate session progress, MaintenanceRun outcome, serving pointer and research report in diagnosis.
