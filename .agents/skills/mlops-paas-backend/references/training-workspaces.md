# Training workspaces and runs

Use the [workspace lifecycle](../../../../services/control-plane/src/apps/training/workspace/) for API, route, snapshot and deletion details, and the [model output contract](../../../../services/control-plane/src/apps/training/outputs/) for Output publication, access and assignment.

| Change or symptom | Start under `services/control-plane/src/apps/training/` |
| --- | --- |
| Draft edits, Run response or history | `workspace/urls.py`, `workspace/api.py`, `workspace/editing.py`, `workspace/runs.py` |
| Pending, timeout, duplicate delivery or preparation recovery | `workspace/preparation.py`, `workspace/runs.py`, `tests/test_async_preparation.py` |
| Runtime adoption, stop or cleanup | `jobs/lifecycle.py`, `jobs/tasks.py`, `workspace/lifecycle.py` and the selected adapter under `src/infrastructure/execution/` |
| One-use runtime configuration delivery | `workspace/runtime_config.py` and `jobs/capabilities.py` |
| Output verification and index | `outputs/finalization.py`, `outputs/index.py`, `jobs/storage_scope.py` |
| Assignment and Build inputs | `jobs/project_assignment.py`, `outputs/selection.py`, `tests/test_project_assignment.py`, `tests/test_build_registration.py` |
| Input or Output download | `outputs/downloads.py`, `tests/test_workspace_downloads.py` |

The Workspace owns mutable Input, config and Secrets; each Run creates a new immutable job. For a Pending job with no `submitted_at`, trace publication, preparation lease, and admission before investigating Docker/Argo. Preserve the revision/run key replay behavior, stale-token fencing and resource reservation at admission. A preparation failure retains the draft and history entry. Job deletion leaves workspace drafts intact.

Output completion requires verification and atomic indexing. The runner sends a temporary `model.tar.gz`; a post-commit cleanup task removes that scoped transport object. Public reads use indexed Model/Metadata, while indexed `_mlops` stays private. Artifact assignment and the Build snapshot use explicit saved selections and `output_revision`.

Test the changed stage and its adjacent failure/replay path. Use a real PostgreSQL test when verifying lock or ordering semantics. Treat prior development reset procedures in the lifecycle docs as historical rollout details for those changes.
