# Benchmark Results và Candidate RQ1

## Đọc báo cáo

Các endpoint GET dưới `/api/experiments/benchmarks/` yêu cầu đăng nhập và quyền
`experiments.view_benchmarkreport`. Chỉ chủ báo cáo xem được. Thiếu quyền trả
403, sai chủ hoặc sai cặp báo cáo và ô trả 404.

- `/` trả danh sách metadata. `version` là lần nhập theo tên, `schema_version`
  là định dạng dữ liệu. Cùng chủ và SHA-256 chỉ tạo một bản.
- `<report_id>/results/` trả `benchmark`, `cells`, `blocked`, `paired`, `filters`.
  Lọc theo `model`, `scenario`, `variant`, `seed`, `policy`, `ablation`
  (`none` cho bản đầy đủ). Mỗi khóa chỉ xuất hiện một lần.
- `<report_id>/cells/<cell_id>/` trả `cell`, `timeline` của Champion ban đầu
  và `ct_run_url` khi run còn khớp chủ, Project đang hoạt động, episode, seed và policy.
  `real_pipeline` yêu cầu liên kết CT hợp lệ cho mọi ô hoàn tất. Candidate chạy
  ngoại tuyến dùng nguồn báo cáo `pilot` hoặc `benchmark`.

V1 giữ nguyên schema của Pilot. V2 bổ sung dữ liệu vào JSON của ô và các dòng
so sánh đã có. Không cần migration. Các ô v2 có `source`, `candidate` (có thể
null), `subgroups`. Nguồn `simulated`, `pilot`, `benchmark` và
`READY_FOR_RETRAIN` chưa chứng minh có cập nhật. Chỉ `offline_candidate`
và `executed` có số đo phục hồi. Các cột Replay gốc vẫn mô tả nhánh đối chứng.
Tab Policies hiển thị số lần huấn luyện và thay phiên bản của nhánh Candidate
nếu có bằng chứng. Tab Gate và phục hồi tách các ô chưa đo.

## Chạy so sánh tại máy nghiên cứu

Từ gốc repo với Python 3.12 và requirements của hai trainer, bắt đầu bằng
summary đã kiểm tra cùng run-index và các bundle tách biệt. Dùng thư mục
đích mới cho mỗi bước. Có thể lọc thêm `--scenario S3 --policy B4`.

```powershell
python -m replay.rq1.candidate "$matrix/summary" data/with-diabetes "$matrix/diabetes-logreg/run-index.json" "$matrix/public" "$matrix/restricted" --snapshot $diabetesSnapshot --champion "$champions/diabetes-logreg"
python -m replay.rq1.candidate data/with-diabetes data/with-both "$matrix/baf-mlp/run-index.json" "$matrix/public" "$matrix/restricted" --snapshot $bafSnapshot --champion "$champions/baf-mlp"
```

Runner chọn ô B1–B5 đã đạt `READY_FOR_RETRAIN` trên S2, S3, S5, gồm biến
thể B4 của BAF. Trigger thiếu nhãn vẫn giữ nguyên. Runner phát lại quyết định
từ drift đã ghi và đối chiếu ledger, yêu cầu nhãn, kết quả Evaluator và
manifest. Snapshot phải trùng Pilot lock. Chỉ nối nhãn Train được cấp đúng
hạn vào Initial Train. Trainer dùng nguyên Validation, Calibration, Reference.
Gate so hai model trên cùng tập Gate được cấp và Historical Holdout theo
`pilot-config.lock.json`. Chạy cục bộ xem train, verdict và promote khi PASS
là các bước đồng thời tại tick đủ nhãn. Không suy ra thời gian thực từ CPU.

Sau promote, chỉ chấm mẫu tương lai bằng phiên bản mới với ngưỡng đã hiệu
chuẩn. Evaluator riêng đọc Ground Truth và trả error tổng hợp theo cửa sổ.
Không phát hành file nhãn, prediction từng mẫu hay thư mục tạm huấn luyện.
Số liệu sử dụng reference của Champion gốc và `demo-protocol-v2.json` (quy
tắc RQ1 như v1). Onset là đầu đoạn có error tăng trên `delta_harm`. Đóng
đoạn trước onset kế tiếp hoặc cuối episode. Phục hồi ở cuối cửa sổ đầy đủ
thứ hai liên tiếp cùng phiên bản có mức tăng không quá `delta_keep`. Cửa sổ
trộn phiên bản, thiếu prediction, thiếu dữ liệu hoặc không đầy đủ ngắt chuỗi.

### Dữ liệu đã thực thi

Thay hai tham số snapshot và Champion bằng `--executed <file.json>` cho một
run đã liên kết bằng `ct_run_id` trong result. File chỉ dùng tại máy nghiên cứu.
Các khóa bắt buộc gồm `source` bằng `executed`, `ct_run_id`, `manifest_sha256`,
`version` của Candidate, `threshold`, `train_tick`, `verdict_tick`, `promote_tick`
(null nếu giữ Champion), `gate`, `wall_times`, `predictions`. Tick dùng cùng
đồng hồ Replay. Gate có `status` bằng `scored`, hai object `gate` và
`historical_holdout`, mỗi object có `champion`, `candidate` gồm bốn số
`primary`, `recall`, `fnr`, `brier`. `wall_times` là mảng rỗng hoặc một cặp
`started_at`, `ended_at` ISO 8601 UTC cho từng cửa sổ theo thứ tự.
`predictions` ánh xạ sample ID tương lai sang `{version, probability}`, để
trống khi không promote. Runner bỏ ánh xạ này trước khi ghi summary.

## Niêm phong và nhập v2

SHA-256 ngoài file tính trên **byte gốc** của `summary.json`. Dùng
`canonical_json` của repo khi xuất. Giữ nguyên `cells.csv`, `paired.csv`,
run-index, result và timing v1. Ngoài `version: 2`, `cells`, `paired` cần hai
mảng `subgroups`, `ablations` (cho phép rỗng), tùy chọn `candidates`.

- Mỗi Candidate ghép theo `episode, policy, ablation, manifest_sha256`. Runner
  ghi nguồn, mốc đo UTC, phiên bản, ngưỡng, ba tick, Gate, reference error,
  thời gian cửa sổ và `future` gồm ordinal và error. Importer tính lại
  `summary` rồi kiểm tra với bản niêm phong. DTO trả `source, version,
  measured_at, future, steps, metric, delta, verdict, reason, recovery`.
  Delta là Candidate trừ Champion, Average Precision cho BAF và Balanced
  Accuracy cho Diabetes. `gate_rates` trong results nhóm theo model và nguồn
  sau lọc, gồm `total, failed, rejection_rate, reasons`. Chỉ tính Gate đã chấm.
- `recovery` gồm `degraded, recovered, censored_at_end, segments`. Mỗi đoạn
  có `onset, recovery, status, windows, replay_seconds, wall_seconds`.
  `windows` là chênh lệch ordinal. Hai thời lượng tính từ đầu cửa sổ onset
  đến cuối cửa sổ xác nhận. `evaluation_wall_seconds` riêng của Replay.
  Trạng thái gồm `recovered_after_update`, `self_recovered`, `not_recovered`,
  `censored`, `insufficient_data`. Không có Candidate tương ứng với chưa đo.
  Giá trị chưa biết giữ null.
- Subgroup ghép theo `episode, policy, ablation`, có `source, attribute,
  group, n, metric, champion, candidate, status, small_n_threshold,
  threshold_source`. B0 mang số liệu Champion chung. Các thuộc tính gồm
  `age, gender, medical_specialty`. Trạng thái gồm `ok, missing_group,
  insufficient_data`. Chỉ đánh dấu nhóm nhỏ khi n dưới ngưỡng có nguồn.
- Ablation có `model, scenario, variant, ablation, source, metric, paired_seeds,
  full, ablated, difference, status`. Hiệu bằng trung bình B4 đầy đủ trừ
  trung bình biến thể trên các seed ghép. Khi thiếu cặp, danh sách seed rỗng,
  ba số null và trạng thái `unavailable`. Các trạng thái còn lại là `partial`
  và `ok`. Results chỉ trả các dòng niêm phong ở cấp toàn báo cáo khi không
  lọc seed. Bảng paired v1 vẫn cho phép xem từng seed.

Chạy trong môi trường import tin cậy đã có Replay và Control Plane, với
thư mục summary và hai cây kết quả đã được cấp riêng. Không cần bundle
restricted, snapshot hay model. Lệnh dưới dùng đường dẫn tuyệt đối.

```sh
python manage.py import_benchmark /reports/summary --pythonpath /opt/rq1 \
  --run-index /reports/baf-mlp/run-index.json --run-index /reports/diabetes-logreg/run-index.json \
  --source-kind benchmark --owner "$OWNER_UUID" --name "RQ1 benchmark" --checksum "$SUMMARY_SHA256"
```

Kiểm tra quyền, checksum, số ô hoàn tất và BLOCKED, cặp, lý do Gate và một ô
mỗi model qua API. Job Pilot hiện giới hạn 64 MiB dữ liệu giải nén. Ma trận
đầy đủ vượt mức này. Cần chuẩn bị các cây kết quả trực tiếp cho lệnh trên.

## Xuất báo cáo benchmark chính thức

`python -m replay.rq1 summarize --official` xuất JSON canonical, UTF-8. SHA-256 ngoài tệp bao phủ chính xác các byte của `summary.json`, gồm cả hai bảng mới. Chỉ truyền báo cáo đã xác minh và các run index cùng bộ cho `import_benchmark`. Không gửi đường dẫn hay nhãn qua HTTP.

| Schema | Trường cấp cao |
| --- | --- |
| v1 | `version: 1`, `cells: Cell[]`, `paired: Pair[]` |
| v2 | `version: 2`, `cells: Cell[]`, `paired: Pair[]`, `subgroups: Subgroup[]`, `ablations: Ablation[]`, tùy chọn `candidates` do nhánh recovery cung cấp |

Hai mảng bổ sung bắt buộc ở v2, có thể rỗng. Các hàng `Cell`, `Pair`, CSV tương ứng, run index và result giữ hợp đồng v1. Không có `candidates` trong lần chạy offline này. Lệnh không kèm `--official` tạo bản v1 cho importer cũ từ cùng run index.

```ts
type Source = "benchmark" | "pilot" | "simulated"
type Subgroup = {
  episode: string
  policy: string
  ablation: string | null
  source: Source
  attribute: "age" | "gender" | "medical_specialty"
  group: string
  n: number
  metric: "balanced_accuracy" | "recall" | "false_negative_rate" | "false_positive_rate" | "selection_rate"
  champion: number | null
  candidate: number | null
  status: "ok" | "missing_group" | "insufficient_data"
  small_n_threshold: number | null
  threshold_source: string | null
}
type Ablation = {
  model: "baf-mlp"
  scenario: string
  variant: string
  ablation: "no-audit" | "one-round" | "quota-half" | "quota-one-half"
  source: Source
  metric: "detection_rate" | "false_trigger_rate" | "missed_degradation_rate"
    | "cbpe_mae" | "atc_mae" | "verify_opened" | "train_opened" | "gate_opened"
    | "primary" | "triggers" | "ready_for_retrain"
  paired_seeds: number[]
  full: number | null
  ablated: number | null
  difference: number | null
  status: "ok" | "partial" | "unavailable"
}
```

**Diabetes** — Mỗi episode có một bộ dự đoán Champion dùng chung. Evaluator chỉ trả tổng hợp khi đã đóng episode B0. Mỗi hàng có `policy="B0"`, `ablation=null`, `source="benchmark"`. Phân nhóm riêng từng thuộc tính. `n` là số mẫu của nhóm, lặp theo metric. Không cộng chéo metric hoặc thuộc tính. Dữ liệu trống, `?` và `Missing` vào nhóm `Missing`. Mẫu số bằng 0 cho giá trị null và `insufficient_data`, kể cả trong nhóm thiếu. Balanced Accuracy cần đủ hai lớp. Recall và FNR dùng mẫu dương, FPR dùng mẫu âm, selection rate dùng toàn nhóm. Không có ngưỡng cỡ nhóm đã khóa nên hai trường ngưỡng đều null. Chưa chấm Candidate thì `candidate=null`.

**BAF** — Mỗi hàng so sánh B4 đầy đủ với một ablation trên cùng episode, manifest và các seed có đủ hai số đo. `full` và `ablated` là hai trung bình trên đúng tập đó. `difference` là trung bình của B4 trừ ablation theo từng seed. `ok` có đủ ba cặp, `partial` có một hoặc hai. `unavailable` có `paired_seeds=[]` và cả ba số đều null. Quota nhân 0,5 hoặc 1,5 trước khi chặn bởi kích thước từng pool.

**Bảng đối soát local** — `inventory.csv` bao phủ 630 ô, gồm trạng thái, lý do, số đoạn suy giảm, số cửa sổ ổn định, mẫu số MAE và số Gate. `means.csv` và `differences.csv` ghi số seed dùng được, seed thiếu theo từng metric, trung bình và SD mẫu (null nếu dưới hai seed). `differences.csv` luôn lấy B4 trừ policy hoặc ablation ghi trên hàng. Seed bị chặn và số đo không xác định đều bị loại khỏi trung bình. Xem inventory để phân biệt hai nguyên nhân. Các bảng đối soát này không thuộc payload import.
