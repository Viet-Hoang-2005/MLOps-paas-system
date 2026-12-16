# Kubernetes (K8s) - Quản trị Hạ tầng Khai báo & GitOps (Declarative GitOps Platform)

Thư mục `k8s/` chứa toàn bộ cấu hình khai báo (Declarative Manifests) quản lý toàn bộ vòng đời hạ tầng phần mềm, các dịch vụ nền tảng (Platform Services), pipeline thực thi MLOps (Argo Workflows/Events) và các ứng dụng vi dịch vụ (Microservices) của hệ thống MLOps PaaS theo mô hình **GitOps**.

---

## 1. Giới thiệu

### 1.1. Vai trò trong hệ thống
Trong kiến trúc tổng thể, `k8s/` đóng vai trò là **Nguồn chân lý duy nhất (Single Source of Truth - SSOT)** cho toàn bộ cụm Kubernetes:
- Mọi tài nguyên trong cụm Kubernetes (Namespace, StorageClass, CRD, RBAC, NetworkPolicy, StatefulSet, Deployment, Service, IngressRoute) đều được mô tả tường minh bằng code (Kustomize & Helm Charts).
- **Argo CD** đóng vai trò là Controller liên tục đối soát trạng thái mong muốn (*Desired State*) trên nhánh Git `main` với trạng thái thực tế (*Live State*) trên cụm K3s. Bất kỳ sự sai lệch (*Drift*) nào sẽ được tự động đồng bộ hóa (*Self-heal*).
- Không có bất kỳ thay đổi nào được tạo ra bằng các lệnh `kubectl apply/edit` thủ công ngoài môi trường sản xuất; mọi cập nhật đều phải thông qua Git Commit / Pull Request.

```text
+-----------------------------------------------------------------------------------+
|                                 GitHub Repository                                 |
|                               (Nhánh main / k8s/)                                 |
+-----------------------------------------------------------------------------------+
                                         │
                         Tự động phát hiện thay đổi (GitOps)
                                         ▼
+-----------------------------------------------------------------------------------+
|                        Argo CD (Root App: mlops-paas-system)                      |
|                  Điều phối đồng bộ theo 5 Mặt phẳng (5 Planes)                    |
+-----------------------------------------------------------------------------------+
     │                │                 │                  │                │
     ▼                ▼                 ▼                  ▼                ▼
[1. Cluster]    [2. Addons]       [3. Platform]      [4. Execution]   [5. Workloads]
- Namespaces    - Argo CD (Self)  - Postgres HA      - EventBus       - Control Plane
- StorageClass  - ExternalSecrets - Redis HA         - EventSource    - Celery Workers
- Karpenter     - KEDA / Loki     - Observability    - Pipelines      - Model Server
- Keyless Cosign- Kubeflow / Alloy- Harbor / Traefik - NetworkPolicies- Web Frontend
```

---

### 1.2. Các thành phần chính (Kiến trúc 5 Mặt phẳng - System Planes)

Hệ thống được chia thành 5 mặt phẳng độc lập tương ứng với các **Argo CD AppProject**:

| Mặt phẳng (Plane) | Đường dẫn mã nguồn | Argo CD AppProject | Trách nhiệm chính |
|---|---|---|---|
| **GitOps Control Plane** | `k8s/gitops/production` | `default` | Ứng dụng gốc `mlops-paas-system` quản lý AppProject và 36 Child Application. |
| **Cluster Plane** | `k8s/cluster` | `mlops-cluster` | Cấu hình nền tảng cấp cụm: Namespace, StorageClass (`ebs-gp3`), `ClusterSecretStore`, chính sách Kyverno xác minh Cosign và `inject-imds-gate`, cấu hình Karpenter Capacity (NodePools, EC2NodeClasses). |
| **Add-ons Plane** | Helm charts upstream | `mlops-addons` | Các Controller/CRD cơ sở: Self-Managed Argo CD, AWS EBS CSI, External Secrets Operator (ESO), CloudNative-PG, Redis Operator, KEDA, Prometheus Stack, Loki, Alloy, Kyverno, Kubeflow Trainer v2, Headlamp Dashboard. |
| **Platform Plane** | `k8s/platform` | `mlops-platform` | Các dịch vụ dữ liệu & chia sẻ dùng chung: CSDL PostgreSQL HA (CloudNative-PG), Redis HA + Sentinel, Redpanda Kafka, Harbor Registry, Traefik Routing & Cloudflare Tunnel. |
| **Execution Plane** | `k8s/argo` | `mlops-execution` | Động cơ pipeline MLOps: Argo Events (EventBus, EventSource, Sensor), NetworkPolicies cô lập execution, và các mẫu Argo WorkflowTemplates (Build, Deploy, Delete, Drift, Training, Operations). |
| **Workloads Plane** | `k8s/workloads/overlays/production` | `mlops-workloads` | Các microservices nghiệp vụ của tenant và hệ thống: Control Plane API, Celery Worker / Beat / Health-Worker, Model Server Gateway, Redpanda Consumer, Web Frontend. |

---

### 1.3. Luồng hoạt động & Thứ tự đồng bộ (Sync Wave Ordering)

Để tránh xung đột phụ thuộc (ví dụ: Service khởi động trước khi có Namespace hoặc Database, Workload chạy trước khi Database Migration hoàn tất), Argo CD thực hiện đồng bộ theo các **Sync Wave** nghiêm ngặt:

```mermaid
flowchart TD
    W_M50["Wave -50: Cluster Foundation (Namespaces)"]
    W_M40["Wave -40: Core Operators & Drivers"]
    W_M30["Wave -30: StorageClass & SecretStore"]
    W_M28["Wave -28: Cloudflare Zero Trust Tunnel"]
    W_M25["Wave -25..-23: Karpenter & GPU Operator"]
    W_M15["Wave -15..-14: Logging (Loki & Alloy)"]
    W_M10["Wave -10: Data Stores (Postgres, Redis, Redpanda)"]
    W_0["Wave 0: Harbor Registry & Observability"]
    W_10["Wave 10: Execution Pipelines (Argo Events & Workflows)"]
    W_12["Wave 12: Core Backend (Control Plane & DB Migration)"]
    W_15["Wave 15: Edge Workloads (Consumer, Model Server, Web)"]
    W_20["Wave 20: Traefik Public Routing"]

    W_M50 --> W_M40 --> W_M30 --> W_M28 --> W_M25 --> W_M15 --> W_M10 --> W_0 --> W_10 --> W_12 --> W_15 --> W_20 --> Ready["Toàn bộ Hệ thống Hoạt động"]
```

- **Wave -50:** `mlops-prod-cluster-namespaces` (tạo toàn bộ 18 namespace nền tảng).
- **Wave -40:** Cài đặt các operator hạ tầng và Self-Managed Argo CD (`mlops-prod-addon-argocd`, `redis-operator`, `cloudnative-pg`, `external-secrets`, `aws-ebs-csi`, `kyverno`, `monitoring`, `argo-workflows`, `argo-events`).
- **Wave -30:** `mlops-prod-cluster-storage` (StorageClass `ebs-gp3`) và `mlops-prod-cluster-secret-store` (ClusterSecretStore AWS SM).
- **Wave -29:** `mlops-prod-cluster-image-verification` (Kyverno ClusterPolicy kiểm tra ảnh ký điện tử).
- **Wave -28:** `mlops-prod-platform-cloudflare` (Cloudflare Zero Trust Tunnel kết nối sớm để mở remote dashboard quản trị Argo CD / Grafana).
- **Wave -25 đến -23:** Chuỗi triển khai Karpenter CRDs (`-25`) -> Controller & NFD (`-24`) -> NodePools & GPU Operator (`-23`).
  [NodePools](cluster/capacity/karpenter/nodepools.yaml) gồm `training-cpu`, `training-gpu` và `user-runtime`. Pool `user-runtime` có taint `workload-type=user-runtime:NoSchedule` và phục vụ Build, CT Gate và Pod suy luận của tenant.
- **Wave -15 đến -14:** Hệ thống logging tập trung (`loki: -15`, `alloy: -14`) sẵn sàng hứng log ngay từ khi các CSDL khởi chạy.
- **Wave -10:** Khởi tạo các cụm lưu trữ dữ liệu nền tảng (`mlops-prod-platform-postgres`, `mlops-prod-platform-redis`, `mlops-prod-platform-redpanda`).
- **Wave 0:** `mlops-prod-platform-harbor` (Private Container Registry) & `mlops-prod-platform-observability` (PrometheusRule cấp cụm).
- **Wave 10:** Kích hoạt pipeline MLOps Execution Engine (`mlops-prod-execution-argo`: EventBus, Sensor, Workflows).
- **Wave 12:** Khởi chạy Core Backend (`mlops-prod-workload-control-plane`), thực thi Job Database Migration hoàn tất schema CSDL PostgreSQL.
- **Wave 15:** Khởi chạy an toàn các Workload phụ thuộc (`consumer`, `model-server`, `web`) mà không lo lỗi race condition thiếu bảng dữ liệu.
- **Wave 20:** Kích hoạt routing ngoài (`mlops-prod-platform-routing`), mở cổng Traefik Ingress an toàn ra Internet.

> [!NOTE]
> **Điều phối 2 cấp độ Sync Wave (Application-level & Resource-level):**
> 1. **Application-level Wave:** Điều phối thứ tự triển khai giữa 36 ứng dụng trong mô hình App-of-apps từ `-50` đến `20`.
> 2. **Resource-level Wave:** Bên trong mỗi Microservice, luồng đồng bộ 3 bước (`ExternalSecret: -1` -> `Migration Job / ConfigMap: 0` -> `Pod Deployments / Autoscalers: 1`) được điều phối chính xác để đảm bảo secret và cấu hình luôn có sẵn trước khi Pod khởi động.

> [!NOTE]
> **Nguyên tắc "Pure Kubernetes Base via Kustomize Patches":**
> Toàn bộ các manifest trong `k8s/workloads/base/` được giữ sạch 100%, không chứa các annotation đặc thù của Argo CD (`argocd.argoproj.io/sync-wave`). Toàn bộ luồng điều phối Sync Wave 3 bước (`ExternalSecret: -1` -> `Migration Job: 0` -> `Workloads: 1`) được inject thông qua cơ chế `patches` tại `k8s/workloads/overlays/production/control-plane/kustomization.yaml`.

> [!TIP]
> **Mô hình Self-Managed Argo CD (GitOps Tự Quản lý):**
> Hệ thống áp dụng nguyên tắc phân tách ranh giới rõ ràng:
> - **Day-0 (Bootstrap):** Ansible giữ vai trò mồi nổ ban đầu: cài đặt K3s, cài đặt Helm chart `argocd` và áp dụng Root Application `mlops-paas-system`.
> - **Day-1+ (GitOps Lifecycle):** Child Application `mlops-prod-addon-argocd` (Wave -40) chính thức tiếp quản quyền sở hữu Helm release `argocd`. Mọi tinh chỉnh cấu hình `values` và nâng cấp phiên bản diễn ra hoàn toàn qua Git Pull Request với cơ chế `ServerSideApply=true`. Trong trường hợp sự cố khẩn cấp (Disaster Recovery), Ansible Playbook sẵn sàng chạy lại để cứu hộ.

---

### 1.4. Kiến trúc Cô lập Mạng & Bảo mật Zero Trust (Network Policies)

Hệ thống triển khai mô hình phòng thủ theo chiều sâu (**Defense-in-Depth**) bằng cách áp dụng `NetworkPolicy` nghiêm ngặt trên toàn bộ các namespace:

```text
                                [Traefik Ingress]
                                        │
                         TCP 8000       │ TCP 5000
              ┌─────────────────────────┴────────────────────────┐
              ▼                                                  ▼
┌───────────────────────────┐                      ┌───────────────────────────┐
│   mlops-paas-core         │                      │   mlops-paas-core         │
│   [control-plane API]     │                      │   [model-server Gateway]  │
└─────────────┬─────────────┘                      └─────────────┬─────────────┘
              │ TCP 8000 (Webhook/MLflow)                        │ TCP 5001, 5002
              │                                                  ▼
              │                                    ┌───────────────────────────┐
              │                                    │   mlops-paas-serving      │
              │                                    │   [Model Inference Pods]  │
              │                                    │   • Ingress: ONLY gateway │
              │                                    │   • Blocked: AWS IMDS     │
              │                                    └───────────────────────────┘
              ├──────────────────────────────────────────────────┐
              ▼                                                  ▼
┌───────────────────────────┐                      ┌───────────────────────────┐
│   mlops-paas-training     │                      │   mlops-paas-execution    │
│   [Training Runner Pods]  │                      │   [Build, Drift, Ops]     │
│   • Ingress: ONLY PyTorch │                      │   • Ingress: DENY ALL     │
│     DDP nội bộ (23456)    │                      │   • Build: Harbor, S3     │
│   • Egress: S3, PyPI, API │                      │   • Evidently: Postgres RO│
│   • Blocked: AWS IMDS, DB │                      │   • Ops: K8s API, Webhook │
│     & Pod CIDR nội bộ     │                      │   • Blocked: AWS IMDS     │
└───────────────────────────┘                      └─────────────┬─────────────┘
                                                                 │ TCP 5432 (RO)
                                                                 ▼
                                                   ┌───────────────────────────┐
                                                   │   mlops-paas-data         │
                                                   │   [PostgreSQL HA Cluster] │
                                                   │   • RW: Core API          │
                                                   │   • RO: Evidently Drift   │
                                                   └───────────────────────────┘
```

1. **`mlops-paas-serving` (Model Runtimes):**
   - Các Pod suy luận mô hình (`machine-learning-serving`, `deep-learning-serving`) là stateless, **không có lớp xác thực riêng**.
   - `NetworkPolicy` chỉ cho phép Ingress duy nhất từ `model-server` (Trusted Gateway) trên các cổng `5001` (ML) và `5002` (DL), cùng Prometheus scraper.
   - Egress bị hạn chế nghiêm ngặt: chỉ cho phép CoreDNS (53) và HTTPS (443) tải artifact; **chặn hoàn toàn AWS Metadata (`169.254.169.254`)** và toàn bộ mạng nội bộ RFC1918.

2. **`mlops-paas-training` (Untrusted Training Sandbox):**
   - Thực thi mã nguồn Python do người dùng tải lên (**Hostile Untrusted Workloads**).
   - Ingress từ bên ngoài bị chặn 100%; chỉ cho phép giao tiếp nội bộ giữa các worker PyTorch DDP trên cổng `23456`.
   - Egress chỉ cho phép: CoreDNS (53), Control Plane API (`mlops-paas-core:8000`) cho MLflow/Presigned URLs, và HTTPS/HTTP ra ngoài để tải dữ liệu/thư viện.
   - **Tuyệt đối cấm kết nối tới AWS Instance Metadata Service (`169.254.169.254`)** và các cụm dữ liệu nội bộ (`mlops-paas-data`).

3. **`mlops-paas-execution` (Execution Pipelines):**
   - **Chính sách chung (`shared/`):** Áp dụng `default-deny-all-ingress-execution` chặn toàn bộ traffic đi vào namespace (do các workflow pod đều là batch/worker tác vụ một chiều).
   - **`build` (Kaniko Packager):** Egress tới CoreDNS, Control Plane Webhook (`8000`), Harbor nội bộ/public (`443/80`), và S3. Chặn AWS IMDS.
   - **`evidently` (Drift Analyzer):** Egress tới CoreDNS, PostgreSQL Read-Only (`postgresql-ro.mlops-paas-data:5432`), S3 (`443`), Control Plane (`8000`). Chặn AWS IMDS và các dịch vụ khác.
   - **`operations` (Job Ops Controller):** Egress tới CoreDNS, Kubernetes API Server (`443/6443`), và Control Plane observation callback (`8000`).

---

## 2. Cấu trúc cây thư mục

```text
k8s/
├── kustomization.yaml                  # Kustomize entrypoint gốc của toàn bộ kho mã nguồn
├── README.md                           # Tài liệu kiến trúc và hướng dẫn vận hành GitOps K8s
├── argocd/                             # Định nghĩa ứng dụng gốc Argo CD
│   ├── application.yaml                # Manifest Root Application (mlops-paas-system)
│   └── values.yaml                     # Helm values tùy chỉnh cho Argo CD server
├── cluster/                            # Cấu hình cụm dùng chung (Cluster Foundation Plane)
│   ├── capacity/                       # Karpenter NodeClasses & NodePools (training CPU/GPU, user-runtime)
│   ├── image/                          # Chính sách kiểm tra chữ ký ảnh Keyless Cosign (Kyverno)
│   ├── namespaces/                     # Khai báo toàn bộ production namespaces của hệ thống
│   ├── secret-store/                   # ClusterSecretStore liên kết AWS Secrets Manager
│   └── storage/                        # Khai báo AWS EBS gp3 StorageClass & VolumeSnapshotClass
├── gitops/                             # Định nghĩa cấu trúc phân tầng Argo CD (App-of-Apps)
│   └── production/                     # Môi trường production
│       ├── kustomization.yaml          # Tổng hợp projects, repositories và applications
│       ├── projects/                   # 5 AppProject kiểm soát quyền hạn (cluster, addons, platform, execution, workloads)
│       ├── repositories/               # Cấu hình Git repository nguồn có xác thực
│       └── applications/               # Định nghĩa 36 Argo CD Child Application
│           ├── cluster/                # Ứng dụng cấu hình nền tảng cụm
│           ├── addons/                 # Ứng dụng cài đặt các Helm Chart bên thứ ba
│           ├── platform/               # Ứng dụng dịch vụ nền tảng (Postgres, Redis, Redpanda, Harbor, Logging)
│           ├── execution/              # Ứng dụng quản lý pipeline Argo Events/Workflows
│           └── workloads/              # Ứng dụng nghiệp vụ người dùng (Control Plane, Celery, Model Server, Web)
├── platform/                           # Manifest chi tiết của các dịch vụ nền tảng (Platform Plane)
│   ├── postgres/                       # CloudNative-PG Cluster HA, Pooler, NetworkPolicy, Backup
│   ├── redis/                          # Redis HA Master-Replica + Redis Sentinel (3 nodes) & NetworkPolicy
│   ├── redpanda/                       # Redpanda Kafka Broker StatefulSet, Services & NetworkPolicy
│   ├── harbor/                         # Cấu hình Container Registry nội bộ Harbor & Ingress
│   ├── observability/                  # ServiceMonitors, PodMonitors, PrometheusRules
│   ├── cloudflare/                     # Cloudflare Tunnel Daemon kết nối ra ngoài an toàn
│   └── routing/                        # Traefik IngressRoute, Middleware định tuyến tên miền
├── argo/                               # Hạ tầng điều phối tác vụ MLOps (Execution Plane)
│   ├── kustomization.yaml              # Entrypoint tổng hợp events và workflows
│   ├── events/                         # Argo Events: EventBus, EventSource, Sensor, NetworkPolicy
│   └── workflows/                      # Các mẫu template pipeline MLOps & NetworkPolicies
│       ├── shared/                     # ConfigMap dùng chung, RBAC chung, default-deny NetworkPolicy
│       ├── operations/                 # Python script job_ops.py, WorkflowTemplates submit/reconcile, NetworkPolicy
│       ├── build/                      # WorkflowTemplate build Kaniko, push Skopeo, ExternalSecret, NetworkPolicy
│       ├── deploy/                     # WorkflowTemplate triển khai model endpoint, RBAC, NetworkPolicy cho serving
│       ├── training/                   # WorkflowTemplate huấn luyện TrainJob, ExternalSecret, NetworkPolicy cho training
│       └── evidently/                  # WorkflowTemplate kiểm tra data/model drift, ExternalSecret, NetworkPolicy
├── workloads/                               # Mã nguồn Kubernetes của các Microservices ứng dụng (Workloads Plane)
│   ├── base/                           # Manifest cơ sở thuần túy (pure K8s, environment-agnostic)
│   │   ├── control-plane/              # Deployment Django API, Celery Workers, Migration Job, Service, HPA, PDB
│   │   ├── consumer/                   # Deployment Redpanda consumer tiếp nhận sự kiện suy luận
│   │   ├── model-server/               # Deployment Model Server Gateway điều phối suy luận & xác thực JWT
│   │   └── web/                        # Deployment ReactJS frontend dashboard
│   └── overlays/                       # Cấu hình ghi đè theo môi trường (Environment Overlays)
│       └── production/                 # Overlay cụ thể cho Production (Kustomize Patches inject Sync Waves, Images, Secrets)
└── verify/                             # Bộ kiểm thử và nghiệm thu tự động toàn diện (Offline & Online)
    ├── validate/                       # Tầng kiểm tra tĩnh (Offline): syntax, kustomize, cluster, addons, platform, workloads, gitops
    │   ├── validate_syntax_encoding.py
    │   ├── validate_kustomize_build.py
    │   ├── validate_cluster.py
    │   ├── validate_addons.py
    │   ├── validate_platform.py
    │   ├── validate_workloads.py
    │   ├── validate_execution.py
    │   └── validate_gitops.py
    ├── test/                           # Tầng kiểm thử cụm sống (Online via Python kubernetes client)
    │   ├── test_cluster_nodes.py
    │   ├── test_cluster_core.py
    │   ├── test_addons_health.py
    │   ├── test_platform_health.py
    │   ├── test_workloads_health.py
    │   └── test_gitops_sync.py
    ├── pytest.ini                      # Cấu hình markers: validate (offline) & cluster (online)
    ├── requirements.txt                # Khai báo: pytest, pytest-cov, pyyaml, kubernetes
    ├── utils.py                        # Thư viện dùng chung phân tích cú pháp Kustomize/Helm
    └── conftest.py                     # Fixtures session: repo_root, k8s_dir, all_k8s_yaml_files
```

---

## 3. Hướng dẫn khởi chạy và các lệnh cần thiết

### 3.1. Kiểm tra tính hợp lệ trước khi đẩy mã nguồn (Local Validation)
Trước khi commit hoặc tạo PR thay đổi cấu hình Kubernetes, bắt buộc phải chạy bộ kiểm tra tĩnh:

```bash
# 1. Chạy tầng kiểm tra tĩnh (Offline, không cần kết nối cụm):
pytest k8s/verify/validate/ -v

# 2. Chạy tầng kiểm thử nghiệm thu cụm K3s sống (tự động skip an toàn nếu offline):
pytest k8s/verify/test/ -v

# 3. Chạy toàn bộ bộ kiểm thử:
pytest k8s/verify/ -v




# 4. Kiểm tra kết xuất cú pháp Kustomize cho các tầng:
kubectl kustomize k8s/workloads/overlays/production/control-plane >/dev/null
kubectl kustomize k8s/argo >/dev/null
```

Bộ kiểm tra tự động sẽ xác thực:
- Tính nhất quán của các `ExternalSecret` (bắt buộc dùng `sync-wave: "-1"` và `ClusterSecretStore`).
- Ràng buộc cấu hình Redis HA (đúng tên secret, đúng số replica, không lộ mật khẩu, quorum Sentinel).
- Ranh giới Application và cấu hình Sync Waves của từng mặt phẳng.
- Quyền hạn RBAC tối thiểu (Least Privilege), cấm cấp quyền `secrets`, `pods/exec` cho worker.
- Bảo mật chuỗi cung ứng (Kyverno xác minh Cosign, image Kaniko ghim digest và profile AppArmor/seccomp `RuntimeDefault`).
- Khả năng chống chịu lỗi (PodDisruptionBudget, Pod Anti-Affinity và TopologySpreadConstraints).

---

### 3.2. Giám sát và Quản trị ứng dụng qua Argo CD CLI / Kubectl

Kết nối trực tiếp tới cụm K3s (hoặc qua SSH tunnel):

```bash
# 1. Liệt kê toàn bộ các Application cùng trạng thái Sync và Health:
kubectl get applications -n argocd -o custom-columns=NAME:.metadata.name,SYNC:.status.sync.status,HEALTH:.status.health.status

# 2. Xem chi tiết trạng thái hoặc lỗi của một Application cụ thể:
kubectl get application mlops-prod-workloads-control-plane -n argocd -o yaml

# 3. Yêu cầu Argo CD kiểm tra lại mã nguồn Git ngay lập tức (Hard Refresh):
kubectl annotate application mlops-paas-system -n argocd argocd.argoproj.io/refresh=hard --overwrite

# 4. Kích hoạt đồng bộ thủ công có dọn dẹp tài nguyên thừa (Force Sync & Prune):
kubectl patch application <application-name> -n argocd --type merge -p '{"operation":{"sync":{"prune":true}}}'
```

---

### 3.3. Quy trình Triển khai / Nâng cấp (Deployment Workflow)

1. **Cập nhật mã nguồn hoặc Image Tag:**
   - Khi CI/CD xây dựng image mới, GitHub Actions sẽ cập nhật `newTag` trong file [k8s/workloads/overlays/production/\<service\>/kustomization.yaml](file:///d:/AI%20Models/mlops-paas-system/k8s/workloads/overlays/production/).
2. **Tạo Pull Request và Merge vào `main`:**
   - Mọi thay đổi cấu hình hạ tầng đều bắt buộc thông qua PR và vượt qua toàn bộ test CI.
3. **Argo CD tự động đối soát:**
   - Trong vòng 3 phút (hoặc ngay lập tức nếu kích hoạt Webhook), Argo CD sẽ phát hiện commit mới và tiến hành cập nhật rolling update pod mà không làm gián đoạn dịch vụ.

---

## 4. Các chú ý quan trọng (Important Notes)

### Quy hoạch Capacity và Resource Reservations (Khảo sát ngày 15/11/2026)

Cấu hình resource requests đã được khảo sát toàn diện từ số liệu Prometheus và CloudWatch, tối ưu hóa để tận dụng hai worker tĩnh `t3.large` (tổng allocatable 4.000m CPU, 15.641 MiB RAM):

| Nhóm Workload | Requests Cũ (Live) | Requests Đề xuất | Mức Giảm (Delta) | Tỷ lệ Tiết kiệm |
|---|---|---|---|---|
| **Workloads (`mlops-paas-core`)** | 720m | 360m | -360m | Giảm 50,0% |
| **Platform (`data`, `harbor`, `routing`, `logging`)** | 1.055m | 695m | -360m | Giảm 34,1% |
| **Addons (`argocd`, `monitoring`, `kyverno`, `keda`,...)** | 1.940m | 1.100m | -840m | Giảm 43,3% |
| **K3s System (worker components)** | 190m | 130m | -60m | Giảm 31,6% |
| **TỔNG HAI WORKER TĨNH** | **3.905m (97,6%)** | **2.685m (67,1%)** | **-1.220m** | **Thu hồi 30,5% năng lực** |

- **Dung lượng trống khả dụng (Headroom):** Tăng từ 95m (2,4%) lên **1.315m (32,9%)**, đảm bảo đủ chỗ cho Rolling Update (surge pods), Model Packager Kaniko (250m) và Evidently Drift evaluator (100m) chạy đồng thời.
- **Khắc phục lỗi Helm Chart Keys:**
  - Karpenter dùng `controller.resources` (50m) thay vì `resources` trực tiếp để tránh bị chart bỏ qua.
  - Harbor dùng `registry.registry.resources` (50m), `registry.controller.resources` (25m) và bổ sung `nginx.resources` (40m).
- **Lưu ý nút thắt RAM:** `worker-node-2` hiện cấp phát 87,4% RAM requests (còn trống 986 MiB). Ưu tiên các tác vụ có RAM lớn sang `worker-node-1` (trống 1.708 MiB).
- Chi tiết đầy đủ xem tại báo cáo: `docs/reports/k3s-cpu-survey-20261115/REPORT.md`.

> [!CAUTION]
> **Không sửa trực tiếp trên Cụm (No Ad-hoc Mutations):**
> Tuyệt đối không dùng lệnh `kubectl edit` hay `kubectl apply` để sửa đổi tài nguyên do Argo CD quản lý trên cluster. Cơ chế `selfHeal: true` của Argo CD sẽ tự động phát hiện và ghi đè lại cấu hình từ Git, làm mất toàn bộ các chỉnh sửa thủ công của bạn.

> [!WARNING]
> **Bảo mật Secret và Quy ước Sync Wave -1:**
> - Tuyệt đối không commit file chứa dữ liệu mật (`Secret` thật với base64) vào Git.
> - Mọi mật khẩu và API token phải được đẩy lên **AWS Secrets Manager** bằng script quản trị.
> - Toàn bộ manifest `ExternalSecret` trong Git bắt buộc sử dụng **Wave `-1`** và khai báo 4 trường defaulting để tránh drift:
>   ```yaml
>   conversionStrategy: Default
>   decodingStrategy: None
>   metadataPolicy: None
>   nullBytePolicy: Ignore
>   ```

> [!IMPORTANT]
> **Phòng chống đánh cắp Node Credentials (Chặn AWS IMDS):**
> `NetworkPolicy` chặn đường truy cập AWS IMDS cho các Pod khớp selector. Kyverno bổ sung [IMDS gate](#imds-gate) cho Pod mới trong các namespace serving, training và execution để kiểm tra metadata đã bị chặn trước khi workload khởi động.

> [!IMPORTANT]
> **Chính sách Xác thực Chữ ký Ảnh Container (Kyverno Keyless Cosign):**
> Toàn bộ image thuộc namespace hệ thống (`registry.mlops-nids-nt114.id.vn/mlops-paas/*`) bắt buộc phải được ký điện tử không khóa (**Keyless Cosign**) bởi GitHub Actions workflow `cd.yml` trên nhánh `main`. Kyverno sẽ từ chối khởi chạy (*Admission Denied*) bất kỳ container nào chưa được ký hoặc ký sai danh tính OIDC.

> [!TIP]
> **Bảo trì Cụm Redis HA & PostgreSQL HA:**
> - Cụm Redis HA sử dụng mô hình 2 Redis Data Nodes + 3 Sentinel Nodes. Sentinel đạt quorum khi có tối thiểu 2 node đồng thuận.
> - Cụm PostgreSQL sử dụng CloudNative-PG với 2 instance đồng bộ streaming replication và `podAntiAffinityType: required`.
> - Khi cần drain hoặc restart node bảo trì, chỉ được thao tác **từng node một** (`one node at a time`) và luôn kiểm tra quorum phục hồi trước khi chuyển sang node tiếp theo.

### Kiểm thử khôi phục PostgreSQL từ S3

`postgresql-daily` yêu cầu base backup đầu tiên khi tạo lịch và chạy hằng ngày lúc 02:00 giờ Việt Nam khi operator dùng UTC. Base backup và WAL dùng cùng đích S3 và chính sách lưu giữ 14 ngày của Cluster PostgreSQL.

1. Dùng `kubectl -n mlops-paas-data get backups.postgresql.cnpg.io` để xác nhận đã có base backup ở trạng thái `completed`.
2. Tạo Cluster thử nghiệm bên dưới với tên riêng và PVC mới. Dùng cùng image và cấu hình S3 với Cluster nguồn nếu chúng đã thay đổi.

   ```yaml
   apiVersion: postgresql.cnpg.io/v1
   kind: Cluster
   metadata:
     name: postgresql-restore-check
     namespace: mlops-paas-data
   spec:
     instances: 1
     imageName: ghcr.io/cloudnative-pg/postgresql:17.5
     affinity:
       nodeSelector:
         workload-type: worker
     storage:
       storageClass: ebs-gp3
       size: 10Gi
     bootstrap:
       recovery:
         source: source-backup
     externalClusters:
       - name: source-backup
         barmanObjectStore:
           destinationPath: s3://mlops-paas-artifacts-prod-8d4f21/postgres-backups
           serverName: postgresql
           s3Credentials:
             inheritFromIAMRole: true
           wal:
             compression: gzip
   ```

3. Khi Cluster thử nghiệm báo `Ready`, chạy truy vấn chỉ đọc trên database `mlops_paas_db` của Cluster thử nghiệm. Kiểm tra schema `control_plane` và đối chiếu một bản ghi đã biết trong phạm vi WAL được lưu. Ghi lại kết quả và thời gian phục hồi trước khi đánh dấu kiểm thử hoàn tất.

### IMDS gate

`k8s/cluster/image/inject-imds-gate.yaml` (Application `mlops-prod-cluster-image-verification`) đặt `imds-gate` ở đầu danh sách initContainer của Pod **tạo mới** trong `mlops-paas-serving`, `mlops-paas-training` và `mlops-paas-execution`. Gate dùng BusyBox ghim digest để thăm dò TCP tới `169.254.169.254:80`. Mỗi lần thăm dò bắt đầu sau hai giây chờ. Pod chỉ tiếp tục sau ba kết nối thất bại liên tiếp. Gate thoát 1 nếu hết 40 giây mà chưa đạt điều kiện, khiến Pod không khởi động. Evaluator chạy trong `mlops-paas-core` và nằm ngoài phạm vi policy. Xem [tài liệu cách ly tenant](../docs/dev/self-service-tenant-isolation.md#triển-khai-tạm-bằng-kyverno).

Kiểm tra offline bằng `docker run --rm -v "${PWD}:/w" reg.kyverno.io/kyverno/kyverno-cli:v1.19.2 test /w/k8s/verify/kyverno/inject-imds-gate` và `pytest k8s/verify/validate/validate_platform.py -k imds_gate`.

**Pod bị kẹt ở `Init:Error`/`Init:0/N` với `imds-gate`:** `kubectl -n <ns> logs <pod> -c imds-gate`. Dòng `fail closed` nghĩa là IMDS vẫn mở sau 40 giây: Pod lệch label so với NetworkPolicy, hoặc kube-router chưa áp policy trên node đó. Sửa label trong Git, không tắt gate.

**Rollback (chọn theo mức khẩn cấp):**

1. *Bình thường.* Bỏ dòng `inject-imds-gate.yaml` khỏi `k8s/cluster/image/kustomization.yaml`, merge vào `main`, rồi chạy `argocd app sync mlops-prod-cluster-image-verification --prune`. Pod đã có gate giữ nguyên spec. Nếu Pod bị kẹt, xác nhận controller sẽ tạo lại Pod trước khi xóa nó.
2. *Khẩn cấp (Pod mới đang không khởi động được):* `selfHeal` của Argo sẽ tạo lại policy ngay, nên tạm dừng đồng bộ tự động trước, rồi xóa policy:

   ```sh
   kubectl -n argocd patch app mlops-paas-system --type merge -p '{"spec":{"syncPolicy":{"automated":null}}}'
   kubectl -n argocd patch app mlops-prod-cluster-image-verification --type merge -p '{"spec":{"syncPolicy":{"automated":null}}}'
   kubectl delete clusterpolicy inject-imds-gate
   kubectl -n <ns> delete pod <pod>   # Pod bị kẹt được tạo lại không có gate
   ```

   Sau đó làm bước 1 để Git khớp với cụm, rồi bật lại cho cả hai Application: `kubectl -n argocd patch app <tên> --type merge -p '{"spec":{"syncPolicy":{"automated":{"prune":true,"selfHeal":true}}}}'`. Trong thời gian không có gate, cửa sổ IMDS 2–4 giây và Pod lệch label lại hở như trước khi có policy.
