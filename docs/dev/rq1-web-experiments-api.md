# API Benchmark Results của RQ1

[Đợt 2](rq1-web-roadmap.md) dùng báo cáo từ [Replay](../../replay/README.md).
Mỗi phiên bản thuộc một tài khoản. Các ID công khai là UUID dạng chuỗi.

## Quyền và route

Dùng access JWT của Control Plane. Cấp quyền Django `experiments.view_benchmarkreport`
trực tiếp hoặc qua nhóm nghiên cứu. Quyền Project không cấp quyền này. Kể cả
superuser chỉ đọc được báo cáo đứng tên mình. Không có API ghi hay chạy replay.

| GET dưới `/api/experiments/benchmarks/` | Kết quả 200 |
| --- | --- |
| `/api/experiments/benchmarks/` | Mảng `Benchmark[]` không phân trang, mới nhập trước |
| `{id}/results/` | Toàn bộ kết quả hoặc tập đã lọc |
| `{id}/cells/{cell_id}/` | Chi tiết một ô đã chạy trong đúng phiên bản |

Lỗi DRF dạng `{"error":{"code":"…","detail":"…"}}`, detail có thể là object theo trường.
401 khi thiếu hoặc sai JWT, 403 khi thiếu quyền, 404 khi sai chủ sở hữu, báo cáo
hoặc ô, 400 khi bộ lọc sai định dạng. Tập rỗng trả 200.

## Kết quả và bộ lọc

```ts
type Benchmark = {
  id: string
  name: string
  source_kind: "fixture" | "pilot" | "benchmark" | "real_pipeline"
  version: number
  checksum: string
  schema_version: number
  created_at: string
  imported_at: string
  models: string[]
  scenarios: string[]
  policies: string[]
  variants: string[]
  seeds_present: number[]
  expected_seeds: [2101, 2102, 2103]
  missing_seeds: number[]
}
type Filters = {
  model?: string
  scenario?: string
  variant?: string
  seed?: number
  policy?: string
  ablation?: string | null
}
type Results = {
  benchmark: Benchmark
  cells: Cell[]
  paired: Pair[]
  blocked: Blocked[]
  filters: Filters
}
```

Metadata luôn theo cả phiên bản. Thời gian ISO 8601 UTC ghi lúc tạo bản ghi
và nhập, vì v1 không cung cấp ngày chạy. Checksum là SHA-256 hex của bytes
`summary.json`. Chiều lọc gồm cả ca bị chặn. `seeds_present` chỉ đếm seed
có ô hoàn thành. `missing_seeds` so với mục tiêu benchmark, kể cả khi fixture
và Pilot dùng seed 1701–1703. Không dùng fixture để kết luận về phục hồi.

Chỉ `results/` nhận bộ lọc. Mỗi khóa xuất hiện tối đa một lần, so khớp chính xác,
kết hợp bằng AND. Bỏ khóa để chọn tất cả, `ablation=none` chọn null.
Ví dụ `?model=baf-mlp&scenario=S0&variant=base&seed=1701&policy=B0&ablation=none`.
`filters` chỉ chứa khóa đã áp dụng. Với paired, `policy` lọc `comparison`,
`ablation` lọc phía đối chứng. B4 gốc luôn là mốc ngay cả khi lọc B0.

### Cell

Giữ nguyên [cell()](../../replay/rq1/report.py) của ô COMPLETED và thêm
`cell_id` ổn định khi nhập lại. Các trường gồm

- Chuỗi `cell_id`, `episode` (model/seed/scenario/variant), `scope`, `model`,
  `scenario`, `variant`, `policy`, `manifest_sha256`, `design_sha256`, `status`
  (COMPLETED). `seed` là số nguyên. `ablation` là null hoặc tên ablation.
- Số nguyên `degraded_segments`, `detected_segments`, `stable_windows`,
  `false_trigger_windows`, `triggers`, `ready_for_retrain`, `train`, `gate_failed`,
  `promote`, `verify_opened`, `verify_positives`, `train_opened`, `train_positives`,
  `gate_opened`, `gate_positives`.
- Số hoặc null `detection_rate`, `missed_degradation_rate` (mẫu số
  `degraded_segments`), `false_trigger_rate` (mẫu số `stable_windows`),
  `cbpe_mae`, `atc_mae` (số cửa sổ có ước lượng tương ứng), `primary`, `brier`,
  `evaluation_wall_seconds`. Mẫu số 0 cho null. Bỏ null khi tính trung bình.

### Pair và Blocked

`Pair` giữ nguyên [paired()](../../replay/rq1/report.py). Các trường chuỗi
là `scope`, `model`, `scenario`, `variant`, `comparison`, `metric`.
`ablation` có thể null. `paired_seeds` là mảng số nguyên, độ dài là mẫu số của
`mean_b4_minus_comparison`. `sd_b4_minus_comparison` là SD mẫu, null khi chỉ
có một cặp. Chỉ ghép cùng scope, episode, manifest và đủ metric hai phía.
Khi chọn seed, backend dùng kết quả tính lại từ các ô của riêng seed đó.
Không có cặp hợp lệ thì không có dòng cho metric đó.

`Blocked` gồm `scope`, `episode`, `model`, `scenario`, `variant`, `seed`, `policy`,
`ablation`, `status` (BLOCKED), `reason`. Ô chưa chạy vắng ở cả hai mảng
`cells` và `blocked`. Không gán 0 cho ô thiếu hoặc bị chặn.

## Chi tiết ô

Trả `{cell, timeline, ct_run_url}`. `cell` là Cell ở trên với hai SHA tham chiếu
manifest và thiết kế. `timeline` là mảng cửa sổ đã chấm theo thứ tự, gồm
`ordinal`, `rows`, `positives`, `stressed_rows` (số nguyên), `harm` (boolean),
`error`, `primary`, `brier`, `cbpe`, `atc` (số hoặc null). Không gửi sample,
ledger hay nhãn cá nhân. `ct_run_url` là đường dẫn API tương đối
`/api/projects/{project_id}/ct/maintenance-runs/{run_id}/` hoặc null.
Chỉ liên kết khi có ID run tường minh, cùng chủ sở hữu, episode, seed và policy.
Replay offline v1 không tạo run CT.

## Nhập từ thư mục tin cậy

Áp dụng migration, cấp quyền cho tài khoản nhận báo cáo. Từ gốc checkout
có môi trường Python của Control Plane và Replay, sau bước `summarize`, chạy

```bash
python services/control-plane/manage.py import_benchmark data/rq1/fixture-summary \
  --pythonpath . --owner <user-uuid> --name rq1-demo --source-kind fixture \
  --checksum <sha256-summary.json> --run-index data/rq1/fixture-runs/run-index.json
```

Dùng checksum đã niêm phong. Lặp `--run-index` cho từng index đã đưa vào
`summarize`. Cần `summary.json`, `cells.csv`, `paired.csv`, index và kết quả
để đối chiếu timeline. Giữ `timing.json` nếu đã có lúc tổng hợp. Không cần
bundle nhãn. Chỉ lệnh nhập cần mã Replay trên Python path. Scope phải khớp
nguồn. `real_pipeline` dành cho dữ liệu benchmark có `ct_run_id` trong kết quả
đã xác minh. Không đổi nhãn fixture thành kết quả thật.

Lệnh kiểm tra toàn bộ trước khi công bố, lưu ô thiếu theo ma trận thiết kế
và cảnh báo khi thiếu seed. Cùng chủ sở hữu và checksum trả lại bản cũ.
Checksum mới tăng phiên bản theo chủ sở hữu và tên, giữ nguyên lịch sử.
