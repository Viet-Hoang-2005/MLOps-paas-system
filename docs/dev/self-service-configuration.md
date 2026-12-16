# Self-service CT configuration

Enable `CT_ENABLED` and `CT_SELF_SERVICE_ENABLED` and grant `ctconfig.use_self_service` to the participating Project owners. The dataset reader also requires `catalog.add_dataset`. Baseline scoring and Replay binding require `SCORING_ENABLED`, `scoring.run_scoring`, and the internal scoring gateway configuration. The research endpoint `/api/projects/{pid}/ct/configuration/` still uses its operator catalog.

## Import a sealed RQ1 snapshot

Run the management command with the snapshot directory, entitled owner's public ID, private Project ID, and Version ID.

```sh
python manage.py import_sealed_snapshot /path/to/snapshot-id \
  --owner OWNER_UUID --project PROJECT_UUID --version-id VERSION_UUID \
  --mappings /path/to/mappings.json
```

The directory name must match the SHA-256 of its sealed manifest. Each listed member becomes a separate read-only dataset under the selected Project, with its original relative path, checksum, and snapshot ID. The same command can be retried with the same bindings.

The optional mappings JSON is keyed by member filename. Each entry has a `document` containing a standard L1 dataset mapping and may name a separate CSV member with `labels_file`. Mapped CSVs must pass L1 validation against the Version schema to reach `ready`. Auxiliary members remain `imported` and are ineligible for Replay selection.

The revision API is under `/api/projects/{pid}/ct/configurations/`. All operations use the Project owner's credentials.

| Method | Path | Operation |
| --- | --- | --- |
| GET | `templates/b4/` | B4 document, parameter descriptions by JSON Pointer, and template provenance |
| POST | `drafts/` | Create a draft with a document and nullable `base_revision_id` |
| POST | `validate/` | Validate a proposed `document` and return prerequisite codes |
| GET / PUT | `{revision_id}/` | Read a revision or update a draft with `expected_version` |
| POST | `{revision_id}/validate/` | Validate a saved draft with `expected_version` |
| POST | `{revision_id}/publish/` | Publish with `expected_version` and `Idempotency-Key` |
| GET | ``, `current/`, `diff/?from={uuid}&to={uuid}` | List revisions, fetch the published head, or compare documents |
| GET | `{revision_id}/export/` | Download the policy JSON with `schema_version` and empty bindings |
| POST | `import/` | Create a draft from `document` and explicit `remap` for every binding |
| GET / POST | `{revision_id}/baseline/` | Read provenance and baseline state or start a baseline job |

JSON and form writes use P0 validation. Form clients serialize the `document` and `remap` fields as JSON objects. A record-only configuration keeps `recipe_id` null. Candidate execution requires the P4 Project recipe source and returns `feature_blocked` with `recipe_published` until that source is available.

Publishing records intent and protects the dataset snapshot. Call the baseline endpoint separately to score the labelled reference and calibration splits through the published Version. Baseline source files live under the Project's `ct/baselines/` prefix. The API returns their checksums and calibration provenance. A Champion switch makes the baseline stale even if the original deployment becomes active again. Compute it again after returning to the original Version or publish a new draft bound to the new Champion.

P3 session creation calls `apps.ctconfig.execution.materialize(project, revision_id, session_id, scenario, pool_capacity=...)` inside its Project-scoped idempotent create transaction. Supply the session's assigned UUID and per-pool capacities calculated from the bounded Replay rows using the policy seed. The return values are the fresh execution policy and label budget. Bind them to the new session and derive isolated sample IDs from its UUID. A repeated create keeps the same session, execution policy, and ledger. Record-only CT evaluation can record RETRAIN without creating a maintenance run.
