# Đợt 0 — Kiểm tra đầu vào và nghiệm thu RQ1/RQ2

Dùng cùng [roadmap demo](rq1-rq2-demo-roadmap.md), [giao thức v2](../../replay/demo-protocol-v2.json), [Pilot lock](../../replay/pilot-config.lock.json) và [thiết kế RQ1](../../replay/rq1-design-v1.json). V2 ghi nhận quyết định ngân sách và quota ngày 14/12/2026. Quy tắc đo giữ nguyên. Để xác minh manifest đã khóa theo v1, thêm `--protocol-version 1` trước lệnh `verify`.

## 1. Phân quyền và nguồn

Hai thành viên chạy từ gốc repo, cùng revision và cùng byte của các file recipe, kể cả xuống dòng. Dùng Python 3.12 trong [môi trường Replay](../../replay/README.md). Bản kiểm kê đầy đủ dành cho người được phép đọc dữ liệu gốc. Không gửi bundle nhãn qua Git, không mount snapshot gốc vào API hoặc worker. Nếu người thứ hai thiếu quyền, giữ nghiệm thu ở trạng thái chờ.

| Đường dẫn tương đối trong `data/` | Người giữ và quyền cần có | Kiểm tra |
| --- | --- | --- |
| `pilot-1.3/custodian/{baf,diabetes}/<snapshot_id>/` | Người giữ dữ liệu | Manifest, payload, năm partition automation, kích thước |
| `pilot-1.3/champions/<model>/` | Người giữ model và người kiểm tra | Model, calibration, mapping, config, schema, nguồn train, Transformer BAF |
| `pilot-1.3/v2/{pilot,benchmark}/<model>/` | Người giữ dữ liệu | Hash, số dòng, membership, giao mẫu và bệnh nhân Diabetes |
| `pilot-1.3/v2/verified-reports/` | Người giữ dữ liệu | Tái tính Pilot lock từ hai báo cáo |
| `rq1-2a-final/pilot-public/` | Người chuẩn bị Replay | Index, manifest, window, ID mẫu, schema |
| `rq1-2a-final/pilot-private/` | Người giữ nhãn và Evaluator | Digest liên kết với public, nhãn nhị phân đúng thứ tự |
| `rq1-2a-final/{results-baf-b4,results-diabetes}/` | Người tổng hợp | Hai run index của báo cáo Pilot, kết quả gốc và timing nếu có |
| `rq1-2a-final/pilot-summary/` | Người tổng hợp | Dựng lại và so byte summary.json, cells.csv, paired.csv |

Recipe nằm tại `models/<model>/training/`. Kiểm tra SHA-256 của train.py, config.json, feature_schema.json, requirements.txt theo [CT Configuration](rq1-ct-configuration.md). Chủ sở hữu Project thật và UUID được bổ sung ở Đợt 1. Dành ba Project private `rq1-diabetes-logreg`, `rq1-baf-mlp`, `rq2-resilience` cho một tài khoản demo.

## 2. Chạy kiểm tra

Dùng Git, OpenSSH với host key đã xác minh hoặc kubeconfig tin cậy, AWS CLI với quyền đọc quota và curl để đọc metadata Harbor. SSH cần quyền chạy `sudo -n k3s kubectl`. Lệnh đọc tài nguyên Kubernetes và chạy một đoạn Python cố định trong một Pod API để kiểm tra cờ cấu hình cùng truy vấn SELECT trên django_migrations. Chỉ ghi trạng thái hiện diện của thông tin nhạy cảm.

```powershell
$run = "data/demo-preflight/" + (Get-Date -Format "yyyyMMdd-HHmmss")
python -m replay.demo validate
python -m replay.demo inventory --data-root data --output $run
python -m replay.demo infrastructure --ssh-host ubuntu@18.141.106.0 --ssh-key "$HOME/.ssh/aws_key" --region ap-southeast-1 --output $run
python -m replay.demo report --input $run
python -m replay.demo verify --manifest "$run/manifest.json"
```

Nếu địa chỉ Master thay đổi, thay IP tương ứng. Có thể thay cặp tham số SSH bằng `--kubeconfig "$HOME/.kube/config"` sau khi xác minh context. Mỗi lượt dùng một thư mục mới. Chạy lại sau mỗi lần promote. Mã thoát 0 cho biết đạt mục tiêu của lệnh, 1 cho kiểm tra không đạt và 2 cho lỗi sử dụng hoặc I/O của CLI. Khi inventory hoặc infrastructure trả 1 nhưng đã ghi JSON, tiếp tục chạy report để xem chi tiết.

- `inventory.json` và `infrastructure.json` giữ từng kết quả, người chạy, môi trường, Git SHA, dirty flag, UTC, model và seed.
- `manifest.json` liên kết hai bằng chứng với giao thức. `sha256` là hash JSON chuẩn hóa bỏ trường sha256 ở cấp ngoài. `input_sha256` chỉ gồm giao thức và nội dung kiểm kê, độc lập người chạy, thời điểm và số liệu động K3s.
- `report.md` là bản đọc nhanh. Khi có khác biệt, kiểm tra JSON đã niêm phong. Lưu cả thư mục qua kênh nội bộ. Thư mục này được Git bỏ qua.

| Trạng thái | Xử lý |
| --- | --- |
| PASS | Đã xác minh phạm vi được nêu |
| WARN | Đánh giá hạn chế, chẳng hạn quota GPU bằng 0 |
| FAIL | Dừng phần phụ thuộc, đối chiếu dữ liệu gốc và lineage |
| MISSING | Xác định nguồn hoặc cấu hình chưa được cấp |
| UNVERIFIED | Kiểm tra quyền đọc bằng tài khoản chạy thực tế hoặc bổ sung bằng chứng còn thiếu |
| BLOCKED | Giữ lý do qualification của variant, không hạ ngưỡng để chạy |

Mã 0 của report đòi hỏi summary, đầu vào S0 hai model và hạ tầng lõi. Đọc riêng từng cờ. `pilot_import_ready` chỉ kiểm tra file nguồn, chưa thử nhập DB. `k3s_core_ready` kiểm tra trạng thái và cấu hình queue, chưa thử gửi task, cấp CPU node hay đọc catalog trên mọi replica. Digest workflow lấy từ registry theo tag nếu chưa pin. Cần kiểm tra lại digest Pod khi workflow chạy.

Đợt 0 giữ `replay_runtime_ready` và `rq1_matrix_ready` ở false đến khi có bằng chứng E2E và kiểm kê chính thức ở Đợt 2 và 4A. Ngân sách AWS được duyệt tối đa **100 USD**. Ghi chi phí ước tính của lượt tiếp theo và chi phí đã dùng trước khi bắt đầu lượt đó. Chỉ chạy một job nặng đồng thời. `paid_execution_allowed` vẫn là false khi thiếu xác nhận vận hành cho phạm vi thực nghiệm. Đây là trạng thái báo cáo preflight. AWS và runner cần có cơ chế kiểm soát riêng.

| EC2 quota tại ap-southeast-1 | Mã | vCPU |
| --- | --- | ---: |
| Standard On-Demand | L-1216C47A | 32 |
| Standard Spot | L-34B43A08 | 32 |
| G/VT On-Demand | L-DB2E81BA | 0 |
| G/VT Spot | L-3819A6DF | 0 |

Quota Standard áp dụng theo từng loại capacity trong Region. Kiểm tra số vCPU đang dùng trước khi chọn instance. Khi có Project và workload Diabetes, chạy một lượt CPU để đo cấp node. Ghi UTC từ lúc workload không thể lập lịch vì thiếu node đến khi node mới Ready, rồi ghi thêm thời điểm Pod bắt đầu chạy và node được thu hồi. Nếu scheduler dùng lại node sẵn có, đánh dấu lượt đó là warm start. Dự phòng BAF trên CPU `c6i.2xlarge` hoặc `c6i.4xlarge`. Dọn workload sau mỗi lượt và kiểm kê tài nguyên cuối ngày.

## 3. Đối chiếu độc lập

1. A chia sẻ ba file JSON và digest manifest qua kênh đã xác nhận. B đối chiếu revision, dirty flag, danh sách image, quyền và các mục còn thiếu. Khi dirty, cần đối chiếu thêm nội dung thay đổi hoặc chạy lại trên revision sạch trước khi công bố.
2. Mỗi người tự chạy lệnh dưới với định danh của mình trên bản dữ liệu được cấp. Đối chiếu episode `diabetes-logreg/1701/S0/base` với public index, manifest và private public_sha256. Xem [hướng dẫn tái lập S0](rq1-replay-input.md) để chuẩn bị lại ở thư mục riêng nếu cần, không ghi đè nguồn.
3. Gom hai file review vào cùng thư mục reviews cạnh manifest. Xác nhận người gửi qua kênh nội bộ. CLI đếm định danh khác nhau, không xác thực danh tính hoặc thay thế chữ ký số.

```powershell
$sha = Read-Host "SHA-256 đã đối chiếu"
$reviewer = Read-Host "Định danh thành viên"
python -m replay.demo verify --manifest "$run/manifest.json" --expected-sha256 $sha --data-root data --reviewer $reviewer
python -m replay.demo verify --manifest "$run/manifest.json" --expected-sha256 $sha --require-two-reviews
```

Không có `--data-root`, verify chỉ xác minh bằng chứng đã lưu. Mỗi review gắn với đúng digest, kết quả và UTC. Khi đổi dữ liệu hoặc giao thức, tạo lượt kiểm kê mới và duyệt lại. Không tự ký thay thành viên khác.

## 4. Giao thức RQ1

Áp dụng cùng reference của Champion ban đầu cho B0–B5. Dùng Ground Truth ở Evaluator. Onset là đầu đoạn liên tiếp có error cửa sổ trừ error reference lớn hơn delta_harm. Giữ nguyên detection và quota của Replay.

| Model | Window | delta_harm | delta_keep | Chỉ số chính |
| --- | ---: | ---: | ---: | --- |
| BAF-MLP | 8192 | 0,02 | 0,005 | Average Precision |
| Diabetes-Logreg | 512 | 0,06 | 0,02 | Balanced Accuracy |

Xác nhận phục hồi ở cuối cửa sổ đầy đủ thứ hai liên tiếp của cùng Version có chênh lệch error ≤ delta_keep. Đổi Version, cửa sổ trộn Version, thiếu prediction hoặc nhãn, cửa sổ thiếu dòng đều ngắt chuỗi. Sau promote chỉ chấm prediction mới trên dữ liệu tương lai. Ghi riêng số cửa sổ, thời gian Replay và wall time. Đóng đoạn ở onset kế tiếp hoặc cuối episode.

Phân loại recovered_after_update, self_recovered, not_recovered, censored khi thiếu thời gian, insufficient_data khi thiếu dữ liệu và not_measured khi chưa đo. Giữ thời gian chưa xác định là null. Hàm ví dụ trong protocol.py nhận từng khoảng sau onset. Chấm Candidate thật và hiển thị thuộc Đợt 4A. Pilot 1701 không thay thế benchmark 2101–2103.

## 5. Giao thức RQ2

Dùng [danh mục biến thể](../../replay/demo-protocol-v2.json). Mỗi biến thể có một lượt làm nóng, sau đó 20 lượt nhóm 1–3 hoặc 5 lượt nhóm 4–5. Có 19 biến thể, 260 lượt chính thức và 19 lượt làm nóng. Các ca chỉ kiểm tra bất biến báo độ trễ xử lý riêng.

| Nhóm | Khi kết thúc tác động | Dấu hiệu tiếp tục |
| --- | --- | --- |
| 1 | Burst quota kết thúc | Request hợp lệ tiếp theo được xử lý, ledger chính xác |
| 2 | Worker thay thế Ready | Cùng run nhận lại công việc và tiến bước |
| 3 | Kết thúc chặn hoặc giữ callback | Reconciler hoặc callback hợp lệ đưa run tiến bước đúng một lần |
| 4 | Gỡ tác động timeout hoặc khôi phục object thử | Retry hợp lệ hoặc kết thúc có kiểm soát |
| 5 | Gỡ điều kiện Candidate unhealthy | Xác nhận rollback hoặc trạng thái cuối đúng, probe đúng Champion |

Ghi UTC tại injected_at, detected_at, restored_at và recovered_at. Đo detection từ injected đến detected, tác động tổng từ injected đến recovered, thời gian phục hồi từ restored đến recovered. Đo gián đoạn predict bằng probe mỗi giây, timeout 3 giây, quan sát 30 giây trước và sau. Nhóm 1–3 chờ tối đa 600 giây sau restored, tổng 900 giây. Nhóm 4–5 lần lượt 1800 và 3600 giây. Giữ nguyên timeout nội bộ của CT.

Tách số lượt dự kiến, hợp lệ, timeout, thiếu mốc và thất bại. Tính median và p95 từng biến thể từ mẫu hợp lệ, p95 lấy thứ hạng ceil(0,95 × N), với 5 mẫu là giá trị lớn nhất. Không quy timeout thành 0. Dừng lượt kế tiếp nếu sai phạm vi, vượt ngân sách, trùng job hoặc Deployment, sai Champion, gián đoạn ngoài dự kiến, thiếu truy vết hoặc không xác nhận được cleanup. Ghi nguyên nhân và duyệt revision mới trước khi đổi giao thức. Chưa kích hoạt thử lỗi trong Đợt 0.
