# Candidate execution and publication

1. Follow [pipeline](../../../../services/control-plane/src/apps/ct/pipeline.py) from MaintenanceRun through immutable Training input, output assignment, Build, registered Candidate, staging and Gate. Check each stored step and its external job before retrying. A staged Version may serve fixed-version probes while the old Champion still serves traffic.
2. Inspect the [Gate contract](../../mlops-paas-backend/references/evaluation-gate.md), result and current revision. Separate PASS from publication. Check Stop at Candidate, manual approval or automatic mode against [publication](../../../../services/control-plane/src/apps/ct/publication.py). For self-service replay inspect session-specific manual guards before applying live rules.
3. For Live Manual and Automatic, verify Candidate baseline preparation and artifact pins before switching. Check the expected Champion, staging health, revision, verifying_cutover, gateway probe and resulting applied or rolled_back state. Verify the new baseline and continued CT after success.
4. Trace user decisions and rollback in [candidate](../../../../services/control-plane/src/apps/ct/candidate.py). Compare fixed-version health with Champion routing, previous deployment and active baseline. If rollback fails or serving is uncertain, stop further mutations and report observed IDs and timestamps.

Exercise stale approval, changed pins, failed probes, repeated completion and manual rollback in isolated tests.
