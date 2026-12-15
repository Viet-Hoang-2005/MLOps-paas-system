# Self-service Replay Candidates

These project routes require an authenticated owner enrolled in self-service. Candidate work also requires the local Docker P4 enablement. A record-only run continues to work without P4.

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

Apply the Control Plane migrations and start the local API and worker with `CT_CANDIDATE_ENABLED=true` in addition to the existing CT, self-service and scoring flags. The Candidate enablement requires Docker for training, building, staging and Gate. The default setting is off. The built-in runner files are a frozen copy of M0 in the Control Plane build context. An isolated test checks their parity against the original recipe.
