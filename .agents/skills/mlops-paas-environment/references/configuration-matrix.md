# Configuration Matrix

Repository-managed Python tooling and application images use Python 3.12. The Ansible controller uses a Python 3.12 virtual environment, and bootstrap uses system Python before the [Master interpreter](../../../../ansible/group_vars/master.yml) is available. Check play overrides and worker inventory.

## Environment Comparison Matrix

| Category | Local Docker Compose | Production Kubernetes K3s |
|---|---|---|
| **Execution Backend** | `EXECUTION_BACKEND=docker` | `EXECUTION_BACKEND=argo` |
| **Container Images** | Local Docker daemon cache | Harbor OCI Registry (`user-images/*`) |
| **Relational Database** | Single PostgreSQL container (`mlops_paas_db`) | CloudNativePG HA Cluster (`schema control_plane`) |
| **Redis Connection** | `REDIS_CONNECTION_MODE=direct` (`redis://:$REDIS_PASSWORD@redis-cache:6379/0`, password required) | `REDIS_CONNECTION_MODE=sentinel` (`REDIS_SENTINEL_HOSTS`, `REDIS_SENTINEL_MASTER_NAME`) |
| **Log Storage** | Docker / Redis depending on log type | Argo with LOKI_URL for [runtime logs](../../../../services/control-plane/src/infrastructure/telemetry/runtime_logs.py) |
| **Message Broker** | Single Redpanda container (`redpanda:9092`) | Single-broker Redpanda StatefulSet in `mlops-paas-data` |
| **Storage S3** | [Local fallback](../../../../services/control-plane/src/config/settings/local.py) to MinIO when endpoint and real AWS keys are absent | AWS S3 bucket names from Terraform outputs |
| **Secrets Delivery** | Local `.env` file | AWS Secrets Manager synchronized by External Secrets Operator (ESO) |
| **Public Routing** | Check Compose published ports, Traefik and Vite configuration | AWS ALB + Traefik Ingress Controller + Cloudflare Tunnel |

## Setting Precedence

`EXECUTION_BACKEND` accepts `docker` or `argo` and defaults to `docker`.
Build, deployment, training, drift, and CT Gate all use that setting.

## Logging Configurations

- `LOG_FORMAT`: `console` (human-readable single line, default) or `json` (one-line structured JSON).
- `LOG_LEVEL`: Default `INFO`.
- `LOG_SUMMARY_INTERVAL_SECONDS`: Default `60` (summarizes high-frequency metrics per process every 60s).

## Choose one setup

| Context | Inspect |
|---|---|
| Base local (includes self-service CT/Replay) | [Compose](../../../../docker-compose.yml) and .env.example. Includes `rq1-evaluator --self-service` and the internal `self-service-feedback` network. Verify MinIO initialization, internal endpoint and browser signing host. |
| Catalog reproduction | Base plus [RQ1 overlay](../../../../docker-compose.rq1-replay.yml). Check catalog mounts only for this mode. |
| Production | [Control Plane overlay](../../../../k8s/workloads/overlays/production/control-plane/kustomization.yaml), referenced components, rendered ConfigMaps and secret references. |

Use `docker compose config --services` to inspect the default local self-service stack, or `docker compose -f docker-compose.yml -f docker-compose.rq1-replay.yml config --services` for legacy catalog replay. Avoid dumping resolved secrets. Follow source through [settings](../../../../services/control-plane/src/config/settings/), backend factory and actual API, worker, Beat or Evaluator process. Check each replica after a configuration change. A file edit alone does not update a running process.
