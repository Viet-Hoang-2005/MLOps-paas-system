# Routing and state

## Route conventions

- Routes are lazy-loaded in the app router.
- The URL is the durable source for selected project, job, build, run, version, and active detail tab.
- localStorage may be fallback state, not a replacement for route identity.
- Coordinators render nested pages through `Outlet` and provide a typed Outlet context.
- Child pages do not duplicate coordinator queries or lifecycle state.

## Current coordinated workflows

- Project creation/edit is one Preview form; deployment wizard is Build → explicit Register → Deploy. Editing Preview never changes Running snapshots.
- Training creation: New Workspace on TrainingModelPage directly creates an account-owned Workspace through a mutation, then opens /dashboard/training/workspaces/:workspaceId. The button is disabled while pending and reports errors without navigation; there is no /training/new route. Run creates a new immutable job and opens /dashboard/training/workspaces/:workspaceId/job/:jobId. TrainingJobDialog lists paginated runs; Back to current Workspace only navigates. The /job/:jobId/project page opens assignment with an explicit run selector. Back opens the selected job snapshot. Successful Save opens `/dashboard/training`. Project is an optional suggestion until Save.
- Training snapshots use TrainingWorkspacePage; logs, metrics, config and Output are composed there. No standalone detail tabs or old job routes. Next requires completed, verified Output and no pending deletion. TrainingJobAssignProjectPage loads the nested owner-scoped workspace/job endpoint independently.
- Main pages use `/dashboard/projects/:modelId/{overview,deployment,monitoring,training,versions,ct}`, where `modelId` is the Project UUID. Build/monitoring forms own explicit project selectors. `/dashboard/training` is global with all/unassigned/Project filters and always allows creation. API tokens live at `/dashboard/api-keys`.
- Build selects Preview/Training via URL `projectId/source/jobId`, snapshots inputs, and persists `buildId`. Register polls until `registered` plus `version_id`, then opens `/dashboard/deployment/run/:projectId/:buildId` without deploying. Run validates registered Build/project/version, changes Build route when selecting another version, and creates deployment only on explicit Terminal action; `deploymentId` query restores the attempt/logs. Versions only navigates to Run. No legacy create-deployment route or step query.
- Global Header search opens the selected Project's Overview. The Project selector in each supported section preserves that section. Confirm the route owner before changing how the Project boundary resets state.
- Feature owners include projects/deployments/monitoring/training/versions/api-keys. `features/ct` owns both `/dashboard/ct` and `/dashboard/projects/:modelId/ct`. Overview source/reference are read-only Running snapshots; name/description/access are project-level immediate updates.

## Navigation rules

- Local Overview metrics poll Docker snapshots at 5s while foregrounded; retain at most 60 points/5 minutes only for the mounted page. Reset for new Running deployment, skip RPS across counter resets/outages, and don't show stale values as current measurements. Production keeps its separate Prometheus history mode.

- Back/step navigation uses the same validation and persistence rules as footer actions.
- Dirty local files/forms use SPA blocking plus a confirmation modal; `beforeunload` covers refresh/close.
- Direct URLs missing required IDs must route to the earliest recoverable step.
- Do not use component-local tab state when the route represents the tab.

## Training workspace state

- Merge code/data into one Input tree and editor. Double-click and selected-row Edit open the same dialog; give drag/drop equivalent menu/keyboard actions. Output is read-only. Keep fixed singleton root requirements.txt rules in both frontend and backend.
- Run awaits every dirty editor/config save, then submits workspace revision/run_key to create a new job. No public Clone/Retry drafts. An active run/reservation/cleanup locks the workspace; a job route displays its own frozen snapshot/logs/output and is always read-only. Closing does not cancel the runtime. Continue requires completed plus verified available model.
- Keep Environment/Secrets outside the tree/downloads. Secret API reads show names only. Show local GPU UUID capability and current memory availability; retain production T4/A10G and quota validation.
- Assignment preserves existing Project metadata and Model Preview. Supplemental artifacts/build requirements use output_revision conflicts. Build chooses Preview or an assigned successful Training Job explicitly. Local frontend state must not silently overwrite a newer server revision.
- Output v2 exposes fixed Model/ and Metadata/ roots only; private model.tar.gz and _mlops are never client download targets. Assignment always uses shared Select for the model, even a singleton. Six Advanced slots default to unused and accept explicit Metadata JSON or FileDropzone upload (1 MiB). Never infer filename roles. Reload saved choices, clear stale source choices on mode changes and block Save after a 409 until reload. See the [model output contract](../../../../services/control-plane/src/apps/training/outputs/).

Workspace Input/Output Download follows selection: file -> original file, folder -> folder ZIP, no selection -> entire area ZIP. Disable it when the selection has no files (empty folders included), while busy or when Output is purged; zero-byte files are still downloadable. Save dirty draft buffers before Input downloads. Use the authenticated blob API and Content-Disposition filename; never convert binary downloads to text or silently download the first Output item. Clicking the selected item again clears selection. Read failures must allow retry without locking further editing.

Workspace table columns: UUID, job_count, aggregate state, Created/Updated at, Open/Run/Delete. Run action navigates to Terminal without submitting. Delete is disabled when `job_count > 0` or the workspace status is `deleting`. See the [workspace lifecycle](../../../../services/control-plane/src/apps/training/workspace/lifecycle.py) for server-side deletion rules.

Run returns Pending/202 immediately and enqueues Input preparation on commit. Preparation claims a submission token before S3 I/O, has a ten-minute deadline, no automatic retry, and cannot reserve quota until admission. FE opens the job snapshot immediately and shows Preparing Input with loading Editor until submitted_at; failed preparation links back to current Workspace. See the [workspace lifecycle](../../../../services/control-plane/src/apps/training/workspace/).

TerminalViewer normalizes TERMINAL_PROGRESS JSON log records into a mutable current row and commits it when done=true; plain log lines remain append-only. Copy uses normalized display text, malformed events stay inert text. Autoscroll compares displayed content so polling without new content does not pull the reader down.

For Assignment UI changes, start at [TrainingJobAssignProjectPage](../../../../web/src/features/training/pages/TrainingJobAssignProjectPage.tsx). Use the workspace page test for snapshot navigation and add a focused form test when editing field behavior. Confirm the assignment contract with the backend project assignment tests.
