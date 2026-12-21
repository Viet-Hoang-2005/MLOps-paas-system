<div align="center">

# MLOps PaaS System

### Nền tảng AI Platform-as-a-Service Đa người dùng cho Xây dựng, Đóng gói, Triển khai, Suy luận, Giám sát Trôi dạt và Continuous Training dưới Ngân sách Gán nhãn Hạn chế

[![Python](https://img.shields.io/badge/Python-3.12-3776AB?style=flat-square&logo=python&logoColor=white)](https://python.org)
[![Django](https://img.shields.io/badge/Django-5.2-092E20?style=flat-square&logo=django&logoColor=white)](https://djangoproject.com)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.115+-009688?style=flat-square&logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com)
[![React](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black)](https://react.dev)
[![BentoML](https://img.shields.io/badge/BentoML-1.4-00A396?style=flat-square)](https://bentoml.com)
[![Evidently AI](https://img.shields.io/badge/Evidently_AI-0.7-6D31FF?style=flat-square)](https://evidentlyai.com)
[![Kubernetes](https://img.shields.io/badge/Kubernetes-K3s-326CE5?style=flat-square&logo=kubernetes&logoColor=white)](https://k3s.io)
[![Terraform](https://img.shields.io/badge/Terraform-IaC-7B42BC?style=flat-square&logo=terraform&logoColor=white)](https://www.terraform.io)
[![Ansible](https://img.shields.io/badge/Ansible-Bootstrap-EE0000?style=flat-square&logo=ansible&logoColor=white)](https://ansible.com)
[![Argo CD](https://img.shields.io/badge/Argo_CD-GitOps-EF7B4D?style=flat-square&logo=argo&logoColor=white)](https://argoproj.github.io/cd)
[![License](https://img.shields.io/badge/License-Apache_2.0-blue.svg?style=flat-square)](LICENSE)

**Khoa Mạng Máy Tính và Truyền Thông Dữ Liệu · Trường Đại học Công nghệ Thông tin (UIT) · ĐHQG-HCM**

| Thành viên thực hiện | Mã số sinh viên | Email liên hệ |
|---|---|---|
| **Trần Nguyễn Việt Hoàng** | 23520541 | <23520541@gm.uit.edu.vn> |
| **Bùi Ngọc Thái** | 23521412 | <23521412@gm.uit.edu.vn> |

</div>

---

## 1. Giới thiệu & Tầm nhìn

**MLOps PaaS System** là nền tảng quản trị vòng đời học máy toàn diện (**End-to-End Multi-Tenant MLOps PaaS**), kết hợp kiến trúc vận hành đám mây chuẩn sản xuất với nghiên cứu **Continuous Training (CT) thích ứng dưới ngân sách gán nhãn hạn chế**.

Hệ thống cho phép người dùng hoàn thành toàn bộ quy trình **trực tiếp trên trình duyệt** (không cần SSH, `kubectl`, AWS Console hay chỉnh sửa mã nguồn nội bộ):
- **Tự động hóa vòng đời ML/DL:** Tạo Project, huấn luyện trên Training Workspace (CPU/GPU đàn hồi), đóng gói container chuẩn OCI (Kaniko + Skopeo), đăng ký `ModelVersion` bất biến và triển khai Champion/Staging.
- **Suy luận & Giám sát trôi dạt bất đồng bộ:** Chấm điểm thời gian thực với xác suất đã hiệu chuẩn (`calibration.json`), truyền viễn thám qua Redpanda, lưu micro-batch vào PostgreSQL và kiểm định Data Drift bằng Evidently AI.
- **Continuous Training khép kín (Policy B4):** Kết hợp Evidently Drift, ước lượng lỗi không nhãn (**CBPE** / đối chứng **ATC**), audit định kỳ và kiểm chứng tối đa 2 vòng bằng nhãn thật (khoảng tin cậy **Newcombe–Wilson**) dưới ngân sách nhãn nguyên tử (`verify`/`train`/`gate`). Chỉ tái huấn luyện Candidate khi xác nhận suy giảm và kiểm định qua **Evaluation Gate** trước khi **Cutover** (kèm tự động/thủ công **Rollback**).
- **Self-Service Replay, Experiment Matrix & Web Admin:** Upload dataset CSV, cấu hình Policy Revision bất biến, chạy Dataset Replay chấm điểm qua Model Server thực, điều phối ma trận thực nghiệm (`policy × scenario × seed`), gán nhãn trực tiếp trên **Live Labeling Inbox** và quản trị hạn mức/quyền/retention tại `/dashboard/admin`.
- **Chuyển đổi linh hoạt giữa Local & Cloud Production:** Chạy phát triển cục bộ bằng **Docker Compose** và vận hành sản xuất trên **AWS/K3s + Terraform + Ansible + Argo CD GitOps**.

---

## 2. Tính năng Cốt lõi

| # | Tính năng | Mô tả kỹ thuật |
|---|---|---|
| 1 | **Multi-Tenant Self-Service PaaS** | Cô lập dữ liệu, quyền, ngân sách nhãn và hạn mức compute theo từng chủ Project; xác thực JWT RS256/JWKS và API Key; tự động ghi danh nhóm `self-service`. |
| 2 | **Inference Gateway & Pinned Scoring** | Cổng suy luận tập trung (`model-server`) định tuyến Champion/Staging, đồng thời cung cấp route nội bộ `/internal/scoring/.../predict-batch` (tách khỏi Redpanda/live metrics) cho Baseline và Replay. |
| 3 | **Đa Runtime Phục vụ & Hiệu chuẩn** | Tách biệt runtime ML (`machine-learning-serving`, FastAPI cho Scikit-Learn/XGBoost) và DL (`deep-learning-serving`, BentoML cho PyTorch/TF), tích hợp hậu xử lý `calibration.json` (Temperature / Platt Scaling). |
| 4 | **Thu thập Viễn thám Hiệu năng cao** | `consumer` gom micro-batch bản ghi dự đoán từ Redpanda vào PostgreSQL kèm **Transactional Outbox** phát tín hiệu drift và chống trùng theo `prediction_id`. |
| 5 | **Giám sát Trôi dạt (Evidently AI)** | Phân tích schema, giá trị thiếu và trôi dạt đặc trưng giữa dữ liệu tham chiếu (S3) và dữ liệu sản xuất/cửa sổ CT; xuất báo cáo HTML/JSON lên S3. |
| 6 | **Continuous Training (Policy B4 & Live CT)** | Gom `EvidenceWindow` bất biến, ước lượng CBPE/ATC, kiểm chứng 2 vòng Newcombe–Wilson, sổ cái nhãn nguyên tử (`reserve/commit/release`), Live CT và **Live Labeling Inbox** (nhập tay hoặc Upload CSV Feedback). |
| 7 | **Dataset Replay & Experiment Matrix** | Upload CSV ánh xạ cột, chạy Replay (`Step/Auto/Pause/Resume/Stop/Run again`), giao nhãn động từ S3 qua **Replay Evaluator** (`--self-service`, ký HMAC), và chạy ma trận tuần tự (`ReplayMatrix`) kèm so sánh đa lượt. |
| 8 | **Training Sandbox & Candidate Gate** | Huấn luyện mã người dùng trong sandbox cô lập (Kubeflow Trainer v2 trên Karpenter CPU/GPU), hỗ trợ `TrainingRecipe` + Dry-run, đánh giá Candidate vs Champion qua **Evaluation Gate** (`C1–C4`), Cutover `verifying_cutover` và Rollback tự động/thủ công. |
| 9 | **Đóng gói Container & Registry Bất biến** | Tự động phân tích artifact, kiểm tra bảo mật pickle, build OCI bằng Docker SDK hoặc **Kaniko + Skopeo** lên **Harbor Registry** (`:vN` + digest bất biến) ký bằng Cosign. |
| 10 | **Quản trị Web & Resilience RQ2** | Trang `/dashboard/admin` cho `is_staff` (Plans/Quotas, Users/Permissions, Retention & Cleanup, Audit Log); trang `/dashboard/experiments/resilience` xem báo cáo RQ2 và bảng Operator RQ2 có cổng bảo vệ. |
| 11 | **Hạ tầng IaC, GitOps & Bảo mật Pod** | AWS & Cloudflare 100% Terraform, OS/K3s bootstrap bằng Ansible, Argo CD 5 System Planes, Karpenter + KEDA autoscaling, bảo vệ workload không tin cậy bằng **PSS `restricted`**, NetworkPolicy, **Kyverno IMDS Gate** và **IMDSv2**. |
| 12 | **Observability Toàn diện** | Prometheus + Grafana (Serving, CT budget/state/MTTR, Resilience) và Loki + Alloy thu thập log tập trung cho mọi Pod và workflow. |

---

## 3. Kiến trúc & Luồng Nghiệp vụ

MLOps PaaS phân tách rõ ràng giữa **Mặt phẳng Điều phối (Control Plane)**, **Mặt phẳng Dữ liệu (Data Backbone)**, **Mặt phẳng Thực thi (Execution Plane)** và **Ranh giới Workload Người dùng (Tenant Boundary)**.

- **Sơ đồ Tổng quan Hệ thống:** [`pictures/diagrams/mlops-paas-system-overview.drawio`](pictures/diagrams/mlops-paas-system-overview.drawio) *(nhóm theo namespace K3s, ranh giới tenant & dịch vụ AWS ngoài cụm)*.

**1. Huấn luyện Đàn hồi (Elastic Training Flow)**

![Elastic Training Flow](pictures/diagrams/mlops-elastic-training-flow.jpg)

**2. Đóng gói, Đăng ký & Triển khai (Build, Register & Deploy Flow)**

![Build Register Deploy Flow](pictures/diagrams/mlops-build-register-deploy-flow.jpg)

**3. Suy luận Trực tuyến, Viễn thám & Giám sát Drift (Inference, Logging & Drift Flow)**

![Inference Logging Drift Flow](pictures/diagrams/mlops-inference-logging-drift-flow.jpg)

**4. Vòng lặp Khép kín Continuous Training (Closed-Loop CT Flow)**

![Closed-Loop CT Flow](pictures/diagrams/mlops-drift-ct-closed-loop.jpg)

> [!TIP]
> **Tài liệu Kiến trúc Chi tiết:** Xem đầy đủ sơ đồ hạ tầng AWS/Cloudflare, Ansible Bootstrap, K3s 5 System Planes, tương tác vi dịch vụ và các bất biến kiến trúc tại [**`ARCHITECTURE.md`**](ARCHITECTURE.md).

---

## 4. Công nghệ Sử dụng

| Tầng chức năng | Công nghệ chủ đạo | Vai trò kỹ thuật |
|---|---|---|
| **Frontend UI** | React 19, TypeScript, Vite, Tailwind CSS v4, Radix UI, React Query | Web Portal tổ chức theo feature (Projects, Training, CT, Experiments, Admin), sáng/tối, EN/VI |
| **Control Plane** | Python 3.12, Django 5.2, Django REST Framework, Celery + Beat | Modular Monolith gồm **15 domain apps** quản lý vòng đời, CT, Replay, Scoring, Matrix và Admin |
| **Inference Gateway** | FastAPI, HTTPX Async, PyJWT, Cryptography | Cổng suy luận tập trung, xác thực RS256/JWKS & API Key, route scoring nội bộ |
| **Serving Engines** | FastAPI (`machine-learning-serving`), BentoML (`deep-learning-serving`) | Runtime phục vụ phi trạng thái cho Sklearn/XGBoost và PyTorch/TF kèm hiệu chuẩn xác suất |
| **Message Streaming** | Redpanda (Kafka-compatible), `confluent-kafka` | Luồng sự kiện dự đoán bất đồng bộ + Dead-Letter Topic (DLQ) và micro-batch Consumer |
| **Drift, CT & Gate** | Evidently AI, SciPy, `evaluation-gate`, `replay/ct_evaluator.py` | Kiểm định Drift, CBPE/ATC, Newcombe–Wilson B4, chấm Candidate Gate và giao nhãn S3 động |
| **Database & Cache** | PostgreSQL 17 (CloudNativePG HA), Redis 7.4 (Sentinel HA) | Nguồn chân lý (SSOT) cho trạng thái/revision/ledger và broker/lock phối hợp Celery |
| **Storage & Registry** | Amazon S3 / MinIO, Harbor OCI Registry, Cosign | Lưu trữ dataset, snapshot, nhãn riêng, báo cáo drift và container image có chữ ký số |
| **Orchestration & Scale** | K3s, Argo Workflows (Kaniko + Skopeo), Argo Events, Kubeflow Trainer v2, Karpenter, KEDA | Thực thi build/drift/gate/training cô lập, tự động cấp phát EC2 CPU/GPU Spot & co giãn Celery |
| **IaC, Bootstrap & GitOps** | Terraform (AWS & Cloudflare), Ansible, Argo CD, Kyverno, ESO | Provision hạ tầng, bootstrap K3s, đồng bộ khai báo 5 Planes, xác thực image và chặn IMDS |
| **Observability** | Prometheus, Grafana, Loki, Alloy | Theo dõi metrics Serving/CT/RQ2 (`ct_budget_remaining`, `ct_recovery_mttr_seconds`) và log tập trung |

---

## 5. Cấu trúc Cây Thư mục

```text
mlops-paas-system/
├── ARCHITECTURE.md                    # Kiến trúc kỹ thuật chi tiết (Hạ tầng, GitOps, Vi dịch vụ, Vòng đời)
├── INSTALL.md                         # Hướng dẫn cài đặt chi tiết (Local Docker Compose & AWS K3s)
├── TESTING.md                         # Hướng dẫn kiểm thử toàn diện & Quality Gates
├── README.md                          # Tổng quan dự án
├── docker-compose.yml                 # Môi trường Local Development tiêu chuẩn
├── docker-compose.self-service.yml    # Môi trường Local Self-Service (không cần bundle RQ1 tĩnh)
├── docker-compose.rq1-replay.yml      # Overlay Local đối chiếu thực nghiệm RQ1 KLTN
│
├── services/                          # 9 dịch vụ Backend Python
│   ├── control-plane/                 # Django Monolith (15 domain apps: ct, ctconfig, scoring, experiments, ...)
│   ├── model-server/                  # FastAPI Inference Gateway & internal pinned-version scoring
│   ├── consumer/                      # Redpanda Consumer: micro-batching, DLQ & Transactional Outbox
│   ├── machine-learning-serving/      # FastAPI serving runtime cho Scikit-Learn / XGBoost
│   ├── deep-learning-serving/         # BentoML serving runtime cho PyTorch / TensorFlow
│   ├── model-packager/                # Đóng gói artifact, kiểm tra pickle, Kaniko/Docker build
│   ├── training-runner/               # Sandbox thực thi huấn luyện cô lập (Capability Token + Presigned S3)
│   ├── evidently/                     # Worker phân tích Data Drift & xuất báo cáo HTML/JSON
│   └── evaluation-gate/               # Runner độc lập chấm song song Staging Candidate vs Champion
│
├── web/                               # React 19 / Vite / TypeScript Web Portal
│   ├── src/app/                       # Providers, Shell, Router, Design Tokens
│   ├── src/features/                  # Projects, Training, Deployment, Monitoring, CT, Experiments, Admin
│   └── src/shared/                    # Shared UI components (StepLine, PageTabs, ...), HTTP & i18n
│
├── replay/                            # Replay Engine RQ1/RQ2, Replay Evaluator (--self-service) & Pilot lock
├── models/                            # 3 bộ mô hình chuẩn: baf-mlp, diabetes-logreg, bank-marketing-hgb
├── terraform/                         # IaC cho AWS (VPC, EC2, ALB, S3, IAM, IMDSv2, SQS) & Cloudflare
├── ansible/                           # Ansible Playbooks: chuẩn hóa OS, K3s embedded etcd & Argo CD bootstrap
├── k8s/                               # Kubernetes GitOps SSOT (gitops/, cluster/, platform/, workloads/, argo/, verify/)
├── pictures/                          # Sơ đồ .drawio (diagrams/), biểu đồ (charts/), bảng (tables/) & ảnh Web (screenshots/)
├── scripts/                           # Script vận hành (đẩy secrets lên AWS Secrets Manager, acceptance)
└── docs/                              # Tài liệu mục tiêu/tiến độ KLTN (docs/target/) & kỹ thuật Self-Service (docs/dev/)
```

---

## 6. Hướng Dẫn Khởi Chạy Nhanh

### 6.1. Chạy Local (Docker Compose)

```bash
# 1. Chuẩn bị file môi trường
cp .env.example .env

# 2. Khởi chạy hệ sinh thái dịch vụ (chế độ dev chuẩn hoặc self-service sạch)
docker compose up --build -d
# Hoặc chế độ Self-Service CT/Replay:
# docker compose -f docker-compose.yml -f docker-compose.self-service.yml up --build -d

# 3. Khởi chạy Frontend Dashboard (Terminal riêng)
cd web && pnpm install && pnpm dev
```

Truy cập Web Portal tại `http://localhost:5173` và Control Plane API tại `http://localhost:8000/api/`.

### 6.2. Triển khai Sản xuất (Production K3s trên AWS)

1. **Terraform (AWS & Cloudflare):**
   ```bash
   cd terraform/aws && terraform init && terraform apply
   cd ../cloudflare && terraform init && terraform apply
   ```
2. **Đồng bộ Bí mật lên AWS Secrets Manager:**
   ```bash
   python scripts/create_and_push_secrets_to_aws.py --groups 0 --yes
   ```
3. **Ansible Bootstrap & Bàn giao GitOps cho Argo CD:**
   ```bash
   cd ansible && ansible-playbook site.yml
   ```

> Xem hướng dẫn cài đặt từng bước, biến môi trường và quy trình dọn dẹp hạ tầng tại [**`INSTALL.md`**](INSTALL.md) và cấu hình vận hành Self-Service Production tại [**`docs/dev/self-service-production-operations.md`**](docs/dev/self-service-production-operations.md).

---

## 7. Kiểm Thử & Đảm Bảo Chất Lượng

```bash
# 1. Linting Backend (Ruff)
python -m ruff check services/

# 2. Kiểm tra Frontend (ESLint, module graph, i18n, design tokens, build)
(cd web && pnpm lint && pnpm test:quality && pnpm build)

# 3. Kiểm thử khai báo Kubernetes & GitOps
pytest k8s/verify/validate/ -v

# 4. Unit & Contract tests Control Plane (gồm common/contracts/tests/)
cd services/control-plane && python -m pytest src
```

> Xem chi tiết các Quality Gates và quy trình nghiệm thu tại [**`TESTING.md`**](TESTING.md).

---

## 8. Danh Mục Tài Liệu Kỹ Thuật Liên Kết

| Nhóm tài liệu | Đường dẫn liên kết | Mô tả nội dung |
|---|---|---|
| **Kiến trúc & Thiết kế** | [**`ARCHITECTURE.md`**](ARCHITECTURE.md) | Sơ đồ luồng chi tiết từ Cloud IaaS, Bootstrap, K3s 5 Planes đến Microservices & CT |
| **Cài đặt & Vận hành** | [**`INSTALL.md`**](INSTALL.md) | Hướng dẫn cài đặt Local Docker Compose & AWS K3s từng bước |
| **Kiểm thử & Quality Gates** | [**`TESTING.md`**](TESTING.md) | Bộ tiêu chuẩn Unit tests, K8s validation và nghiệm thu E2E |
| **Tổng quan & Tiến độ KLTN** | [**`docs/target/mlops-paas-overview-and-progress.md`**](docs/target/mlops-paas-overview-and-progress.md) | Bài toán RQ1/RQ2, các điểm chốt kiến trúc và kết quả thực nghiệm đạt được |
| **Lộ trình Triển khai KLTN** | [**`docs/target/mlops-paas-implementation-roadmap.md`**](docs/target/mlops-paas-implementation-roadmap.md) | Tiến độ 4 giai đoạn KLTN + mở rộng Self-Service PaaS |
| **Kỹ thuật Self-Service & RQ1/RQ2** | [**`docs/dev/README.md`**](docs/dev/README.md) | Mục lục hợp đồng API/Schema, vận hành K3s sau Đợt R5, hướng dẫn RQ1/RQ2 và 3 mô hình kiểm chứng |
| **Biểu đồ & Bảng Kết quả** | [**`pictures/charts/README.md`**](pictures/charts/README.md) · [**`pictures/tables/README.md`**](pictures/tables/README.md) | Chú thích chi tiết 4 biểu đồ và 8 bảng số liệu RQ1/RQ2/CT |
| **Replay Engine CLI** | [**`replay/README.md`**](replay/README.md) | Hướng dẫn chạy Replay RQ1, Pilot lock và Evaluator |
| **Hạ tầng & GitOps** | [**`terraform/aws/README.md`**](terraform/aws/README.md) · [**`terraform/cloudflare/README.md`**](terraform/cloudflare/README.md) · [**`ansible/README.md`**](ansible/README.md) · [**`k8s/README.md`**](k8s/README.md) | Chi tiết Terraform AWS/Cloudflare, Ansible bootstrap và K3s 5 System Planes |
| **Dịch vụ Backend & Web** | [**`services/control-plane/README.md`**](services/control-plane/README.md) · [**`web/README.md`**](web/README.md) | Tài liệu 15 domain apps Control Plane, Frontend architecture và các worker service |

---

## 9. Bản Quyền & Đóng Góp

Dự án được phát triển phục vụ mục đích nghiên cứu, học thuật và ứng dụng công nghệ tại **Trường Đại học Công nghệ Thông tin (UIT) - ĐHQG-HCM**.

Mã nguồn được phân phối dưới giấy phép [**Apache License 2.0**](LICENSE). Mọi đóng góp, đề xuất cải tiến và báo cáo lỗi xin vui lòng mở Issue hoặc Pull Request trên repository GitHub.
