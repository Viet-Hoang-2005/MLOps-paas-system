# Self-service Replay Candidates

These project routes require an authenticated owner enrolled in self-service. Candidate work also requires the P4 enablement, on the Docker or the Argo (K3s) execution backend. A record-only run continues to work without P4.

## Recipes

`GET /api/projects/{project_id}/ct/configurations/recipes/` returns this object.

```json
{"candidate_enabled": true, "recipes": [{"id": "<uuid>", "document": {}, "checksum": "<sha256>"}]}
```

Use `candidate_enabled` to show Candidate creation and controls. The existing self-service feature and permission checks still apply.

`POST /api/projects/{project_id}/ct/configurations/recipes/` accepts `{}` to freeze the built-in Bank Marketing HGB recipe. To freeze a Workspace snapshot, send a P0 `training.recipe` document as the request body, using the completed Workspace Training Job UUID for `workspace.snapshot_id`. Both forms return the recipe object with status 201. The recipe pins code, configuration, dependencies, feature schema, input purposes and output roles.

## Launch and status

Bind the recipe UUID to `bindings.recipe_id` on the CT policy draft before publishing. Set `cutover.mode` to `manual_approval` to allow manual deployment, or `stop_at_candidate` to evaluate only. Compute budget and the required dataset purposes must be present. Use the existing scenarios preview, save and Replay create routes with `execution_mode: "candidate_only"`. The session's pins and public view retain the P0 Replay DTO.

`GET /api/experiments/replays/{session_id}/candidate/` returns the session's Candidate object or JSON `null` before a maintenance run exists. The object has the following fields.

- `id`, `state`, `reason`, `candidate_version_id`, `deployment_id`, `cutover_at` and `approval`.
- `steps`, keyed by step with status values. Expect `training`, `build`, `staging`, `gate` and `verify_runtime` as those steps begin.
- `gate`, either null or an object with `status`, `reason`, `metric`, `champion`, `candidate`, `delta`, `limits` and `historical`. Gate and historical holdout thresholds come from the pinned revision.
- `can_approve` and `can_reject`, which reflect the current run state and policy.

`POST /api/experiments/replays/{session_id}/approve/` and `POST /api/experiments/replays/{session_id}/reject/` accept `{"run_id":"<uuid>"}`. Both return the updated Candidate object. Approval records the owner and requests deployment only after Gate passes and the pinned Champion and published revision still match. The background worker checks readiness before changing traffic. A rejection leaves the Champion in service and stops the staging runtime. The existing Replay Stop command cancels a run before cutover.

Poll Candidate status for `awaiting_update`, `verifying_cutover`, `applied`, `rolled_back`, `held`, `failed`, `expired` or `superseded`. A stale or ineligible operation returns 409. Inaccessible sessions return 404.

## Report

On a finished or stopped dataset Replay, `GET /api/experiments/replays/{session_id}/report/` returns `{report, details}`. The `report` object follows the P0 `replay.report` v1 schema. `details` includes per-window decisions and label delays, Candidate/Gate/deployment status, and a recovery note when recovery was unmeasured. A report requested before the session ends returns 409. The owner can download the same report and details as JSON or CSV using `?download=json` or `?download=csv`.

## Local enablement

Apply the Control Plane migrations and start the local API and worker with `CT_CANDIDATE_ENABLED=true` in addition to the existing CT, self-service and scoring flags. Training, building, staging and Gate must all use the same backend: Docker locally, or Argo on K3s (see below). The default setting is off. The built-in runner files are a frozen copy of M0 in the Control Plane build context. An isolated test checks their parity against the original recipe.

## Argo (K3s) execution

`ct/recipes.py::enabled` accepts one backend for training, build, deployment and Gate: `docker`, or `argo` when `ARGO_CT_GATE_WEBHOOK_URL` is set. A mixed configuration disables Candidate work. The pipeline in `ct/pipeline.py` is the same on both backends. The backend only changes who runs each step. No WorkflowTemplate or manifest changes.

| Step | Argo execution | Existing owner |
| --- | --- | --- |
| Training | `ArgoTrainingBackend` submits a TrainJob from the frozen recipe, the snapshot purpose files and the declared output roles. It runs on the Karpenter training pool (medium profile, 2 vCPU and 4 GiB). | `infrastructure/execution/training.py` |
| Build | Kaniko build from the Training Job outputs (Build backend `argo`). | `deployment/builds` |
| Staging | The existing deploy Workflow starts the digest-pinned Candidate on the Karpenter `user-runtime` pool, with the Kyverno IMDS gate. | `deployment/serving`, `k8s/argo/workflows/deploy/workflow.yaml` |
| Gate | Argo Workflow with scoped spec and observation capabilities. | `ct/argo_gate.py` |
| Approve and deploy | Unchanged. Approval under the project lock, readiness checks, cutover and rollback run in the Control Plane. | `ct/candidate.py`, `ct/publication.py` |

Each deployment has a separate Deployment and ClusterIP Service in `mlops-paas-serving`. A staging endpoint has no public URL. Readiness marks it successful without changing the Project's active deployment. The Gate checks the deployment IDs, internal URLs and calibration artifacts for both Versions and scores them directly at `deploy-<deployment-uuid>-svc` on port 5001 (ML) or 5002 (DL).

After approval the worker probes both runtimes. Cutover publishes the same staging endpoint and switches the active deployment under the Project lock. The previous Champion stays available for rollback until verification passes. A successful verification retires the old runtime. A rollback restores the healthy previous Champion and retires the Candidate. Gate failure or owner rejection leaves routing unchanged and queues staging cleanup. Project deletion waits for Argo stop confirmations for both runtimes.

### Guards on Argo

- Per tenant, the existing training quota applies. One active Argo job per owner, plus the weekly `cpu_medium` seconds, reserved when the job is submitted and released when Argo confirms the runtime stopped. The policy `compute_budget` still caps vCPU seconds and jobs.
- Per cluster, a Candidate admits one heavy job at a time. Admission is refused with `heavy_job_quota_exceeded` while any other Candidate run, Docker reservation or Argo training reservation is active, or while a finished run's cleanup is pending. While a Candidate run exists, other Argo training submissions fail with `training_concurrency_exceeded` (`training/resources/quota.py`).
- Cancel and failure keep the slot until Argo reports the Training Job stopped, the Build is cancelled and the Gate Workflow is stopped. The cleanup then releases it.
- Manual owner approval, approve under the lock, readiness before and after cutover, rollback, `record_only` with zero jobs, and deletion of Candidates, registry images and Gate artifacts are unchanged.

User training code runs only on Karpenter nodes. No IAM or Terraform changes.

### K3s acceptance, steps 6–8

Run with two enrolled test accounts, one heavy job at a time. Complete steps 1–5 before starting a Candidate.

1. GitOps PR sets `CT_CANDIDATE_ENABLED: "true"` in the Production Control Plane ConfigMap and restarts the Control Plane, worker and beat. Confirm `ARGO_CT_GATE_WEBHOOK_URL` is set. `GET .../ct/configurations/recipes/` returns `candidate_enabled: true` for an enrolled owner.
2. Account A freezes the built-in recipe, binds it, sets `cutover.mode` to `manual_approval`, publishes, and starts a `candidate_only` Replay until RETRAIN.
3. Watch `training`, `build`, `staging` and `gate`. Verify the Candidate is Ready on `user-runtime` and Champion health still identifies the original Version. B's concurrent trial must return `heavy_job_quota_exceeded` during training.
4. After Gate passes, A approves. Verify `verifying_cutover` then `applied` and the new Champion Version. Run B separately and check rollback to B's original Champion.
5. Download each finished session's JSON and CSV reports. Check the Gate and deployment outcome and verify the other account cannot read or export them.
6. Follow [the rollout checklist](self-service-production-rollout.md#10b-bước-68-trên-k3s) for rollback, cancellation, deletion and evidence.
