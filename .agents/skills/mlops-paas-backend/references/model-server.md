# Model Server

Production metrics: the Uvicorn parent creates a fresh process-metric directory before importing the app/spawning workers. `/metrics` builds a fresh MultiProcessCollector registry per scrape, aggregating counters/histograms across workers in this pod. Worker restarts must not clear files; parent restarts reset counters. Each production Pod has its own emptyDir. CPU/RAM comes from cAdvisor joined to explicit kube-state-metrics Pod identity labels (tenant/project/version/deployment); never Docker-style labels on Kubernetes. Existing runtimes need redeployment to receive these Pod labels. Local Web realtime still uses Docker SDK and the short-lived Redis request counter.

The Model Server (`services/model-server/`) is the centralized, trusted inference gateway. Worker runtimes (`machine-learning-serving`, `deep-learning-serving`) reside in protected internal networks and do not implement authentication.

## Core Responsibilities

1. **Central Ingress:** Clients use `GET /model-versions/{version_id}/health` and `POST /model-versions/{version_id}/predict` for a specific version, or `GET /projects/{project_id}/champion/health` and `POST /projects/{project_id}/champion/predict` for the active deployment.
2. **Multi-Modal Authentication:**
   - Evaluates model project access mode (`public` or `private`).
   - Verifies Bearer JWTs (`RS256`) against Control Plane's JWKS endpoint (`/api/auth/.well-known/jwks.json`), caching public keys in each process's in-memory `JwksKeyCache`.
   - Accepts only `token_type=access`, issuer `django-control-plane`, audience `mlops-paas`; requires `exp`, `iat`, `jti`, `user_id`, `tenant_id`, `token_type`, `iss`, `aud`. Refresh or other token types return 401 irrespective of blacklist state. Access JWTs remain stateless and valid until expiry; this does not add immediate logout revocation.
   - Validates machine-to-machine Project API Keys (`X-API-Key`) hashed with SHA-256 against PostgreSQL. Redis caches version records. Champion lookup queries PostgreSQL.
3. **Dynamic Multi-Environment Routing:**
   - *Docker Compose:* Uses the endpoint runtime name (e.g. `http://deploy-<deployment_uuid>:5001/predict` for ML).
   - *Kubernetes K3s:* Uses `http://<runtime>-svc.mlops-paas-serving.svc.cluster.local:<port>/predict`. ML uses port `5001` and DL uses `5002` in both environments.
4. **Asynchronous Production Telemetry:**
   - Proxies input features to the target worker using `httpx.AsyncClient`.
   - Returns prediction results to the client immediately.
   - Emits an inference telemetry event to Redpanda Kafka topic `mlops_paas_production_data` in `BackgroundTasks`.
   - Enqueue failures appear in the `inference_enqueue_summary` logs. The prediction success counter increments before the background task, and an enqueue failure leaves the inference response intact.
5. **Observability:** Exposes Prometheus metrics (request counters, latency histograms categorized by tenant, project, and status).
