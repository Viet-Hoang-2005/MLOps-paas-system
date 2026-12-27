# Hướng dẫn Thực nghiệm & Đối chiếu KLTN (RQ1 & RQ2)

Tài liệu này tổng hợp các quy trình thực nghiệm, giao thức đo và API báo cáo của hai câu hỏi nghiên cứu **RQ1** và **RQ2** (gộp từ `rq1-rq2-demo-roadmap.md`, `rq1-rq2-preflight.md`, `rq1-ct-configuration.md`, `rq1-pilot-production.md`, `rq1-replay-api.md`, `rq1-replay-input.md`, `rq1-replay-production.md`, `rq1-web-experiments-api.md`).

> **Lưu ý trạng thái sau Đợt R5:** Trên K3s Production hiện nay, luồng CT & Replay đã chuyển sang **thuần self-service** (đọc từ PostgreSQL và S3 theo Project, đã gỡ `CT_CONFIGURATION_CATALOG`, `RQ1_REPLAY_CATALOG` và các mount bundle tĩnh). Phần cấu hình catalog tĩnh & `docker-compose.rq1-replay.yml` dưới đây chỉ giữ ở môi trường local/nghiên cứu để **đối chiếu và tái lập số liệu KLTN**.

---

## 1. Giao thức đo RQ1 & RQ2 (`replay/demo-protocol-v2.json`)

### 1.1. Quy ước RQ1 (Hiệu quả phát hiện & phục hồi chất lượng)
- **Hai mô hình chuẩn:**
  | Model | Window | `delta_harm` | `delta_keep` | Chỉ số chính |
  | --- | ---: | ---: | ---: | --- |
  | `BAF-MLP` | 8.192 | `0,02` | `0,005` | Average Precision (AP) |
  | `Diabetes-Logreg` | 512 | `0,06` | `0,02` | Balanced Accuracy (BA) |
- **Chính sách so sánh:** `B0` (không retrain), `B1` (drift), `B2` (CBPE), `B2-ATC`, `B3` (audit định kỳ), `B4` (kiểm chứng hai vòng đề xuất + 4 biến thể ablation `no-audit`, `one-round`, `quota-half`, `quota-one-half`), `B5` (Oracle).
- **Kịch bản & Seed:** 6 kịch bản `S0–S5`, 3 seed ghép cặp `2101`, `2102`, `2103` (Pilot dùng seed `1701`).
- **Onset & Recovery:** Onset là đầu đoạn liên tiếp có sai số vượt mức tham chiếu quá `delta_harm`; xác nhận phục hồi ở cuối cửa sổ đầy đủ thứ hai liên tiếp của cùng Version có chênh lệch sai số `≤ delta_keep`.
- **Kết quả chính thức:** Xem chú thích chi tiết và biểu đồ/bảng tại [pictures/charts/README.md](../../pictures/charts/README.md) và [pictures/tables/README.md](../../pictures/tables/README.md).

### 1.2. Quy ước RQ2 (Độ bền vận hành & Tính đúng đắn bất biến)
- **5 nhóm lỗi (19 biến thể, 260 lượt chính thức + 19 lượt làm nóng):**
  - Nhóm 1–3 (20 lượt/biến thể): Trùng request & tranh quota; Worker gián đoạn trên K3s; Callback (mất/trễ/trùng/đảo thứ tự).
  - Nhóm 4–5 (5 lượt/biến thể): Timeout Training/Build/Gate & lỗi artifact; Gate từ chối, đổi Champion thủ công & Candidate unhealthy sau Cutover.
- **4 mốc UTC:** `injected_at` → `detected_at` → `restored_at` → `recovered_at`. Thời gian phục hồi chuẩn đo `recovered_at - restored_at`; tính trung vị và p95 theo hạng gần nhất (`ceil(0,95 × N)`).
- **Mục tiêu bất biến:** 0 vi phạm ngân sách, 0 job logic hoặc Deployment trùng, 0 lần chuyển sai Champion (kết quả `rq2-d5-r2`: **260/260 đạt**, **0 vi phạm** trên **1.740 lần kiểm tra**).

---

## 2. Preflight & Kiểm kê đầu vào (`replay.demo`)

Chạy từ gốc repo bằng Python 3.12 trước các đợt đối chiếu hoặc tổng duyệt:

```powershell
$run = "research/rq1-locked/demo-preflight/" + (Get-Date -Format "yyyyMMdd-HHmmss")
python -m replay.demo validate
python -m replay.demo inventory --data-root research/rq1-locked --output $run
python -m replay.demo infrastructure --ssh-host ubuntu@18.141.106.0 --ssh-key "$HOME/.ssh/aws_key" --region ap-southeast-1 --output $run
python -m replay.demo report --input $run
python -m replay.demo verify --manifest "$run/manifest.json"
```

- Đối chiếu độc lập 2 thành viên: chạy `python -m replay.demo verify --manifest "$run/manifest.json" --expected-sha256 <SHA> --data-root research/rq1-locked --reviewer <id>` rồi xác minh `--require-two-reviews`.

---

## 3. Chạy Ma trận, Candidate ngoại tuyến & Nhập báo cáo RQ1 (Schema v2)

### 3.1. Chạy ma trận & tổng hợp báo cáo chính thức
```powershell
python -m replay.rq1 prepare ...
python -m replay.rq1 run ...
python -m replay.rq1 summarize --official ...
```
- Bản `v2` (`summary.json`) chứa `version: 2`, `cells`, `paired`, `subgroups` (Fairlearn cho Diabetes: `age`, `gender`, `medical_specialty`), `ablations` (BAF), và tùy chọn `candidates`.

### 3.2. Chấm Candidate ngoại tuyến (trên S2, S3, S5)
```powershell
python -m replay.rq1.candidate "$matrix/summary" research/rq1-locked/with-diabetes "$matrix/diabetes-logreg/run-index.json" "$matrix/public" "$matrix/restricted" --snapshot $diabetesSnapshot --champion "$champions/diabetes-logreg"
python -m replay.rq1.candidate data/with-diabetes data/with-both "$matrix/baf-mlp/run-index.json" "$matrix/public" "$matrix/restricted" --snapshot $bafSnapshot --champion "$champions/baf-mlp"
```
- Hỗ trợ thêm `--executed <file.json>` để gắn số liệu thực thi thật từ một `ct_run_id`.

### 3.3. Nhập báo cáo Benchmark vào Web Experiments
```sh
python manage.py import_benchmark /reports/summary --pythonpath /opt/rq1 \
  --run-index /reports/baf-mlp/run-index.json \
  --run-index /reports/diabetes-logreg/run-index.json \
  --source-kind benchmark --owner "$OWNER_UUID" --name "RQ1 benchmark" --checksum "$SUMMARY_SHA256"
```
- Yêu cầu quyền `experiments.view_benchmarkreport` để xem tại `/dashboard/experiments` (`GET /api/experiments/benchmarks/`, `<id>/results/`, `<id>/cells/<cell_id>/`).
- Nhập lại cùng chủ sở hữu và `SHA-256` trả về đúng bản ghi cũ (idempotent).

---

## 4. Tái lập Replay RQ1 bằng Catalog tĩnh trên Docker Local (Legacy)

Chỉ dùng khi cần đối chiếu đúng bundle RQ1 đã khóa của KLTN:
1. Chuẩn bị bundle tại thư mục local và chạy Compose kèm overlay `docker-compose.rq1-replay.yml` (khai báo `CT_CONFIGURATION_CATALOG`, `RQ1_REPLAY_CATALOG`, `RQ1_REPLAY_EVALUATOR_URL`, `RQ1_REPLAY_EVALUATOR_KEY` và mount bundle cho Evaluator).
2. Cấp quyền demo cho tài khoản local nếu cần: `python manage.py grant_demo_research_access ...`.
3. Tạo/chạy Replay qua `/api/experiments/replays/` với chế độ `step` hoặc `continuous`, kiểm tra `Pause`, `Resume`, `Stop` và đối chiếu `PredictionRecord` / `LabelBudget`.

---

## 5. Xem & Điều phối RQ2 trên Web

- **Trang chỉ đọc (`/dashboard/experiments/resilience`):** Hiển thị danh sách các đợt kiểm thử độ bền đã nhập, chi tiết từng biến thể, timeline 4 mốc, probe, bảng kiểm tra bất biến, trung vị/p95 và liên kết Grafana.
- **Bảng Operator RQ2 (Đợt R4):** Chỉ hiển thị trên `/dashboard/experiments/resilience` cho tài khoản có quyền `experiments.run_resilience` **khi và chỉ khi** `RQ2_OPERATOR_WEB_ENABLED=true` (tắt trên Production để bảo vệ cụm thật).
