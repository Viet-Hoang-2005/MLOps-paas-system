# Setup and immutable inputs

1. From the CT Setup screen trace the selected serving Champion, raw schema, binary mapping, calibration and threshold. Check [configuration](../../../../services/control-plane/src/apps/ct/configuration.py) and the actual readiness reasons for the selected action.
2. Follow [dataset ingestion](../../../../services/control-plane/src/apps/ct/datasets.py) through upload, validation, private label separation and ready snapshot. Check tenant/project scope, checksum, sample identity and time ordering. Keep signed URLs and private labels out of responses and logs.
3. Inspect [revision creation](../../../../services/control-plane/src/apps/ctconfig/revisions.py), bindings and snapshots. Resolve pinned inputs and baseline for that revision. Editing a draft or running again must preserve earlier results.
4. Trace [recipes](../../../../services/control-plane/src/apps/ct/recipes.py) before scheduling Candidate training. Check workspace revision, declared outputs, resource constraints and dry-run evidence. Distinguish validation from an actual dry-run job that consumes compute.

Evaluate prerequisites by capability. A record-only replay can operate without authorizing training or deployment. Keep static catalog provisioning specific to the paths that consume it.
