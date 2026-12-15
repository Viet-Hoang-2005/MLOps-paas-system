# Báo cáo RQ1 trong Experiments

## Phần bổ sung cho benchmark chính thức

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
