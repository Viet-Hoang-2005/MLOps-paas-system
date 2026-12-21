# Kiến Trúc Hệ Thống — MLOps PaaS

Tài liệu này mô tả toàn bộ kiến trúc nền tảng **MLOps PaaS** theo hướng **Diagram-First**, đi từ tầng hạ tầng đám mây (AWS + Cloudflare), cài đặt cụm (Ansible + K3s), điều phối GitOps (Argo CD 5 System Planes), tương tác các vi dịch vụ cốt lõi đến các vòng đời nghiệp vụ trọng yếu (**Elastic Training**, **Build/Register/Deploy**, **Inference/Drift**, **Closed-Loop Continuous Training B4** và **Self-Service Replay/Matrix**).

> **Bộ sơ đồ chuẩn IEEE (Draw.io):** Xem sơ đồ tổng quan nhóm theo namespace & ranh giới tenant tại [`pictures/diagrams/mlops-paas-system-overview.drawio`](pictures/diagrams/mlops-paas-system-overview.drawio) cùng 4 sơ đồ hạ tầng và 4 sơ đồ luồng nghiệp vụ trong [`pictures/diagrams/`](pictures/diagrams/).

---

## 1. Kiến Trúc Luồng Tổng Quan End-to-End

```mermaid
flowchart LR
    subgraph S1["1. Cloud Infrastructure"]
        TF["Terraform (AWS & Cloudflare)"]
        AWS_RES["VPC / EC2 / ALB / S3 / Secrets / SQS / Tunnel"]
    end

    subgraph S2["2. Cluster Bootstrap"]
        ANSIBLE["Ansible Automation"]
        K3S["K3s Cluster (1 Master + 2 Static Workers)"]
    end

    subgraph S3["3. GitOps & Security"]
        ARGOCD["Argo CD (5 System Planes)"]
        SEC["Kyverno (Cosign + IMDS Gate) & ESO"]
    end

    subgraph S4["4. Core & Serving"]
        CP["Control Plane (15 Apps) + Celery/KEDA + Beat"]
        GW["Model Server Gateway (Live + Pinned Scoring)"]
        CS["Consumer Worker (Micro-batch & Outbox)"]
        EVAL["Replay Evaluator (--self-service, HMAC)"]
    end

    subgraph S5["5. Data & Messaging"]
        PG[("PostgreSQL 17 (CloudNativePG HA)")]
        REDIS[("Redis HA (Sentinel)")]
        REDPANDA[("Redpanda (Events & DLQ)")]
        S3[("Amazon S3 + Harbor OCI")]
    end

    subgraph S6["6. Isolated Tenant Workloads"]
        RUNTIMES["mlops-paas-serving (Champion / Staging Pods)"]
        EXEC["Argo Workflows: Kaniko+Skopeo / Evidently / Gate"]
        TRAIN["mlops-paas-training (Kubeflow TrainJob on Karpenter CPU/GPU)"]
    end

    TF -->|"1. Provision"| AWS_RES
    AWS_RES -->|"2. Dynamic Inventory"| ANSIBLE
    ANSIBLE -->|"3. Init K3s & Argo CD"| K3S
    K3S -->|"4. GitOps Handoff"| ARGOCD
    ARGOCD -->|"5. Sync Planes"| SEC & CP & GW & CS & EVAL
    CP & CS & GW <-->|"6. State, Cache & Events"| PG & REDIS & REDPANDA
    CP & EVAL & EXEC & TRAIN <-->|"7. Presigned S3 & Images"| S3
    GW -->|"8. Forward / Predict"| RUNTIMES
    CP -->|"9. Dispatch Workflows"| EXEC
    EXEC -->|"10. Submit TrainJob"| TRAIN
    RUNTIMES -.->|"11. Async Telemetry"| REDPANDA
```

---

## 2. Tầng 1: Cloud Infrastructure & Edge Network (Terraform + AWS + Cloudflare)

Hạ tầng đám mây AWS (`terraform/aws/`) và mạng biên Cloudflare (`terraform/cloudflare/`) được quản lý 100% bằng Infrastructure as Code:

```mermaid
flowchart TB
    USERS["Users & Clients (Browser, SDK, curl)"]
    CF["Cloudflare (DNS + Zero Trust Tunnel: @, grafana, argocd, workflow)"]

    subgraph AWS_CLOUD["AWS Cloud Region (ap-southeast-1)"]
        subgraph VPC["Virtual Private Cloud (VPC: 10.0.0.0/16)"]
            subgraph PUB_SUBNETS["Public Subnets"]
                IGW["Internet Gateway (IGW)"]
                ALB["AWS ALB (api.*, registry.*)"]
                NAT["NAT Gateway"]
                MASTER_IP["K3s Master Elastic IP (SSH Bastion)"]
            end

            subgraph PRIV_SUBNETS["Private Subnets"]
                MASTER["EC2 K3s Master (IMDSv2 hop=1)"]
                WORKER1["EC2 Static Worker 1 (IMDSv2)"]
                WORKER2["EC2 Static Worker 2 (IMDSv2)"]
                KARPENTER_CPU["Karpenter training-cpu (c6i.xl/2xl/4xl, IMDSv2 hop=1)"]
                KARPENTER_GPU["Karpenter training-gpu (g4dn/g5 GPU taint, IMDSv2 hop=1)"]
            end
        end

        subgraph MANAGED_SERVICES["External AWS Managed Services"]
            S3_ARTIFACTS[("S3: Models, Snapshots, Reports & Private Labels")]
            S3_INFRA[("S3: Loki Log Chunks & Harbor Image Blobs")]
            SECRETS["AWS Secrets Manager (mlops/production-secrets)"]
            IAM["Scoped IAM Policies + GitHub OIDC"]
            SQS["SQS Spot Interruption Queue (Karpenter)"]
        end
    end

    USERS --> CF & ALB
    CF -.->|"Zero Trust Tunnel"| WORKER1 & WORKER2
    IGW <--> ALB & NAT & MASTER_IP
    NAT --> PRIV_SUBNETS
    ALB -->|"HTTP/HTTPS"| MASTER & WORKER1 & WORKER2
    MASTER_IP -.->|"SSH"| MASTER
    MASTER -.->|"ProxyJump"| WORKER1 & WORKER2
    PRIV_SUBNETS <-->|"Presigned URL / Scoped IAM"| S3_ARTIFACTS & S3_INFRA
    PRIV_SUBNETS <-->|"External Secrets Operator"| SECRETS
    SQS -.->|"Interruption Notice"| KARPENTER_CPU & KARPENTER_GPU
```

### Điểm nhấn bảo mật & hạ tầng:
- **Tách luồng biên:** `Cloudflare` xử lý DNS + Zero Trust Tunnel cho Web Portal (`@`), Grafana, Argo CD và Argo Workflows; `AWS ALB` phục vụ trực tiếp `api.*` và `registry.*`.
- **IMDSv2 & Scoped IAM:** Bắt buộc IMDSv2 (`http_tokens = "required"`) trên toàn bộ Master, Static Workers và Karpenter Nodes (`hop_limit = 1` trên Master và Karpenter); siết IAM Secrets Manager theo ARN prefix `mlops-paas*` và IAM policy hẹp cho nhãn Evaluator.
- **Đàn hồi CPU/GPU:** Karpenter tự động cấp phát và thu hồi (sau 5 phút trống) tối đa 1 node mỗi NodePool (`training-cpu` và `training-gpu` hỗ trợ Spot/On-Demand).

---

## 3. Tầng 2: Cluster Bootstrap (Ansible)

Ansible (`ansible/`) tiếp nhận đầu ra từ Terraform qua Dynamic Inventory (`inventory/terraform.py`) để chuẩn hóa hệ điều hành, cài đặt K3s và bàn giao cho Argo CD:

```mermaid
flowchart TD
    TF_OUT["terraform output -json"] --> DYN["inventory/terraform.py"]
    DYN -->|"Direct SSH"| SSH_M["Master Node (Bastion)"]
    DYN -->|"ProxyJump via Master"| SSH_W["2 Static Worker Nodes"]
    SSH_M & SSH_W --> OS["roles/common: Sysctl, iptables, disable swap, packages"]
    OS --> K3S_M["roles/k3s_master: K3s Server + Embedded etcd + Secrets Encryption + Traefik"]
    K3S_M --> K3S_W["roles/k3s_worker: Join Worker Nodes"]
    K3S_W --> HELM["roles/helm & platform_core: Install Helm + Argo CD + Root App"]
    HELM --> VERIFY["roles/verify: Verify Pods, CRDs, EBS CSI smoke test & cleanup"]
```

---

## 4. Tầng 3: Cluster & GitOps (Kubernetes K3s + Argo CD 5 System Planes)

Hệ thống áp dụng mô hình **Application-of-Applications** (`k8s/gitops/production/`) chia theo **5 System Planes** và **Sync Waves**:

```mermaid
flowchart TB
    ROOT["Argo CD Root App (mlops-paas-system)"]

    subgraph P1["Plane 1: Cluster Plane (Namespaces, Storage, Quotas, Karpenter, Kyverno)"]
        NS["Namespaces: mlops-paas-{system,routing,core,data,harbor,execution,training,serving}, mlops-logging"]
        POL["PSS restricted (training), ResourceQuotas, Karpenter NodePools, Kyverno (Cosign + IMDS Gate)"]
    end

    subgraph P2["Plane 2: Platform Addons (Operators & Observability)"]
        OPS["CloudNativePG, Redis Operator, Redpanda, ESO, Harbor, Cloudflare Tunnel"]
        OBS["Kube-Prometheus-Stack (Prometheus + Grafana), Loki + Alloy"]
    end

    subgraph P3["Plane 3: Execution Plane (Workflows & Autoscaling)"]
        ARGO["Argo Workflows + Argo Events (EventSource & Sensors)"]
        KFT["Kubeflow Trainer v2 + KEDA (Celery Worker 2-5 pods)"]
    end

    subgraph P4["Plane 4: Workloads Plane (Sync Waves -1 -> 1)"]
        W_CFG["Wave -1: ConfigMaps & ExternalSecrets (mlops-scoring-service-token, ...)"]
        W_MIG["Wave 0: Job mlops-paas-control-plane-migration"]
        W_APP["Wave 1: Control Plane, Celery Worker/Beat/Health, Model Server, Consumer, Replay Evaluator, Web"]
    end

    subgraph P5["Plane 5: Tenant Workload Boundary (Untrusted User Code)"]
        T_SRV["mlops-paas-serving: Per-version Champion / Staging Deployment + Service"]
        T_TRN["mlops-paas-training: PSS restricted + Egress block 169.254.169.254 + automountSA=false"]
    end

    ROOT --> P1 --> P2 --> P3 --> P4 --> P5
```

---

## 5. Tầng 4: Kiến Trúc Vi Dịch Vụ & Luồng Dữ Liệu

Control Plane là **Django Modular Monolith gồm 15 domain apps**: `access`, `auth`, `catalog`, `ct`, `ctconfig`, `deployment`, `drift`, `experiments`, `mlflow`, `notifications`, `observability`, `production`, `registry`, `scoring`, `training`.

```mermaid
flowchart TB
    subgraph EDGE["Edge & Ingress"]
        WEB["Web Portal (Nginx + React 19 / Vite)"]
        TR["Traefik Ingress (IngressRoute)"]
    end

    subgraph CORE["mlops-paas-core"]
        API["Django + DRF API (15 Domain Apps)"]
        CW["Celery Workers (KEDA 2-5 pods)"]
        CB["Celery Beat (scan_ct, scan_replays, scan_scoring)"]
        MS["Model Server (FastAPI: Live + /internal/scoring/)"]
        CS["Telemetry Consumer (Micro-batch + DLQ)"]
        EV["Replay Evaluator (--self-service, HMAC :8090)"]
    end

    subgraph DATA["mlops-paas-data & Storage"]
        PG[("PostgreSQL 17 (CloudNativePG HA)")]
        RD[("Redis HA (Sentinel)")]
        RP[("Redpanda (Events & DLQ)")]
        HB[("Harbor OCI Registry")]
        S3[("Amazon S3")]
    end

    subgraph EXEC["Execution & Tenant Runtimes"]
        AE["Argo Events -> Argo Workflows (Kaniko+Skopeo / Evidently / Evaluation Gate)"]
        TJ["Kubeflow TrainJob (mlops-paas-training on Karpenter CPU/GPU)"]
        SR["Model Serving Runtimes (ML FastAPI / DL BentoML in mlops-paas-serving)"]
    end

    TR -->|"/api, /admin"| API
    TR -->|"proxy /model-versions"| WEB
    WEB -->|"/predict"| MS
    API & CW & CB <--> PG & RD
    CW <-->|"HMAC /deliver (presigned S3)"| EV
    EV -->|"Feedback callback"| API
    CW -->|"X-Service-Token /internal/scoring"| MS
    MS -->|"Forward predict"| SR
    MS -.->|"Live PredictionEvent"| RP
    RP -.->|"Poll batch"| CS
    CS -->|"PredictionRecord + Outbox"| PG
    CW <-->|"Webhook / Callback"| AE
    AE -->|"Push :vN"| HB
    AE -->|"Submit TrainJob"| TJ
    AE & TJ <-->|"Presigned GET/PUT"| S3
```

---

## 6. Các Luồng Vòng Đời Trọng Yếu

### 6.1. Huấn Luyện Đàn Hồi An Toàn (Elastic Training Lifecycle)

Mã huấn luyện người dùng (`train.py`) được coi là **Untrusted Workload**:

```mermaid
sequenceDiagram
    autonumber
    actor User as Người dùng / CT Pipeline
    participant CP as Control Plane & Celery
    participant Argo as Argo Workflows & Kubeflow Trainer
    participant Karp as Karpenter (CPU / GPU)
    participant Runner as TrainJob Pod (PSS restricted)
    participant S3 as Amazon S3

    User->>CP: Submit TrainingJob (Workspace snapshot / TrainingRecipe)
    CP->>S3: Đóng băng input.zip & cấp Capability Token + Presigned GET/PUT
    CP->>Argo: Dispatch sau DB commit (transaction.on_commit)
    Argo->>Karp: Yêu cầu node training-cpu hoặc training-gpu (nếu cần)
    Karp-->>Runner: Khởi chạy Pod sau khi Kyverno IMDS Gate xác nhận chặn 169.254.169.254
    Runner->>S3: Tải source & dataset qua Presigned GET
    Runner->>Runner: Chạy train.py (hỗ trợ --retrain_csv, --calibration_csv)
    Runner->>S3: Upload model, calibration.json, input_schema.json, label_mapping.json, metrics
    Runner->>CP: Callback kèm Idempotency-Key -> select_for_update() -> COMPLETED
    Karp->>Karp: Thu hồi node tự động sau 5 phút không tải (WhenEmpty)
```

### 6.2. Đóng Gói, Đăng Ký & Triển Khai (Build, Register & Deploy)

```mermaid
flowchart LR
    A["Create Build"] --> B["Model Packager: kiểm tra pickle allowlist & sinh Dockerfile"]
    B --> C{"Backend"}
    C -->|"Local"| D1["Docker SDK Build"]
    C -->|"Production K3s"| D2["Argo Workflow: Kaniko Rootless Build -> Skopeo Push Harbor (:vN + digest)"]
    D1 & D2 --> E["Register ModelVersion + Immutable VersionArtifacts (PostgreSQL)"]
    E --> F["Deploy Champion hoặc Staging (mlops-paas-serving Deployment + Service)"]
    F --> G["Model Server cập nhật định tuyến động theo Version / Champion alias"]
```

### 6.3. Suy Luận, Giám Sát Drift & Vòng Lặp Khép Kín Continuous Training (Policy B4)

```mermaid
sequenceDiagram
    autonumber
    actor Client as Client / Live Traffic
    participant MS as Model Server Gateway
    participant SR as Serving Runtime (ML/DL)
    participant RP as Redpanda + Consumer
    participant CP as Control Plane (CT Policy B4)
    participant EV as Evidently / Evaluation Gate
    participant FB as Live Inbox / Replay Evaluator

    Client->>MS: POST /projects/{id}/champion/predict (JWT / API Key)
    MS->>SR: Forward features -> áp dụng calibration.json & decision_threshold
    SR-->>Client: Trả prediction, positive_class_probability, calibration_version
    MS-)RP: Async PredictionEvent -> Bulk INSERT PredictionRecord + Outbox

    CP->>CP: Gom & niêm phong EvidenceWindow (SHA-256) + tính CBPE / ATC
    CP->>EV: Chạy Evidently Drift trên snapshot cố định
    CP->>CP: Đánh giá Policy B4 (Audit k + Drift + CBPE)

    alt Cần kiểm chứng (REQUEST_LABELS vòng 1 hoặc vòng 2)
        CP->>FB: Mở LabelRequest trong quota verify (Budget Ledger nguyên tử)
        FB-->>CP: Giao nhãn thật -> tính khoảng tin cậy Newcombe-Wilson [L, U]
    end

    alt Xác nhận suy giảm (L > delta_harm) & đủ nhãn train + gate
        CP->>CP: Tạo MaintenanceRun -> TrainingRecipe -> Kubeflow TrainJob -> Kaniko/Skopeo -> Staging Pod
        CP->>EV: Chạy Evaluation Gate (HTTP song song Staging vs Champion trên C1-C4)
        alt Gate PASS & duyệt Cutover (manual_approval / ct.auto_cutover)
            CP->>CP: Chuyển verifying_cutover (giữ previous_deployment)
            CP->>CP: Probe khỏe -> applied (hoặc lỗi / Manual Rollback -> rolled_back)
        else Gate FAIL hoặc Reject
            CP->>CP: Giữ nguyên Champion & dọn Staging Pod
        end
    else KEEP hoặc HOLD (thiếu nhãn/quota/bất định)
        CP->>CP: Ghi quyết định & tiếp tục theo dõi cửa sổ kế tiếp
    end
```

### 6.4. Luồng Self-Service Dataset Replay & Experiment Matrix

- **Cô lập hoàn toàn khỏi Live:** Mọi `ReplaySession` (chạy đơn lẻ hoặc tuần tự qua `ReplayMatrix` với ràng buộc `one_active_replay_per_project`) tạo `MaintenancePolicy`, `LabelBudget` và `PredictionRecord.public_id = uuid5(session.public_id, sample_key)` riêng.
- **Chấm điểm thực không chạm Redpanda:** Celery Worker gọi `POST /internal/scoring/model-versions/{id}/predict-batch` (`X-Service-Token`, `scope = replay|baseline`) với checkpoint & lease; `PredictionRecord` gắn `replay_session_id` bị loại khỏi mọi selector live và Evidently live.
- **Giao nhãn kín động:** Replay Evaluator (`--self-service`) nhận presigned S3 GET ngắn hạn (≤ 60s) có ký HMAC, xác minh `labels_sha256` trước khi trả nhãn theo đồng hồ mô phỏng (`label_clock`).

---

## 7. Các Quy Tắc Kiến Trúc Bất Biến (Architectural Invariants)

1. **Bất Biến Định Danh:** Luôn định danh tường minh theo `BUILD_ID`, `TRAINING_JOB_ID`, `DRIFT_RUN_ID`, và cặp `PROJECT_ID` + `MODEL_VERSION_ID` (không dùng `MODEL_ID` mơ hồ).
2. **Phân Tầng Tuyệt Đối & Dispatch Sau Commit:** API views không gọi trực tiếp Docker, S3, Argo, Harbor hay Redis; mọi tác vụ bất đồng bộ chỉ dispatch trong `transaction.on_commit` hoặc qua `CTOutboxEvent`.
3. **Callback Idempotent & Chống Hồi Sinh Trạng Thái:** Mọi webhook/feedback đều kiểm tra `Idempotency-Key` + `select_for_update()`; callback đến muộn không bao giờ làm hồi sinh tài nguyên đã `CANCELLED`, `STOPPED` hoặc `DELETING`.
4. **Bất Biến Ngân Sách & Cô Lập CT:** Sổ cái nhãn luôn đảm bảo `held + used ≤ quota` trên từng pool (`verify`, `train`, `gate`), tách biệt giữa các session và tuyệt đối không để dữ liệu Replay tràn sang metric/monitoring live.
5. **Zero Secrets & IMDS Isolation Trong Untrusted Workload:** Pod chạy mã người dùng (`mlops-paas-training`, `mlops-paas-serving`, `mlops-paas-execution`) chạy dưới PSS `restricted` (training), `automountServiceAccountToken: false`, NetworkPolicy chặn `169.254.169.254` + IP nội bộ, **Kyverno IMDS Gate** và **IMDSv2**.
6. **Nguồn Chân Lý Duy Nhất (SSOT):** PostgreSQL và Amazon S3 là nguồn chân lý duy nhất cho trạng thái, revision bất biến, ledger và artifact; Redis chỉ dùng làm broker/cache/lock tạm thời.

---

## 8. Danh Mục Tài Liệu Kỹ Thuật Chi Tiết

- **Kiến trúc & Tiến độ KLTN:** [`docs/target/mlops-paas-overview-and-progress.md`](docs/target/mlops-paas-overview-and-progress.md) · [`docs/target/mlops-paas-implementation-roadmap.md`](docs/target/mlops-paas-implementation-roadmap.md)
- **Kỹ thuật Self-Service, Vận hành Production & RQ1/RQ2:** [`docs/dev/README.md`](docs/dev/README.md) · [`replay/README.md`](replay/README.md)
- **Hạ tầng & GitOps:** [`terraform/aws/README.md`](terraform/aws/README.md) · [`terraform/cloudflare/README.md`](terraform/cloudflare/README.md) · [`ansible/README.md`](ansible/README.md) · [`k8s/README.md`](k8s/README.md)
- **Dịch vụ Backend & Frontend:**
  - [`services/control-plane/README.md`](services/control-plane/README.md) · [`web/README.md`](web/README.md)
  - [`services/model-server/README.md`](services/model-server/README.md) · [`services/consumer/README.md`](services/consumer/README.md)
  - [`services/machine-learning-serving/README.md`](services/machine-learning-serving/README.md) · [`services/deep-learning-serving/README.md`](services/deep-learning-serving/README.md)
  - [`services/model-packager/README.md`](services/model-packager/README.md) · [`services/training-runner/README.md`](services/training-runner/README.md) · [`services/evidently/README.md`](services/evidently/README.md)
