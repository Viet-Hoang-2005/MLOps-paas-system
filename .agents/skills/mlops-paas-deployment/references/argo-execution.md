# Argo execution

Start at `services/control-plane/src/infrastructure/execution/argo_backend.py`, then follow the Argo EventSource/Sensor to the template under `k8s/argo/workflows/`. Confirm the event identifiers, workload labels, callback capability and service account at each hop. Workflows run in `mlops-paas-execution`; training resources run in `mlops-paas-training`.

Build, CT Gate, and Deployment dispatch select `user-runtime` for tenant workloads and `worker` for the configured research projects. See the [dispatch logic](../../../../k8s/argo/workflows/operations/scripts/job_ops.py) and [Karpenter pools](../../../../k8s/cluster/capacity/karpenter/nodepools.yaml).

## Build and logs

The current [build Workflow](../../../../k8s/argo/workflows/build/workflow.yaml) prepares the package, runs Kaniko to write `/workspace/image.tar`, then runs Skopeo to push the archive to Harbor. When `result_upload_url` is set, it persists the image URI and digest before the success callback. Verify the live template before changing the stages or installing cache.

For missing Build logs, compare the Workflow's pod label `mlops-paas.io/build-id` with Alloy's discovery label `__meta_kubernetes_pod_label_mlops_paas_io_build_id` in [alloy.yaml](../../../../k8s/gitops/production/applications/addons/alloy.yaml). Then check the emitted Loki labels against query construction in [runtime_logs.py](../../../../services/control-plane/src/infrastructure/telemetry/runtime_logs.py) and the owning API. Check the Build UUID and tenant scope; task log availability and Build completion are separate observations. Local builds use the Docker log path.

## Training and runtime lifecycle

The [training Workflow](../../../../k8s/argo/workflows/training/workflow.yaml) creates Kubeflow Trainer v2 `TrainJob` resources. Follow the managed runtime and workload tree through [Trainer v2](../../../../k8s/argo/workflows/training/workflow.yaml). Preserve job/tenant ownership labels, optional Project identity, trusted preparation and read-only Input. Keep init and main runner image references aligned and out of tenant control.

For deploy/delete/reconcile, follow the owning workflow's trusted status reporter and scope, then verify delayed results and cleanup fences against the Control Plane. See [operations and validation](operations-and-validation.md) for render and live boundaries.

## Dispatch and recovery

Trace [Sensor](../../../../k8s/argo/events/sensor.yaml) to the operation dispatcher, then the actual Workflow and child workload. For training follow TrainJob to JobSet, Job and Pod. Inspect init and trainer logs separately from Argo submission logs. Compare NodeClaim registration with Pod scheduling and image pulls.

For a missing callback check the external ID, observed terminal state, execution lease, trusted result and [reconciler](../../../../services/control-plane/src/apps/deployment/reconciliation.py). A stop request or elapsed deadline alone cannot prove termination. Check duplicate, stale and delayed callbacks before retrying cleanup.

Distinguish the [Evaluator Deployment](../../../../k8s/workloads/overlays/production/control-plane/replay/evaluator.yaml) from the [Gate Workflow](../../../../k8s/argo/workflows/evaluation-gate/). Check network access and secret references separately from workflow completion. For Candidate serving trace the staged deployment and publication probe.
