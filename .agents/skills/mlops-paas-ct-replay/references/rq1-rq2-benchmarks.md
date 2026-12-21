# Reproduce a thesis experiment

Start with the [benchmark guide](../../../../docs/dev/rq1-rq2-benchmark-guide.md) and [protocol v2](../../../../replay/demo-protocol-v2.json). For an existing result, match its recorded protocol, source revision, manifest digest, model, data, seed and environment. Keep examples and locked pilot choices out of general tenant defaults.

- From repository root inspect `python -m replay.demo --help` and `python -m replay.demo validate`. Use inventory, report and verify for the selected evidence directory. Check approvals and budget for the specific run before infrastructure or paid work.
- RQ1: trace [Pilot](../../../../replay/pilot.py), [offline matrix](../../../../replay/rq1/) and [report import](../../../../services/control-plane/src/apps/experiments/importer.py). Record onset, recovery criterion, complete windows, label/compute costs and censored episodes as defined by the selected protocol. Distinguish uploaded benchmark evidence from interactive sessions.
- RQ2: check the [variant definitions](../../../../services/control-plane/src/apps/experiments/rq2-v1.json), runner and resilience_k8s adapter. Record fault time, detection, recovery, cleanup and failed trials. Scope fault injection to an explicitly authorized isolated target and time window. Verify restoration before the next trial.

Use [verification models](../../../../docs/dev/self-service-verification-models.md) for Diabetes, BAF and Bank Marketing examples. Report synthetic, local and Production evidence separately.
