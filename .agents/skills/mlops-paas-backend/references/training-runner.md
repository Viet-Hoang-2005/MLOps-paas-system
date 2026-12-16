# Training Runner

The Training Runner (`services/training-runner/`) executes user-supplied training code in an isolated sandbox. User training code is treated as an **Untrusted Workload**.

## Core Responsibilities

1. **Identity Invariant:** Operates strictly with `TRAINING_JOB_ID`.
2. **Untrusted Code Sandbox:**
   - Never receives AWS credentials (`AWS_ACCESS_KEY_ID`), PostgreSQL credentials, or system Redis write access.
   - Operates solely through scoped Presigned S3 URLs and a short-lived, signed **Capability Token**.
3. **Workspace Isolation:**
   - Workspace runs consume prepared, read-only Input at `SM_CHANNEL_TRAIN`. Use `MLOPS_WORK_DIR` for writable work. Check the selected input contract before changing legacy paths.
   - Installs job requirements (`requirements.txt`).
4. **Subprocess Lifecycle & Process Group Cleanup:**
   - Executes main script (`ENTRY_POINT`, default: `train.py`) in an isolated subprocess.
   - Manages a dedicated process group (`os.killpg`). Upon receiving `SIGTERM` (job cancellation), terminates the entire process tree to prevent zombie processes and GPU memory leakage.
5. **Real-time Metric Protocol:**
   - Parses stdout/stderr for structured metric lines:
     `METRIC_JSON {"epoch": 1, "loss": 0.25, "accuracy": 0.94}`
   - Streams metric events and application logs to Redis (`training_logs:{job_id}`) or Grafana Loki.
   - Logs supported params/metrics through Control Plane MLflow endpoints; never uploads the output package through the artifact proxy.
6. **Output Bundling & Verification:**
   - Collects trained model artifacts (`/workspace/model/`), metrics, parameters, and model insights (`feature_importance.json`, `coefficients.json`).
   - Packages Output v2 into private `model.tar.gz` (`model/`, `metadata/`, `_mlops/`) and uploads it using a presigned URL.
   - On successful execution, a trusted reporter callback to `/internal/webhooks/training-jobs/<id>/` or the execution observer queues verification in Control Plane. Control Plane verifies and indexes the files before marking the job Completed, then removes the temporary archive.

Pip installs stream through a Linux PTY, preserving progress bars. RuntimeLog redacts detail/progress before Redis/Loki delivery. TERMINAL_PROGRESS JSON records contain text/done and are display-row updates, never metric events. Keep bounded update frequency, process-group cancellation and isolated pip env. See services/training-runner/README.md.
