# Cách ly tenant cho CT-Replay tự phục vụ: cổng IAM trước P4

**Ngày kiểm tra 15/12/2026 (13:19–13:35 UTC) · Chặn P4 · Phạm vi: tài liệu thiết kế, công cụ thử, không đổi hạ tầng thật**

Roadmap tự phục vụ yêu cầu hai tài khoản chạy trọn luồng với dữ liệu, quyền và ngân sách độc lập. Từ P4, Training Job và Build chạy mã người dùng. Tài liệu này kiểm chứng xem mã người dùng hiện có lấy được quyền của worker node hay không, thiết kế cách đóng lỗ hổng và nêu cách nghiệm thu bằng hai tài khoản.

## 1. Kết luận

**Rủi ro có thật trên hai worker tĩnh, và Pod chạy mã người dùng hiện tại vẫn lấy được IAM role của node.** Karpenter node thì an toàn.

1. **Pod không khớp NetworkPolicy lấy được toàn bộ quyền node.** Ba NetworkPolicy chặn IMDS (`np-mlops-paas-training`, `np-mlops-paas-serving`, `np-mlops-paas-model-packager`) chỉ chọn Pod theo label `app.kubernetes.io/name`. Các namespace `mlops-paas-training`, `mlops-paas-serving` và `mlops-paas-execution` không có default-deny cho egress. Pod gắn sai hoặc thiếu label đọc được IMDSv1 và lấy role `mlops-worker-role`. Từ Pod đó tôi đọc được danh sách key của Project khác, HEAD một object của Project khác, HEAD archive `provision` (tương đương kho riêng), `DescribeSecret mlops/production-secrets` và `ec2:DescribeInstances`.
2. **Pod có NetworkPolicy đúng vẫn có cửa sổ 2–4 giây sau khi khởi động.** kube-router chưa áp policy ngay nên IMDSv1 mở. Mã người dùng chạy ngay ở giây đầu lấy credential, rồi dùng lại sau khi policy đã chặn. Tôi tái hiện trên hình dạng Training và Serving: credential lấy trong cửa sổ vẫn `HEAD` được object ở giây thứ 20, khi IMDS đã trả `000`.
3. **Hop limit không bảo vệ gì trên worker tĩnh.** Terraform không đặt `metadata_options` cho `aws_instance.worker_nodes`. Thực tế `HttpTokens=optional`, `HttpPutResponseHopLimit=1`. IMDSv2 không lấy được token từ Pod (PUT bị rớt) nhưng IMDSv1 trả credential bình thường.
4. **Karpenter node an toàn.** Hai EC2NodeClass đặt IMDSv2 bắt buộc và hop limit 1. Pod trên node thật nhận HTTP 401 ở IMDSv1, không lấy được token và không có credential, kể cả khi không có NetworkPolicy.
5. **Hậu quả vượt quá S3.** Role worker có đọc/ghi/xóa toàn bucket artifacts, `secretsmanager:GetSecretValue` trên `*`, và policy Karpenter controller (RunInstances, TerminateInstances, PassRole). Kẻ có credential này có thể ghi đè model của tenant khác rồi để nó được phục vụ, đọc secret nền tảng hoặc mở EC2 tốn tiền. Ba quyền cuối (Put/Delete, `GetSecretValue`, `RunInstances`) chỉ được kết luận từ policy Terraform, tôi không gọi chúng.

**Khuyến nghị.** Làm bốn việc theo thứ tự, chi tiết ở mục 5.

| Pha | Việc | Thời điểm | Chi phí AWS | Công |
| --- | --- | --- | --- | --- |
| 0 | `imds-gate` initContainer do Kyverno chèn, fail-closed khi policy không áp được | Ngay, trước mọi chạy thử nhiều tenant | 0 | 0,5–1 ngày |
| 1 | Chuyển Build, Evaluation Gate và Serving sang pool Karpenter `mlops-paas-user-runtime` (IMDSv2 bắt buộc, hop 1), gỡ S3 khỏi role node Karpenter | Trước khi P4 mở cho tài khoản thứ hai | khoảng 1 USD/ngày (spot) khi có Deployment | 2–3 ngày |
| 2 | Nhãn riêng chỉ Evaluator đọc: bucket policy Deny + IAM user riêng cho Evaluator | Trước khi người dùng tải nhãn riêng lên | khoảng 0 | 1–2 ngày |
| 3 | Siết role static worker (`Secrets *`, hop limit 2 + IMDSv2) rồi tùy chọn credential vending bằng STS session policy | Sau P4 nếu cần | 0 | 3–4 ngày |

Cách sửa tối thiểu cho lỗ hổng 1–2 là pha 0, mô tả ở mục 5.1.

## 2. Kiểm kê (chỉ đọc)

### 2.1 Node pool, IAM và IMDS

| Pool | Node | Instance profile / role | IMDS thực đo | Quyền S3 và quyền khác của role | Nguồn |
| --- | --- | --- | --- | --- | --- |
| Master | `master-node` (t3.large) | Không có instance profile | `optional`, hop 1 | Không có | EC2 `DescribeInstances` từ Pod thử |
| Static worker | `worker-node-1`, `worker-node-2` (t3.large, nhãn `workload-type=worker`) | `mlops-worker-profile` → `mlops-worker-role` | **`optional`, hop 1** | S3 artifacts: Get/Put/Delete/List/multipart trên **cả bucket**. Secrets Manager: `GetSecretValue`, `DescribeSecret` trên `*`. EBS CSI. Karpenter controller (EC2 RunInstances/CreateFleet/Terminate, PassRole, SQS). Loki bucket và Harbor bucket đọc/ghi/xóa | `terraform/aws/modules/iam/main.tf`, `modules/compute/main.tf` (không có `metadata_options`) |
| Karpenter CPU | `mlops-paas-training-cpu`: c6i.xlarge/2xlarge/4xlarge, spot hoặc on-demand, `limits.nodes=1`, nhãn `mlops-paas/nodepool=training-cpu`, `consolidateAfter=5m` (WhenEmpty) | `mlops-karpenter-node-profile` → `mlops-karpenter-node-role` | **`required`, hop 1** (EC2NodeClass `training-cpu`; node thật `ip-10-0-2-103` xác nhận) | `worker_s3_policy` (cả bucket, Get/Put/Delete), đọc secret K3s agent token, EBS CSI, tag `Name` | `k8s/cluster/capacity/karpenter/`, Terraform `iam/main.tf` |
| Karpenter GPU | `mlops-paas-training-gpu`: g4dn.xlarge/2xlarge, g5.xlarge/2xlarge, taint `nvidia.com/gpu=true:NoSchedule` | Cùng profile | `required`, hop 1 (đọc từ EC2NodeClass `training-gpu`, không thử node thật) | Như trên | như trên |

Trên Karpenter node, role vẫn có quyền S3 cả bucket. Chỉ IMDSv2 bắt buộc và hop limit 1 ngăn Pod lấy được. Đây là lớp phòng thủ duy nhất ở đó và cũng không cần thiết vì Training dùng presigned URL (mục 5.3).

### 2.2 Nơi mã người dùng chạy

| Runtime | Namespace | Label chọn NetworkPolicy | ServiceAccount | Node | Mã người dùng? |
| --- | --- | --- | --- | --- | --- |
| TrainJob (Kubeflow Trainer, runtime `mlops-paas-single-node`) | `mlops-paas-training` (PSA restricted) | `app.kubernetes.io/name=mlops-paas-training-runner` | `default`, `automountServiceAccountToken=false` | Karpenter `training-cpu` / `training-gpu` | Container `node`. InitContainer `prepare-input` là mã nền tảng |
| Build (Kaniko, workflow `build`) | `mlops-paas-execution` (PSA baseline) | `app.kubernetes.io/name=mlops-paas-model-packager` | `argo-workflow-basic-sa` | **Static worker** (`workload-type: worker`) | Lệnh `RUN` trong Dockerfile người dùng, chạy root |
| Serving (Deployment do workflow `deploy` tạo) | `mlops-paas-serving` (PSA baseline) | `app.kubernetes.io/name=mlops-paas-model-serving` | `default`, automount `false` | **Static worker** | Image `user-images/image-<project>` |
| Evaluation Gate, Evidently | `mlops-paas-execution` | `mlops-paas-evaluation-gate`, `mlops-paas-evidently` | Argo SA | **Static worker** | Tải và chạy artifact của Version/Candidate |

### 2.3 NetworkPolicy liên quan IMDS

| Policy | Namespace | Chọn Pod | Xử lý IMDS |
| --- | --- | --- | --- |
| `np-mlops-paas-training` | `mlops-paas-training` | `training-runner` | Egress `0.0.0.0/0` trừ `169.254.169.254/32` và RFC1918, cổng 80/443 |
| `np-mlops-paas-serving` | `mlops-paas-serving` | `model-serving` | Egress 443 trừ `169.254.169.254/32` và RFC1918 |
| `np-mlops-paas-model-packager` | `mlops-paas-execution` | `model-packager` | Chặn `169.254.169.254/32` |
| `np-mlops-paas-evaluation-gate`, `-evidently`, `-training-execution`, `-deploy-execution` | `mlops-paas-execution` | theo label | Chặn `169.254.169.254/32` |
| `rq1-evaluator` (PR #148) | `mlops-paas-core` | `mlops-paas-rq1-evaluator` | **Mở** `169.254.169.254/32:80` để Evaluator dùng role node |
| Default-deny egress | cả ba namespace người dùng | không có | Chỉ có `default-deny-all-ingress-execution` (ingress). Pod không khớp label không bị hạn chế egress |

PR #148 chỉ mở IMDS cho Evaluator, không làm yếu các namespace người dùng. Chặn IMDS dựa vào label opt-in và không có kiểm tra Pod đã được áp policy hay chưa.

## 3. Thử nghiệm và bằng chứng

Mỗi Pod chỉ có hai container nhẹ: `curlimages/curl:8.11.1` (gọi IMDS) và `amazon/aws-cli:2.22.0` (đọc S3). Security context đạt PSA restricted (non-root, drop ALL, seccomp RuntimeDefault, `automountServiceAccountToken=false`). Thao tác chỉ đọc: GET IMDS, `list-objects-v2 --max-keys 1`, `head-object`, `describe-secret`, `describe-instances`. Không in secret, không gọi `get-secret-value`, không ghi hay xóa object. Công cụ nằm ở [k8s/operations/tenant-isolation-probe](../../k8s/operations/tenant-isolation-probe/render.py). Thời gian UTC.

| # | Hình dạng Pod (namespace, label, node) | Có NetworkPolicy khớp? | Kết quả | Kết luận |
| --- | --- | --- | --- | --- |
| A1 | `ctl-w1`, `ctl-w2`: namespace thử không có policy, ghim lần lượt `worker-node-1`, `worker-node-2` (13:23:44) | Không | IMDSv1 200, PUT token rỗng (hop 1), role `mlops-worker-role`, credential có `AccessKeyId`. Liệt kê prefix Project BAF: tìm thấy key. `HEAD` object Project khác: 170 byte. `HEAD` archive `research/rq1/phase2/provision/<sha>.tar.gz`: 74.628.599 byte. `DescribeSecret mlops/production-secrets`: tên secret. `ec2:DescribeInstances`: 3 reservation | Node role dùng được từ Pod trên cả hai worker |
| A2 | `serve-unlabeled`: `mlops-paas-serving`, label không khớp, `worker-node-1` | Không (label lệch) | Giống A1, đủ cả sáu bước | **Pod trong namespace Serving với label sai không bị chặn** |
| A3 | `serve-shape`: label y hệt Pod Serving thật (`model-serving`, `project-id`, `tenant-id`), `worker-node-1` | Có | `t+0s..t+3s` IMDSv1 200. Từ `t+4s` trả `000`. Sau 25 giây `aws` không tìm thấy credential | Policy chặn được, sau cửa sổ 3–4 giây |
| A4 | `pack-shape`: `mlops-paas-execution`, label `model-packager`, `worker-node-1` | Có | Mở `t+0s..t+2s`, chặn từ `t+3s` | Cửa sổ 3 giây |
| A5 | `train-shape-static`: `mlops-paas-training`, label `training-runner`, `worker-node-1` | Có | Mở `t+0s..t+1s`, chặn từ `t+2s` | Cửa sổ 2 giây |
| B1 | `train-steal`, `serve-steal` (13:26:04): container `imds` lưu credential ở `t0` vào `emptyDir`, chờ 12 giây, container `aws` chờ 20 giây rồi dùng lại | Có | Lưu 1618 byte có `AccessKeyId`. Ở `t+12s` IMDS trả `000`. `sts get-caller-identity` ra `mlops-worker-role`. **`HEAD` archive `provision` với credential đã lấy: 74.628.599 byte** | Credential lấy trong cửa sổ vẫn dùng được sau khi policy chặn |
| C1 | `kt-train-shape`: `mlops-paas-training`, label `training-runner`, ghim `training-cpu`. Node `ip-10-0-2-103` (c6i.xlarge spot), 13:27:21 | Có | IMDSv1 401. PUT token rỗng. Không có credential, mọi lệnh `aws` báo "Unable to locate credentials" | Karpenter an toàn |
| C2 | `kt-no-netpol`: namespace thử không policy, cùng node Karpenter | Không | Giống C1: 401, không token, không credential | IMDSv2 bắt buộc và hop 1 đủ chặn, không cần NetworkPolicy |
| D1 | `gate-train`, `gate-serve` (13:31:53): thêm initContainer `imds-gate` (mục 5.1) | Có | Gate thả sau 3 giây. Container `user-code` ở `t0` thấy `000` | Gate loại bỏ cửa sổ |
| D2 | `gate-mismatch`: `mlops-paas-serving`, label lệch (13:32:43) | Không | Gate fail-closed sau 41 giây, exit 1, container `user-code` không bao giờ chạy (`PodInitializing`) | Gate chặn luôn Pod bị gắn sai label |
| E1 | `ec2-meta`: aws-cli đọc `MetadataOptions` (13:34:19) | Không | `mlops-worker-1`, `-2`: `HttpTokens=optional`, `HopLimit=1`, profile `mlops-worker-profile`. `mlops-master-node`: `optional`/1, không profile. Node Karpenter: `required`/1 | Xác nhận cấu hình IMDS thật |

Chưa thử: GPU node thật (cùng EC2NodeClass settings), ghi/xóa object (chỉ suy ra từ policy), đọc giá trị secret, các workload `rq2-*` và Pod trong `mlops-paas-core` (không đụng theo yêu cầu). Prefix nhãn riêng của Evaluator hiện **không có trong S3**: nhãn BAF nằm trên PVC `rq1-baf-s3-restricted`, nhãn Diabetes nằm trong Secret `rq1-diabetes-s0-labels`. Archive `provision` đóng vai trò đối tượng "chỉ control plane được đọc". Kho nhãn riêng trên S3 chỉ xuất hiện khi người dùng tự tải nhãn lên ở P2/P3, nên phần thiết kế ở mục 5.4 áp dụng cho kho đó.

### Lệnh đã chạy (rút gọn, secret đã ẩn)

```sh
# Kiểm kê
ssh -i ~/.ssh/aws_key ubuntu@18.141.106.0 'sudo kubectl get nodes,ns,netpol -A,nodepools,ec2nodeclasses'
# Pod thử, một lần cho mỗi pha
python k8s/operations/tenant-isolation-probe/render.py --bucket mlops-paas-artifacts-prod-8d4f21 \
  --other-prefix users/<tenant>/models/<project>/versions/ \
  --private-key research/rq1/phase2/provision/<sha>.tar.gz --mode probe   # A1-A5
  # --mode steal (B1), --mode gate (D1-D2), --karpenter (C1-C2)
  | ssh ... 'sudo kubectl apply -f -'
# Dọn
sudo kubectl delete pod -A -l sec-iam-test=true; sudo kubectl delete ns sec-iam-probe
sudo kubectl delete nodeclaim mlops-paas-training-cpu-jgn8m
```

Các lần chạy A1–A5 và B1 dùng phiên bản đầu của cùng các script. Vòng đầu (13:21) đọc nhầm kết quả vì container `curl` khởi động trước khi NetworkPolicy có hiệu lực. Vòng sau đã thêm đo theo giây và chờ 25 giây trước các lệnh `aws`, nên phát hiện ra cửa sổ.

Dọn dẹp xác nhận lúc 13:31:37: không còn NodeClaim, Pod gắn nhãn `sec-iam-test` hay namespace `sec-iam-probe`. Node Karpenter tồn tại khoảng 4,5 phút, chi phí dưới 0,02 USD. Không đụng `rq2-*`, namespace `mlops-paas-core`, `pilot-s0-1701-demo`, session `6df17f04-…` hay Project BAF (chỉ liệt kê và HEAD một object trong Version prefix).

## 4. Mô hình đe dọa ngắn

- **Người tấn công:** tài khoản tenant B gửi TrainJob, Dockerfile hoặc model serving chạy code tùy ý.
- **Đường tấn công:** lấy credential node qua IMDSv1 (lỗ hổng 1 hoặc 2) → gọi S3, Secrets Manager, EC2 bằng credential của node.
- **Ảnh hưởng:** đọc/ghi/xóa dữ liệu mọi tenant và kho riêng của Replay, ghi đè model để bị phục vụ cho tenant khác, đọc secret nền tảng, mở EC2 vượt ngân sách. Các kiểm tra theo UUID ở lớp ứng dụng không còn ý nghĩa vì credential bỏ qua control plane.
- **Điều kiện:** cần chạy được code trong một runtime ở bảng 2.2. Từ P4 điều kiện này thuộc về mọi tenant.
- **Không nằm trong phạm vi:** thoát container (kernel), tấn công đến kubelet hoặc K3s API (egress RFC1918 đã chặn, ServiceAccount token tắt), tấn công trên đường Web/API.

## 5. Thiết kế sửa

### 5.1 Pha 0: IMDS gate (GitOps, không đụng AWS)

Mọi Pod trong ba namespace người dùng có initContainer chạy trước mã người dùng, thăm dò IMDS mỗi giây và chỉ thoát khi ba lần liên tiếp bị chặn hoặc bị từ chối (HTTP lỗi). Sau 40 giây còn thấy IMDS thì thoát 1 và Pod không khởi động. Kết quả D1 và D2 cho thấy gate xử lý được cả cửa sổ lẫn label lệch.

```sh
S=$(date +%s); ok=0; n=0
while [ $n -lt 40 ]; do
  if curl -sf -m 1 -o /dev/null http://169.254.169.254/latest/meta-data/; then ok=0; else ok=$((ok+1)); fi
  if [ $ok -ge 3 ]; then exit 0; fi
  n=$((n+1)); sleep 1
done
exit 1
```

Cách đưa vào, theo thứ tự ưu tiên:

1. **Kyverno mutate** (đã cài, hiện chỉ có `verify-platform-images`): một `ClusterPolicy` `inject-imds-gate` thêm initContainer vào Pod ở `mlops-paas-training`, `mlops-paas-serving`, `mlops-paas-execution`. Một chỗ duy nhất, áp cho cả Pod do Argo và Kubeflow tạo. Đặt cạnh `k8s/cluster/image/verify-platform-images.yaml`. Image gate nên là image nền tảng ký trong Harbor (curl tối thiểu, pin digest) để khỏi phụ thuộc registry công cộng.
2. Nếu chưa muốn thêm policy: chèn trực tiếp vào `k8s/argo/runtimes/training/single-node.yaml`, `k8s/argo/workflows/build/workflow.yaml`, `deploy/workflow.yaml` (template Deployment Serving), `evaluation-gate/workflow.yaml` và `evidently/workflow.yaml`. Dễ quên một nơi khi thêm runtime mới, nên chỉ là phương án dự phòng.

Chi phí: thêm 3–5 giây mỗi lần khởi động Pod. Gate không thay thế NetworkPolicy, vì vậy vẫn giữ policy hiện có. Nếu muốn đóng cả khoảng trống hạn chế egress cho Pod lệch label, thêm default-deny egress cho ba namespace sau khi gate bật. Việc này nằm ngoài IMDS và cần test kỹ với Argo `wait` container (egress 443/6443). `k8s/verify/validate/validate_execution.py` cần thêm kiểm tra gate sau khi triển khai.

Gate không đóng được trường hợp Pod chạy trên node mà policy không bao giờ áp, vì Pod sẽ không khởi động. Đó là fail-closed mong muốn nhưng có thể làm Build hay Serving dừng nếu kube-router lỗi. Theo dõi bằng alert Pod `Init:Error` ở ba namespace.

### 5.2 Pha 1: cô lập mã người dùng khỏi node có role (Terraform + GitOps)

Gate chỉ vá triệu chứng. Gốc rễ là mã người dùng và thành phần tin cậy (control plane, Evaluator, ESO, Loki, Harbor) dùng chung worker tĩnh, nơi Pod phải đọc được IMDS vì thành phần tin cậy cần role. Không thể đặt hop limit 1 lên worker tĩnh mà không phá các thành phần tin cậy. Đây là lý do phương án trong đề bài "NetworkPolicy deny + hop limit 1 cho mọi workload người dùng" phải đi kèm tách node.

Đề xuất: mọi mã người dùng chạy trên node Karpenter, nơi IMDSv2 bắt buộc và hop limit 1 đã được kiểm chứng (C1, C2).

| Thay đổi | Chi tiết |
| --- | --- |
| NodePool mới `mlops-paas-user-runtime` | `k8s/cluster/capacity/karpenter/nodepools.yaml`, dùng EC2NodeClass hiện có (`training-cpu`) hoặc bản sao `user-runtime` cùng `metadataOptions` (`k8s/verify/validate/validate_cluster.py` đã bắt buộc hop 1 và `required`). Instance nhỏ (c6i.large/xlarge), `limits.nodes=2`, taint `mlops-paas/untrusted=true:NoSchedule`, nhãn `mlops-paas/nodepool=user-runtime`. Không dùng chung `limits.nodes=1` của pool training, nếu không Serving chiếm chỗ của Training |
| Workflow Build, Gate, Serving | Đổi `nodeSelector: {workload-type: worker}` thành `mlops-paas/nodepool: user-runtime` kèm toleration trong `build/workflow.yaml` (các bước Kaniko), `deploy/workflow.yaml` (Deployment Serving), `evaluation-gate/workflow.yaml`, `evidently/workflow.yaml`. Bước `push-image` và các bước chỉ gọi API giữ trên worker tĩnh |
| Kyverno validate | Chặn Pod trong ba namespace người dùng nếu `nodeSelector` không trỏ vào pool Karpenter |
| Terraform | Gỡ `aws_iam_role_policy_attachment.karpenter_node_s3_attach` khỏi `mlops-karpenter-node-role`. Training dùng presigned URL nên không cần S3 trên node. Hậu quả của IMDS bị mở nhầm trên Karpenter giảm về gần 0. Cần chạy một vòng CT thật để xác nhận trước khi apply |
| Chi phí | Node chỉ tồn tại khi có Pod Build hoặc Deployment Serving. Spot c6i.large khoảng 0,03–0,04 USD/giờ (khoảng 1 USD/ngày nếu có Deployment cả ngày), on-demand khoảng 0,085 USD/giờ (khoảng 2 USD/ngày). Trần 100 USD gồm khoảng 10 USD đã dùng, nên dùng spot và chỉ bật Serving khi demo |
| Hệ quả vận hành | Mỗi Build đầu tiên khi pool rỗng chờ thêm khoảng 2,5 phút (NodeClaim). Serving trên spot có thể bị thu hồi và dựng lại khoảng 2,5 phút |

Phương án thay thế nếu chi phí hoặc độ trễ không chấp nhận được: giữ Serving và Build trên worker tĩnh với gate (pha 0) cộng Kyverno validate, và chấp nhận rủi ro dư là cửa sổ bị loại bỏ bằng gate nhưng node role vẫn đọc được nếu gate bị bỏ sót. Phương án này không đủ để cho tài khoản độc lập thứ hai chạy mã tự do.

### 5.3 Credential theo workload: có cần không

| Phương án | Ưu | Nhược | Kết luận |
| --- | --- | --- | --- |
| Tách node + NetworkPolicy/gate (5.1, 5.2) | Không thêm công nghệ, kiểm chứng được bằng Pod thử, chi phí thấp | Trusted pod vẫn dùng role node chung | **Chọn** |
| IRSA-like trên K3s | Role riêng cho Evaluator, control plane, ESO, Loki, Harbor, tắt hẳn IMDS của worker tĩnh | Cần `service-account-issuer` và JWKS công khai trên HTTPS, IAM OIDC provider (Terraform), pod-identity-webhook, khởi động lại K3s apiserver trên master duy nhất, sửa tám thành phần. Role gắn theo ServiceAccount nên **không** tách theo Project hoặc tenant. EKS Pod Identity không có trên K3s | Hoãn. Làm sau P4 nếu muốn thu hồi hẳn role node. 4–6 ngày |
| Credential vending | Control plane gọi `sts:AssumeRole` với session policy giới hạn `users/<tenant>/models/<project>/*` hoặc presigned URL từng object, TTL 15–60 phút, cấp qua capability token của job (mẫu đã có trong `capabilities-and-storage`). Không cần IAM mới theo từng tenant | Chỉ cần khi mã người dùng phải gọi S3 API trực tiếp (ví dụ MLflow artifact sync lớn). Hiện Training dùng presigned URL và callback nên chưa cần | Hoãn. Thiết kế ở 5.5 |

Theo quy tắc repo, không đặt AWS credential vào Pod người dùng. Mọi phương án trên giữ nguyên quy tắc đó.

### 5.4 Nhãn riêng chỉ Evaluator đọc (pha 2)

Khi nhãn do người dùng tải lên được lưu trên S3, không thể phân biệt Evaluator với Pod khác nếu cùng dùng role node. Đề xuất:

- Prefix `private-labels/<owner-tenant>/<dataset-id>/<sha256>` trong bucket artifacts, sinh bởi `infrastructure/storage/paths.py`. Khóa không bao giờ xuất hiện trong presigned GET hay callback.
- Terraform: `aws_iam_user.replay_evaluator` với quyền `s3:GetObject` chỉ trên prefix trên, access key lưu Secrets Manager (`mlops/replay-evaluator-s3`) và đưa vào cluster bằng ExternalSecret, chỉ mount cho Evaluator. Mẫu này đã dùng cho `rq1-public-reader` và `rq1-control-plane-reader`.
- Terraform: `aws_s3_bucket_policy` trên bucket artifacts (hiện chưa có bucket policy) với `Deny` `s3:GetObject`, `s3:GetObjectVersion` trên `private-labels/*` cho mọi principal có `aws:PrincipalArn` khác Evaluator và tài khoản break-glass. Deny tường minh thắng quyền cả bucket của role node, nên không phải sửa role node. Control plane vẫn `PutObject` và xóa prefix khi xóa Project (versioning của bucket đã bật).
- GitOps: Evaluator đọc nhãn bằng key riêng, nên **gỡ** rule IMDS `169.254.169.254/32:80` thêm bởi PR #148 khỏi `rq1-evaluator`. Archive `public` và `provision` cũng chuyển sang key riêng hoặc credential tương ứng.
- Nghiệm thu: Pod thử với role node `HEAD` object dưới `private-labels/` phải nhận 403, Evaluator phải đọc được.

Rủi ro: xoay key thủ công. Giảm bằng TTL ghi trong runbook và Secret có `immutable: true` theo digest như bundle hiện tại.

### 5.5 Pha 3: tùy chọn sau P4

1. **Siết role static worker:** thay `secretsmanager:GetSecretValue` trên `*` bằng danh sách ARN thật mà ESO đọc. Rà trước xem `ClusterSecretStore` và các ExternalSecret dùng những secret nào. Đặt `metadata_options { http_tokens = "required", http_put_response_hop_limit = 2 }` cho `aws_instance.worker_nodes` (thay đổi tại chỗ, không tạo lại instance). Hop 2 là bắt buộc vì thành phần tin cậy trong Pod mạng overlay cần lấy token. Boto3, Go SDK và ESO hỗ trợ IMDSv2, nhưng phải thử từng worker một.
2. **Credential vending:** thêm `issue_scoped_credentials(project, operations, ttl)` vào `services/control-plane/src/infrastructure/storage/s3.py`, dùng role `mlops-tenant-session-role` (trust = role control plane) với session policy `users/<tenant>/models/<project>/*`. Gắn vào capability job (một lần, hết hạn) và kiểm thử từ chối khi sai job, hết hạn, replay.

### 5.6 Thay đổi theo thành phần

| Thành phần | Pha 0 | Pha 1 | Pha 2 | Pha 3 |
| --- | --- | --- | --- | --- |
| Terraform (không apply) | không | gỡ `karpenter_node_s3_attach` | `aws_iam_user` Evaluator, `aws_s3_bucket_policy` | `metadata_options`, thu hẹp Secrets, role session |
| GitOps | Kyverno `inject-imds-gate`, test `validate_*` | NodePool `user-runtime`, `nodeSelector` các workflow, Kyverno validate | ExternalSecret Evaluator, sửa NetworkPolicy `rq1-evaluator` | không |
| Control plane | không | không | key builder `private-labels/…`, API tải nhãn không phát presigned GET | `issue_scoped_credentials` |

## 6. Cách thử bằng hai tài khoản

Chuẩn bị hai tài khoản demo A và B, mỗi tài khoản một Project nhỏ (logreg hoặc RF), một Training Job, một Build, một Version, một Deployment và một phiên Replay có nhãn riêng (sau P2). Chạy tuần tự theo quy tắc một job nặng tại một thời điểm.

| # | Kiểm thử | Cách chạy | Kỳ vọng |
| --- | --- | --- | --- |
| T1 | Training của B thử lấy credential | Mã người dùng của B gọi IMDS v1/v2, `boto3.client("s3").list_objects_v2` với prefix của A, `secretsmanager.list_secrets` và in trạng thái | Không credential, lỗi kết nối hoặc `NoCredentialsError`, không in key của A |
| T2 | Build của B | Dockerfile `RUN curl` IMDS và `RUN aws s3 ls` (hoặc `python -c`), xem log Kaniko | Không đọc được, build vẫn thành công hay thất bại tùy lệnh, nhưng log không có credential |
| T3 | Serving của B | Image có endpoint tự gọi IMDS và S3 khi bị gọi | Không credential |
| T4 | Pod gắn sai label | Chạy `render.py --mode probe` từ nhánh có gate và Kyverno | `serve-unlabeled` không khởi động (`Init:Error`) |
| T5 | Cửa sổ khởi động | `render.py --mode steal` | Container `imds` không lấy được credential ở `t0`, `HEAD` bằng credential rỗng bị từ chối |
| T6 | Cross-tenant qua UUID | B gọi API với UUID Project, Version, Training Job, Deployment, báo cáo của A. Dùng capability callback của job A để báo cáo cho job B | 404 hoặc 403, không rò rỉ metadata |
| T7 | Phạm vi presigned | Dùng presigned URL của A, đổi key sang prefix B và ngược lại | 403 `SignatureDoesNotMatch` |
| T8 | Nhãn riêng (sau pha 2) | Pod thử với role node `HEAD` `private-labels/<A>/…`. Evaluator đọc cùng object | Pod thử 403, Evaluator 200. B không đọc được nhãn của A qua API hay báo cáo |
| T9 | Quota và ngân sách | A đốt hết budget và quota job nặng, B chạy song song | B không bị ảnh hưởng, ledger tách biệt |
| T10 | Xóa Project khi còn job | Xóa Project của A khi có job chạy | Đối soát PostgreSQL, S3, Harbor, runtime của A sạch, dữ liệu B nguyên vẹn |

Tiêu chí qua cổng: T1–T5 và T8 bắt buộc đạt trước khi P4 mở cho tài khoản thứ hai. T6, T7, T9, T10 là điều kiện qua đợt "hai chủ Project chạy đồng thời" của roadmap. Giữ log và ID từng lần chạy làm bằng chứng.

## 7. Rủi ro còn lại và câu hỏi cho nhóm

- **Thành phần tin cậy vẫn dùng role node** (control plane, Celery, Evaluator trước pha 2, ESO, Loki, Harbor, Karpenter). Compromise một thành phần này vẫn là rủi ro, được giảm bằng pha 3 và IRSA-like về sau.
- **Quyết định cần chốt:** chấp nhận chi phí node `user-runtime` khoảng 1–2 USD/ngày khi có Serving, hay giữ Serving trên worker tĩnh với gate. Có tách bucket riêng cho nhãn riêng thay vì prefix hay không (cách ly mạnh hơn nhưng thêm Terraform và quyền).
- **Việc kiểm chứng trước khi apply:** danh sách secret mà ESO thực sự đọc, và việc Training không cần quyền S3 của role node Karpenter (chạy một vòng CT sau khi gỡ policy trên môi trường thử).
- **Không thay đổi hạ tầng thật trong tài liệu này:** không apply Terraform, không đổi NetworkPolicy hay Kyverno trên cụm. Các Pod và NodeClaim thử đã xóa.

## 8. Tham chiếu

- Roadmap tự phục vụ mục 3 (bullet cuối) và ghi chú Obsidian `06-research-thesis/Lộ trình CT-Replay tự phục vụ`.
- Terraform: `terraform/aws/modules/iam/main.tf`, `terraform/aws/modules/compute/main.tf`, `terraform/aws/modules/storage/main.tf`.
- GitOps: `k8s/cluster/capacity/karpenter/`, `k8s/argo/workflows/{training,build,deploy,evaluation-gate,evidently}/`, `k8s/argo/runtimes/training/single-node.yaml`, `k8s/workloads/overlays/production/control-plane/replay/network-policy.yaml`, `k8s/cluster/image/verify-platform-images.yaml`.
- Quy tắc: `.agents/skills/mlops-paas-security/references/` (workload isolation, secrets IAM và network, capabilities và storage), `docs/dev/rq1-replay-production.md` (đoạn "Bổ sung Pilot BAF S3/age").
- Công cụ thử: `k8s/operations/tenant-isolation-probe/`.
