# Self-service Replay label delivery

The Control Plane authorizes each delivery. The Evaluator reads the sealed private label object and submits eligible labels to CT's internal feedback endpoint. CT commits each reservation and its ledger charge in the same transaction.

## Replay runtime integration

At creation, copy the ready dataset's label metadata into the immutable session pin. `apps.experiments.session_feedback.LabelPin` takes `project_id`, `session_id`, `revision_id`, and `snapshot_id` as UUIDs. `revision_id` is the published configuration revision. `snapshot_id` is the ready Dataset's public UUID. Copy `labels_key` and `labels_sha256` from that Dataset row and hold a `DatasetReference` for the session. Use the same revision when creating the session's pinned-Version `ScoringSession` with `scope="replay"` and `subject_id=session.public_id`.

L1 publishes the UTF-8 CSV `sample_id,label,label_time` at `users/<tenant>/models/<project>/datasets/<snapshot>/private/labels-<sha256>.csv`. The file contains source IDs, binary `0` or `1` class keys, and label times from the dataset's clock. Label times are ordinal integers, timezone-aware timestamps, or empty. Project deletion removes the object through the existing Project prefix cleanup. The Dataset API keeps the label object metadata private.

L9 stores the frozen `{session_sample_id: source_sample_id}` mapping on `EvidenceWindow.replay_keys` and links the window to the Replay session. P0 defines the sample ID as `uuid5(session.public_id, source_sample_id)`. The existing `execution` and `run_number` fields track the execution policy and rerun. Each rerun gets its own session UUID and sample IDs.

Call `session_feedback.deliver(session, pin, request_id, ...)` from the authorized reconciliation task with the persisted session and a pending CT request UUID. Keep the API and task owner and plan checks. The helper also checks the active private Project, the owner's dataset and pinned-scoring permissions, the ScoringSession revision and Version, and the request's window, execution policy, budget, expiry, and reserved samples. It builds the item list from the current DB reservations and the frozen window mapping. After matching the pin against the ready Dataset row, it generates an internal S3 GET for at most 60 seconds, capped by the CT deadline. Keep the pin, signed body, bearer token, and GET URL out of browser responses and logs.

For the P0 `dataset_column` clock, pass `label_cutoff` as the current simulated ordinal or timezone-aware ISO timestamp in the Dataset clock's units. The Evaluator submits labels whose arrival is at or before the cutoff. For `fixed_delay`, L9 computes eligibility from its pinned scenario and passes `eligible_sample_ids` as the due subset of the request's currently reserved session sample UUIDs. Omit `label_cutoff` in that mode. For `never`, skip delivery. Reconciliation should call the helper again while pending items can still become due.

## Internal HTTP contract

`POST /deliver` accepts a UTF-8 JSON body with `X-Replay-Signature` equal to the hex HMAC-SHA256 of the exact body, using `RQ1_REPLAY_EVALUATOR_KEY`. The Control Plane adds `Authorization: Bearer <CT evaluator token>` when it reissues the capability. `items` binds each CT reservation UUID to its session-scoped sample UUID and source sample ID. The Evaluator validates that mapping, verifies the complete CSV against the signed digest before posting any feedback, and submits only those items. The response body is empty.

```json
{
  "mode": "session-v1",
  "project_id": "10000000-0000-4000-8000-000000000001",
  "session_id": "20000000-0000-4000-8000-000000000001",
  "revision_id": "30000000-0000-4000-8000-000000000001",
  "snapshot_id": "40000000-0000-4000-8000-000000000001",
  "request": "50000000-0000-4000-8000-000000000001",
  "deadline": "2027-01-01T12:30:00+00:00",
  "grant_expires_at": "2027-01-01T12:01:00+00:00",
  "labels_url": "https://object-storage.example.invalid/snapshot-labels.csv?signature=example",
  "labels_sha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "label_cutoff": 1080,
  "items": [
    {
      "item_id": "60000000-0000-4000-8000-000000000001",
      "session_sample_id": "60fc6286-cb7f-523c-8ec8-a715ed6c9edb",
      "source_sample_id": "row-42"
    }
  ]
}
```

| Status | Meaning |
| --- | --- |
| `204` | This pass completed, no labels are due, or the CT deadline elapsed. The Control Plane checks the reservation state to see what remains pending. |
| `400` | Invalid payload, label mapping, object format, or digest, or session mode is disabled. |
| `403` | Invalid HMAC or expired storage grant. |
| `428` | Missing or stale callback capability. The Control Plane uses the existing reissue path and repeats the request with a fresh bearer token. |
| `503` | Delivery slots, storage, or callback unavailable. Retry from the persisted reservations. |

`POST /internal/ct/label-requests/{request}/feedback/` uses the bearer token and `Idempotency-Key: replay:{item_id}`. Each callback body contains the reservation UUID (`item_id`) and the binary label as a string. CT returns `201` for an identical repeat and commits the ledger charge once. Evaluator replicas keep callback capabilities in memory. Any replica can use a newly issued token, and a restart leaves pending items in the Control Plane database for the next reconciliation pass.

## Running both modes

Start `python -m replay.ct_evaluator --self-service` for session delivery. Add `--bundle PUBLIC RESTRICTED` once per RQ1 bundle to serve both modes from the same process. Existing RQ1 invocations keep their bundle arguments and checksum-based request contract. The Evaluator needs network access to the internal Control Plane and the storage endpoint used in the private presigned URL. The storage reader verifies a fresh copy per authorized delivery and bounds temporary storage to 512 MiB per delivery slot.
