# Hướng Dẫn Cài Đặt & Vận Hành — MLOps PaaS

Tài liệu này cung cấp hướng dẫn chi tiết từng bước để thiết lập, triển khai và vận hành nền tảng **MLOps PaaS** trên cả 2 môi trường:
1. **Môi trường Cục bộ (Local Development):** Chạy nhanh thông qua Docker Compose (kết hợp S3 tùy chọn).
2. **Môi trường Sản xuất (Production K3s trên AWS):** Tự động hóa hoàn toàn từ hạ tầng đám mây (Terraform) $\rightarrow$ Cài đặt máy chủ & K3s (Ansible) $\rightarrow$ Quản trị ứng dụng khai báo (Argo CD GitOps).

---

## Mục lục

- [1. Triển khai Môi trường Cục bộ (Docker Compose)](#1-triển-khai-môi-trường-cục-bộ-docker-compose)
  - [1.1. Yêu cầu hệ thống](#11-yêu-cầu-hệ-thống)
  - [1.2. Các bước khởi chạy](#12-các-bước-khởi-chạy)
  - [1.3. Tùy chọn hạ tầng S3 AWS cho Local](#13-tùy-chọn-hạ-tầng-s3-aws-cho-local)
  - [1.4. Bảng tra cứu cổng và URL Local](#14-bảng-tra-cứu-cổng-và-url-local)
- [2. Triển khai Môi trường Sản xuất (Production K3s trên AWS)](#2-triển-khai-môi-trường-sản-xuất-production-k3s-trên-aws)
  - [2.1. Yêu cầu chuẩn bị](#21-yêu-cầu-chuẩn-bị)
  - [2.2. Bước 1: Khởi tạo hạ tầng AWS IaaS (Terraform)](#22-bước-1-khởi-tạo-hạ-tầng-aws-iaas-terraform)
  - [2.3. Bước 2: Đồng bộ bí mật lên AWS Secrets Manager](#23-bước-2-đồng-bộ-bí-mật-lên-aws-secrets-manager)
  - [2.4. Bước 3: Chuẩn bị máy chủ điều khiển Ansible (WSL / Linux)](#24-bước-3-chuẩn-bị-máy-chủ-điều-khiển-ansible-wsl--linux)
  - [2.5. Bước 4: Bootstrap K3s và khởi động GitOps Core (Ansible)](#25-bước-4-bootstrap-k3s-và-khởi-động-gitops-core-ansible)
  - [2.6. Bước 5: Xác minh trạng thái cụm K3s và Ingress Edge](#26-bước-5-xác-minh-trạng-thái-cụm-k3s-và-ingress-edge)
  - [2.7. Bảng tra cứu Production Service URLs](#27-bảng-tra-cứu-production-service-urls)
- [3. Gỡ cài đặt & Dọn dẹp Hạ tầng (Teardown & Cleanup)](#3-gỡ-cài-đặt--dọn-dẹp-hạ-tầng-teardown--cleanup)

---

## 1. Triển khai Môi trường Cục bộ (Docker Compose)

Chế độ này phù hợp cho việc phát triển tính năng, kiểm thử đơn vị và chạy thử nghiệm toàn bộ hệ sinh thái vi dịch vụ trên máy tính cá nhân.

### 1.1. Yêu cầu hệ thống

| Thành phần | Yêu cầu tối thiểu | Khuyến nghị |
|---|---|---|
| **Hệ điều hành** | Windows 10/11 (WSL2), macOS hoặc Linux | Ubuntu 22.04 LTS |
| **CPU / RAM** | 4 Cores / 8 GB RAM | 8 Cores / 16 GB RAM trở lên |
| **Docker Engine** | Docker v24.0+ & Docker Compose v2.20+ | Docker Desktop bản mới nhất |
| **Node.js** | Node.js v18+ & pnpm v9+ | Node.js v20 LTS |
| **Python** | Python 3.12 | Python 3.12 |

Tạo lại virtual environment bằng Python 3.12 trước khi cài dependencies. Trên Windows dùng `py -3.12 -m venv .venv` nếu đã cài Python Launcher. Trên WSL hoặc Linux dùng `python3.12 -m venv .venv`. Dùng môi trường riêng cho Ansible, Predict Tester và kiểm thử từng service để tránh xung đột dependencies.

---

### 1.2. Các bước khởi chạy

#### Bước 1: Clone mã nguồn
```bash
git clone https://github.com/Viet-Hoang-2005/MLOps-paas-system.git
cd MLOps-paas-system
```

#### Bước 2: Thiết lập file biến môi trường `.env`
Sao chép template mẫu và điều chỉnh các biến cần thiết:
```bash
cp .env.example .env
```
Đảm bảo các cấu hình cốt lõi cho môi trường local:
```ini
EXECUTION_BACKEND=docker
REDIS_CONNECTION_MODE=direct
REDIS_URL=redis://:${REDIS_PASSWORD}@redis-cache:6379/0
CELERY_BROKER_URL=redis://:${REDIS_PASSWORD}@redis-queue:6379/0
CELERY_RESULT_BACKEND=redis://:${REDIS_PASSWORD}@redis-queue:6379/0
REDPANDA_BROKERS=redpanda:9092
DB_HOST_RW=postgres
DB_HOST_RO=postgres
DB_PORT=5432
DB_NAME=mlops_paas_db
DB_USER=postgres
DB_PASSWORD=postgres
```

#### Bước 3: Khởi động toàn bộ stack dịch vụ Backend
```bash
docker compose up --build -d
```
Kiểm tra trạng thái các container:
```bash
docker compose ps
```

Xem nhật ký hoạt động thời gian thực của Control Plane:
```bash
docker compose logs -f control-plane
```

#### Bước 4: Khởi chạy giao diện Web Dashboard (Frontend)
Mở một cửa sổ Terminal mới:
```bash
cd web
pnpm install --frozen-lockfile
pnpm dev
```
Giao diện sẽ sẵn sàng tại: `http://localhost:5173`.

---

### 1.3. Lưu trữ Object Storage cục bộ (MinIO) & Tùy chọn AWS S3

Mặc định khi để trống `AWS_ACCESS_KEY_ID` và `AWS_SECRET_ACCESS_KEY` trong `.env`, môi trường Docker Compose cục bộ sẽ tự động sử dụng **MinIO** (`cgr.dev/chainguard/minio:latest`) làm S3-compatible storage tại `http://localhost:9000`. Service `minio-init` sẽ tự động tạo bucket `mlops-paas-artifacts` khi khởi động.

Nếu bạn muốn môi trường Docker Compose cục bộ lưu trữ Model Artifacts thật trên **AWS S3** thay vì MinIO local. Bạn có thể tạo riêng một bucket S3 thông qua cấu hình `s3-only.tfvars`:

```bash
cd terraform/aws/
terraform init
terraform apply -var-file="s3-only.tfvars"
```
Sau đó, lấy tên bucket được xuất ra (`s3_bucket_name`) cùng `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` và điền vào file `.env` ở root. Hệ thống sẽ tự chuyển sang AWS S3 và `minio-init` sẽ tự động bỏ qua. 

---

### 1.4. Bảng tra cứu cổng và URL Local

| Dịch vụ | URL Local | Mục đích sử dụng |
|---|---|---|
| **React Dashboard** | `http://localhost:5173` | Giao diện điều khiển AI PaaS người dùng |
| **Control Plane API** | `http://localhost:8000/api/` | REST API Backend chính của Control Plane |
| **API Health Check** | `http://localhost:8000/health/ready` | Kiểm tra kết nối DB, Redis và tính sẵn sàng |
| **MinIO S3 API** | `http://localhost:9000` | Endpoint S3-compatible cho trình duyệt & local dev |
| **MinIO Console** | `http://localhost:9001` | Giao diện quản lý bucket & object cục bộ (`minioadmin`) |
| **Model Server Gateway** | `http://localhost:5002/` | Cổng tiếp nhận suy luận tập trung |
| **ML Serving Worker** | `http://localhost:5001/health` | Phục vụ suy luận mô hình Scikit-Learn/XGBoost |
| **DL Serving Worker** | `http://localhost:5004/health` | Phục vụ suy luận mô hình BentoML Deep Learning |

---

## 2. Triển khai Môi trường Sản xuất (Production K3s trên AWS)

Quy trình triển khai trên môi trường sản xuất tuân thủ kiến trúc phân tách 3 lớp:
1. **Terraform:** Tạo hạ tầng IaaS (VPC, Subnets, EC2 Instances, ALB, IAM, S3, Secrets Manager, Route 53).
2. **AWS Secrets Manager & Scripts:** Đẩy biến môi trường an toàn lên đám mây.
3. **Ansible:** Chuẩn hóa Ubuntu OS, cài đặt cụm K3s (embedded etcd), và bàn giao cho **Argo CD**.
4. **Argo CD:** Tiếp quản toàn bộ việc triển khai các vi dịch vụ và toán tử theo **5 Sync Waves**.

```
+--------------------+        +---------------------+        +--------------------+
|  Terraform (IaaS)  | -----> |  Ansible (Bootstrap)| -----> |  Argo CD (GitOps)  |
+--------------------+        +---------------------+        +--------------------+
```

---

### 2.1. Yêu cầu chuẩn bị

- Máy điều khiển (Control Host) chạy Ubuntu 22.04 LTS hoặc WSL2 trên Windows.
- Đã cài đặt: `terraform >= 1.5`, `awscli v2`, `ansible >= 2.15`, `kubectl >= 1.28`.
- Cặp khóa SSH RSA lưu tại `~/.ssh/aws_key` (private key, `chmod 600`) và `~/.ssh/aws_key.pub` (public key) - Terraform sẽ tự động dùng `~/.ssh/aws_key.pub` để tạo EC2 Key Pair `mlops-keypair` trên AWS, còn Ansible/SSH dùng `~/.ssh/aws_key`.
- Tên miền đã trỏ DNS về Cloudflare hoặc Route 53 (ví dụ `mlops-nids-nt114.id.vn`).

Tạo cặp khóa SSH (nếu chưa có):
```bash
mkdir -p ~/.ssh && chmod 700 ~/.ssh
ssh-keygen -t rsa -b 4096 -f ~/.ssh/aws_key -N "" -C "mlops-keypair"
chmod 600 ~/.ssh/aws_key
chmod 644 ~/.ssh/aws_key.pub
```

---

### 2.2. Bước 1: Khởi tạo hạ tầng AWS & Cloudflare (Terraform)

#### Bước 1.1: Khởi tạo hạ tầng AWS IaaS
Di chuyển vào thư mục hạ tầng AWS:
```bash
cd terraform/aws/
terraform init
terraform fmt -check -recursive
terraform validate
```

Triển khai toàn bộ hạ tầng AWS:
```bash
terraform plan -out=tfplan
terraform apply tfplan
```
Lệnh này sẽ tự động khởi tạo:
- VPC với 2 Public Subnets và 1 Private Subnet.
- 1 EC2 Master Node (mặc định `t3.large`) có Public IP làm Bastion SSH.
- 2 EC2 Worker Nodes tĩnh (`t3.large`) dùng chung Private Subnet.
- AWS Application Load Balancer (ALB) gắn chứng chỉ ACM SSL.
- S3 Buckets (`mlops-paas-artifacts-prod-8d4f21`, `mlops-paas-logs-prod-8d4f21` và `mlops-paas-images-prod-8d4f21`).
- 3 secret AWS Secrets Manager chưa có phiên bản dữ liệu. Khi bật Karpenter cho cụm K3s, Terraform tạo thêm `mlops/k3s-agent-token` với phiên bản giữ chỗ. Ansible ghi token thật sau khi K3s khởi tạo.
- IAM Instance Profiles và Karpenter SQS interruption queue.

Xuất các giá trị cần thiết cho Cloudflare:
```bash
terraform output -raw alb_dns
terraform output -json acm_ssl_validation_records
```

#### Bước 1.2: Triển khai Cloudflare DNS, Zero Trust Tunnel & Bảo mật Zone
Di chuyển sang thư mục Cloudflare:
```bash
cd ../cloudflare/
cp terraform.tfvars.example terraform.tfvars
```
Chỉnh sửa `terraform.tfvars`:
- Điền `cloudflare_api_token`, `cloudflare_account_id`, `cloudflare_zone_id`.
- Dán giá trị `alb_dns_name` và mảng `acm_validation_records` vừa trích xuất từ AWS.
- Cấu hình các dịch vụ nội bộ K3s trong `tunnel_services` (`@`, `argocd`, `workflow`, `grafana`).

Khởi tạo và triển khai:
```bash
terraform init
terraform apply
```
Lấy `tunnel_token` được sinh ra để chuẩn bị đồng bộ vào AWS Secrets Manager:
```bash
terraform output -raw tunnel_token
```

---

### 2.3. Bước 2: Đồng bộ bí mật lên AWS Secrets Manager

Quay trở lại thư mục gốc của repository:
```bash
cd ..
```

Khởi tạo môi trường ảo Python và cài đặt thư viện cho script đẩy secret:
```bash
python3 -m venv .venv-secrets
source .venv-secrets/bin/activate
pip install -r scripts/requirements.txt
```

Chạy script tự động sinh và đồng bộ các nhóm bí mật:
```bash
# Đồng bộ toàn bộ các nhóm secret cấu hình sản xuất
python scripts/create_and_push_secrets_to_aws.py --mode aws --groups 0 --auto --yes --non-interactive
deactivate
```
Script sẽ nạp các thông tin mật (DB passwords, Harbor credentials, JWT RS256 Private/Public Keys, Webhook secrets) vào 3 container:
- `mlops/aws-secrets`
- `mlops/github-actions-secrets`
- `mlops/production-secrets`

---

### 2.4. Bước 3: Chuẩn bị máy chủ điều khiển Ansible (WSL / Linux)

Thiết lập môi trường Ansible:
```bash
python3 -m venv ~/.venv-ansible
source ~/.venv-ansible/bin/activate
pip install -r ansible/requirements.txt
ansible-galaxy collection install -r ansible/requirements.yml
```

Đảm bảo SSH key kết nối EC2 có quyền truy cập an toàn:
```bash
chmod 600 ~/.ssh/aws_key
```

Kiểm tra kết nối Dynamic Inventory từ Terraform:
```bash
cd ansible/
export ANSIBLE_CONFIG=./ansible.cfg
ansible-inventory -i inventory/terraform.py --graph
```

---

### 2.5. Bước 4: Bootstrap K3s và khởi động GitOps Core (Ansible)

Kiểm tra cú pháp playbook:
```bash
ansible-playbook -i inventory/terraform.py site.yml --syntax-check
```

Thực thi cài đặt theo từng phase có kiểm soát:

```bash
# 1. Chuẩn hóa OS và cài đặt cụm K3s (Master + Workers)
ansible-playbook site.yml --tags bootstrap

# 2. Cài đặt Helm, Argo CD và khởi động Root Application (mlops-paas-system)
ansible-playbook site.yml --tags platform-core

# 3. Chuẩn bị và xác minh hạ tầng huấn luyện đàn hồi Kubeflow & Karpenter
ansible-playbook site.yml --tags platform-training
```

GPU NodePool ở `ap-southeast-1` dùng AWS Deep Learning Base AMI (Ubuntu 24.04, x86_64) đã pin trong `EC2NodeClass` `training-gpu`. AMI cung cấp NVIDIA driver và Container Toolkit. K3s chọn NVIDIA runtime trên GPU node và GPU Operator triển khai Device Plugin. Khi đổi AMI, kiểm tra kiến trúc, root device và khả năng hỗ trợ các loại EC2 của GPU NodePool.

Để kiểm thử cold start khi chưa có GPU node, chạy lại phase training và bật GPU smoke test. Playbook kiểm tra CPU và GPU TrainJob, chạy `nvidia-smi` trong GPU Pod và chờ node được thu hồi sau test.

```bash
ansible-playbook -i inventory/terraform.py site.yml --tags platform-training \
  -e training_gpu_smoke_enabled=true
```

Ghi thời điểm TrainJob chờ GPU, NodeClaim được tạo, node `Ready`, `nvidia.com/gpu` xuất hiện trong `allocatable` và container training bắt đầu. Khi so sánh với cấu hình Ubuntu 22.04 trước đó, dùng cùng loại EC2, training image và điều kiện cache. Nếu smoke test lỗi, xem Pod events, NodeClaim, log Device Plugin và `/var/log/mlops-k3s-agent-bootstrap.log` trên GPU node. Khi hoàn nguyên, đổi AMI, cờ runtime và cấu hình GPU Operator cùng nhau.

> [!NOTE]
> Ngay sau khi phase `platform-core` hoàn tất, **Argo CD** sẽ tự động đồng bộ toàn bộ tài nguyên từ repository Git theo đúng thứ tự 5 Sync Waves (`cluster` $\rightarrow$ `addons` $\rightarrow$ `platform` $\rightarrow$ `execution` $\rightarrow$ `workloads`). Bạn không cần chạy lệnh `kubectl apply` thủ công!

---

### 2.6. Bước 5: Xác minh trạng thái cụm K3s và Ingress Edge

Truy cập SSH vào Master Node thông qua ProxyJump:
```bash
ssh -i ~/.ssh/aws_key ubuntu@$(cd ../terraform/aws && terraform output -raw master_public_ip)
```

Lấy mật khẩu đăng nhập Dashboard lần đầu
```bash
# ArgoCD
kubectl -n argocd get secret argocd-initial-admin-secret \
  -o jsonpath='{.data.password}' | base64 -d; echo

# Harbor
kubectl -n mlops-paas-harbor get secret harbor-core \
  -o jsonpath='{.data.HARBOR_ADMIN_PASSWORD}' | base64 -d; echo

# Grafana
sudo k3s kubectl -n monitoring get secret monitoring-grafana \
  -o jsonpath='{.data.admin-password}' | base64 -d; echo
```


Kiểm tra trạng thái các node và ứng dụng GitOps:
```bash
# Kiểm tra nodes
sudo k3s kubectl get nodes -L workload-type

# Kiểm tra tình trạng đồng bộ Argo CD
sudo k3s kubectl get applications -n argocd \
  -o custom-columns=NAME:.metadata.name,SYNC:.status.sync.status,HEALTH:.status.health.status

# Kiểm tra ExternalSecrets đồng bộ thành công từ AWS
sudo k3s kubectl get externalsecret -A
```

Kiểm tra trạng thái Target Group trên AWS ALB từ máy điều khiển:
```bash
aws elbv2 describe-target-health \
  --region ap-southeast-1 \
  --target-group-arn "$(cd ../terraform/aws && terraform output -raw alb_target_group_arn)" \
  --query 'TargetHealthDescriptions[*].[Target.Id,TargetHealth.State]' \
  --output table
```
Tất cả các targets phải hiển thị trạng thái `healthy`.

---

### 2.7. Bảng tra cứu Production Service URLs

| Dịch vụ | URL Production | Mô tả |
|---|---|---|
| **Frontend Web Dashboard** | `https://mlops-nids-nt114.id.vn` | Giao diện MLOps PaaS Dashboard |
| **Control Plane API** | `https://api.mlops-nids-nt114.id.vn/api/` | REST API của Control Plane |
| **Argo CD Dashboard** | `https://argocd.mlops-nids-nt114.id.vn` | Quản trị triển khai GitOps |
| **Argo Workflows UI** | `https://workflow.mlops-nids-nt114.id.vn` | Giám sát các pipeline huấn luyện/đóng gói |
| **Grafana Monitoring** | `https://grafana.mlops-nids-nt114.id.vn` | Dashboard quan sát tài nguyên và metrics |
| **Harbor Registry** | `https://registry.mlops-nids-nt114.id.vn` | Private OCI Container Registry |

---

## 3. Gỡ cài đặt & Dọn dẹp Hạ tầng (Teardown & Cleanup)

> [!CAUTION]
> **Cảnh báo mất dữ liệu:** Tháo dỡ cụm sẽ xóa dữ liệu trên các tài nguyên thuộc phạm vi tiêu hủy. Hãy sao lưu các artifact trên S3 và cơ sở dữ liệu cần giữ trước khi tiếp tục.

#### Bước 3.1: Ghi nhận EBS volume và dọn tài nguyên Kubernetes
Trên Master Node, lưu danh sách PersistentVolume (PV), PVC tương ứng và ID volume EBS trước khi gỡ workload.

```bash
sudo k3s kubectl get pv \
  -o 'custom-columns=PV:.metadata.name,STORAGECLASS:.spec.storageClassName,NAMESPACE:.spec.claimRef.namespace,PVC:.spec.claimRef.name,DRIVER:.spec.csi.driver,VOLUME_ID:.spec.csi.volumeHandle' \
  | tee cluster-pvs.txt
```

Chép `cluster-pvs.txt` về máy điều khiển trước khi hủy EC2. Lưu các dòng có driver `ebs.csi.aws.com`, kể cả PV đã ở trạng thái `Released`. StorageClass `ebs-gp3` dùng `reclaimPolicy: Retain`, nên xóa PVC sẽ để lại volume trên AWS.

Nếu cụm đang chạy, tạm dừng tự động sync ở Root Application và các Application quản lý workload hoặc NodePool cần gỡ để Argo CD không tạo lại chúng. Gỡ các workload để volume được tách khỏi node. Gỡ các NodePool của cụm khi Karpenter còn hoạt động và chờ các NodeClaim tương ứng biến mất trước khi gỡ Root Application.

```bash
sudo k3s kubectl delete application mlops-paas-system -n argocd --ignore-not-found
```

#### Bước 3.2: Tiêu hủy hạ tầng Cloudflare & AWS qua Terraform
Thoát SSH về máy điều khiển:
```bash
# 1. Tiêu hủy tài nguyên Cloudflare (DNS, Tunnel)
cd terraform/cloudflare/
terraform destroy

# 2. Tiêu hủy tài nguyên AWS (VPC, EC2, ALB, S3, Secrets)
cd ../aws/
terraform plan -destroy -out=destroy.tfplan
terraform apply destroy.tfplan
```
Terraform dọn các tài nguyên thuộc state của cấu hình đang chạy. Các bucket S3 trong state có `force_destroy = true` sẽ bị xóa cùng dữ liệu.

#### Bước 3.3: Dọn tài nguyên do cụm tạo bằng AWS CLI

Chạy trên máy điều khiển với AWS CLI đã đăng nhập. Nếu đã hủy cụm, bắt đầu từ bước này. Kiểm tra tài khoản AWS và dùng đúng vùng của cụm.

```bash
aws sts get-caller-identity
region=ap-southeast-1

aws ec2 describe-volumes --region "$region" \
  --filters Name=tag:ebs.csi.aws.com/cluster,Values=true \
  --query 'Volumes[].{ID:VolumeId,State:State,GiB:Size,Created:CreateTime,AttachedTo:Attachments[].InstanceId,Tags:Tags}' \
  --output json
```

Đối chiếu ID volume với `cluster-pvs.txt`. Với volume không có trong danh sách, dùng các tag `kubernetes.io/created-for/pvc/namespace`, `kubernetes.io/created-for/pvc/name`, `CSIVolumeName` và thời điểm tạo để xác minh nó thuộc cụm đã hủy. Tag `ebs.csi.aws.com/cluster=true` có thể xuất hiện trên volume của nhiều cụm.

Chạy các lệnh sau cho từng ID đã xác minh, khi volume ở trạng thái `available` và `AttachedTo` rỗng. Thay `vol-REPLACE_ME` bằng ID thực tế.

```bash
volume_id=vol-REPLACE_ME
aws ec2 delete-volume --region "$region" --volume-id "$volume_id" &&
  aws ec2 wait volume-deleted --region "$region" --volume-ids "$volume_id"
```

Kiểm kê lại để xác nhận các ID đã xóa biến mất. EBS snapshot có vòng đời riêng. Nếu thấy snapshot thuộc volume của cụm, đối chiếu ID và nhu cầu giữ bản sao lưu trước khi dùng `aws ec2 delete-snapshot --region "$region" --snapshot-id <snapshot-id>`.

```bash
aws ec2 describe-volumes --region "$region" \
  --filters Name=tag:ebs.csi.aws.com/cluster,Values=true \
  --query 'Volumes[].{ID:VolumeId,State:State}' --output json

aws ec2 describe-snapshots --region "$region" --owner-ids self \
  --query 'Snapshots[].{ID:SnapshotId,Volume:VolumeId,Description:Description,Tags:Tags}' \
  --output json
```

Nếu có quy tắc AWS Recycle Bin cho EBS, dùng `aws ec2 list-volumes-in-recycle-bin` và `aws ec2 list-snapshots-in-recycle-bin` với cùng vùng để kiểm tra tài nguyên còn được giữ theo thời hạn của quy tắc.

Nếu đã bật Karpenter, kiểm kê EC2 instance và launch template theo tag cụm. Thay giá trị `cluster_name` nếu cấu hình triển khai dùng tên khác.

```bash
cluster_name=mlops-paas-cluster
cluster_tag="Name=tag:kubernetes.io/cluster/${cluster_name},Values=owned"

aws ec2 describe-instances --region "$region" --filters "$cluster_tag" \
  Name=instance-state-name,Values=pending,running,stopping,stopped,shutting-down \
  --query 'Reservations[].Instances[].{ID:InstanceId,State:State.Name,Tags:Tags}' \
  --output json

aws ec2 describe-launch-templates --region "$region" --filters "$cluster_tag" \
  --query 'LaunchTemplates[].{ID:LaunchTemplateId,Name:LaunchTemplateName,Tags:Tags}' \
  --output json
```

Đối chiếu tag và ID với cụm đã hủy. Nếu xác nhận còn tài nguyên do Karpenter tạo, dùng `aws ec2 terminate-instances` với ID cụ thể, chờ `aws ec2 wait instance-terminated`, rồi dùng `aws ec2 delete-launch-template` với ID template đã xác minh. Chạy lại các lệnh kiểm kê để xác nhận kết quả.
### Quy tắc đầu vào cho từng Version

Khi tạo Preview, tải [schema Diabetes 20 cột](models/diabetes-logreg/artifacts/input_schema.rules.json) dưới tên `input_schema.json` (tối đa 4 MiB, riêng quy tắc tối đa 16 KiB khi nén gọn JSON) hoặc thêm khóa sau vào schema gốc của mô hình. Cập nhật hai base image serving trước khi dùng Model Packager mới.

```json
{
  "x-mlops-rules": {
    "time_in_hospital": {"type": "integer", "min": 1, "max": 14},
    "insulin": {"type": "string", "enum": ["No", "Steady", "Up", "Down"]}
  }
}
```

Khai báo cột trong `properties` hoặc `inputs`. Mỗi quy tắc cần `type` là `integer`, `number`, `string` hoặc `boolean`. Mặc định cột có quy tắc phải có giá trị. Dùng `nullable: true` để cho phép thiếu hoặc null nếu Transformer và mô hình hỗ trợ. Số nguyên như `53.0` hợp lệ. Hai biên đều tính cả điểm cuối. Chỉ đặt biên theo định nghĩa dữ liệu, không lấy cực trị quan sát khi train.

Build từ chối quy tắc sai. Với quy tắc bật, API kiểm một bản ghi trước tiền xử lý và trả 422 với `detail` gồm các cặp `column`, `reason`. Cột ngoài schema được báo chung bằng `*`. Theo dõi `paas_predictions_total{status="error_422"}` để đếm yêu cầu bị loại trước khi ghi dữ liệu CT. CT dùng lại schema của Champion nếu schema do recipe xuất khớp sau khi bỏ phần quy tắc. Nếu không có `x-mlops-rules`, Version giữ cách dự đoán cũ.

### Transformer cho Raw Model và Training Output

- Khi nâng cấp Docker local, build lại `model-packager`, `machine-learning-serving` và `deep-learning-serving` để các Build mới dùng base image hỗ trợ Transformer. Áp dụng migration Control Plane trước khi dùng giao diện upload.
- Khi chuyển serving sang nạp trực tiếp từ `/app/model_artifact`, hãy build hoặc publish hai serving base mới trước. Với Model Version dùng image đã đóng gói bằng base cũ, hãy tạo Build từ base mới và đăng ký phiên bản mới trước khi deploy qua Docker backend hoặc Argo Deploy đã cập nhật.
- Khi tạo hoặc sửa Preview, tải `model.pt` hoặc model raw tương ứng, `preprocessor.skops` và `input_schema.json`. Schema mô tả các trường trước tiền xử lý. Sau đó Build, Register và Deploy như một version thông thường.
- Với BAF-MLP, tải `train.py`, `requirements.txt` và `config.json` từ `models/baf-mlp/training/` vào Input của Training Workspace. Tải nguyên file `Base.csv` lên đường dẫn `data/Base.csv`. Workspace cho phép tối đa 500 MiB mỗi CSV qua presigned upload và 1 GiB cho tổng Input. Sau khi job hoàn thành, chọn `Model/model.pt`, `Metadata/preprocessor.skops` và `Metadata/input_schema.json` trong Assign Training. Khi chạy script ngoài Workspace, dùng `--export-serving-artifacts` để lấy Transformer và schema cho Upload Raw Model. Predictor BAF-MLP trả logit.
- Docker và K3s cùng nhận Transformer `.skops` tối đa 100 MiB, được xuất bằng `skops.io.dump` từ một Transformer scikit-learn đã fit. Các bước được hỗ trợ gồm `SimpleImputer`, `StandardScaler`, `MinMaxScaler`, `RobustScaler`, `OrdinalEncoder`, `OneHotEncoder` và tổ hợp của chúng qua `Pipeline` hoặc `ColumnTransformer`. Dùng `scikit-learn==1.7.2` và `skops==0.16.0` để xuất. Nếu version local cũ dùng Transformer `.joblib`, xuất lại `.skops` từ kết quả training và tạo version mới.
