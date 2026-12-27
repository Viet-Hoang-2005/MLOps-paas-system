# Pilot offline cho Continuous Training

Mục 1.3 chọn Evidence Window, lịch audit và quota trên một cohort độc lập với
benchmark. BAF chia theo ID trong từng tháng Replay. Diabetes chia theo nhóm
bệnh nhân. Mỗi model dùng ba seed Pilot và ba seed benchmark khác nhau.

## Chạy lại

Chạy từ gốc repo bằng Python 3.12 với các thư viện trong requirements của hai
trainer. Tạo snapshot bằng `--ct-splits` và dùng đúng đường dẫn thư mục SHA-256.
Hướng dẫn chuẩn bị có trong [BAF-MLP](../models/baf-mlp/training/README.md) và
[Diabetes-Logreg](../models/diabetes-logreg/training/README.md).

Ví dụ cho BAF-MLP, với `BAF_SNAPSHOT` là đường dẫn snapshot. Lặp lại các lệnh
với `diabetes-logreg` và snapshot tương ứng.

```bash
python -m replay.pilot --design replay/pilot-design-v2.json prepare baf-mlp "$BAF_SNAPSHOT" research/rq1-locked/pilot/baf-mlp research/rq1-locked/benchmark-evaluator/baf-mlp
python -m replay.pilot_champion baf-mlp "$BAF_SNAPSHOT" research/rq1-locked/champions/baf-mlp
python -m replay.pilot --design replay/pilot-design-v2.json run research/rq1-locked/pilot/baf-mlp research/rq1-locked/champions/baf-mlp research/rq1-locked/pilot-reports/baf-mlp.json
```

`prepare` và `pilot_champion` chạy bằng quyền của người quản lý dữ liệu.
Chạy `run` với quyền chỉ đọc bundle Pilot và Champion tự huấn luyện.
Chỉ cấp quyền vào thư mục nguồn và benchmark cho người quản lý dữ liệu hoặc
Evaluator có thẩm quyền. Khi dùng Docker, có thể mount riêng hai thư mục đầu
vào ở chế độ chỉ đọc và cấp một thư mục ghi báo cáo. Phân quyền được thiết lập
ở filesystem hoặc runtime. Lệnh `run` chỉ chấp nhận bộ file Pilot đã xác minh
và manifest không chứa checksum hay thống kê nhãn benchmark.

```bash
python -m replay.pilot --design replay/pilot-design-v2.json lock research/rq1-locked/pilot-config.lock.json research/rq1-locked/pilot-reports/baf-mlp.json research/rq1-locked/pilot-reports/diabetes-logreg.json
python -m replay.pilot --design replay/pilot-design-v2.json verify-lock research/rq1-locked/pilot-config.lock.json research/rq1-locked/pilot-reports/baf-mlp.json research/rq1-locked/pilot-reports/diabetes-logreg.json
```

Các lệnh xuất kết quả kiểm tra nội dung trước khi tái sử dụng đường dẫn đã có.
Dùng thư mục mới nếu đổi thiết kế, Champion hoặc dữ liệu. Hash của config khóa
bao gồm hash thiết kế, hai báo cáo, snapshot, danh sách thành viên và artifact
Champion. Evaluator cần xác minh khóa, đối chiếu ID thành viên với manifest
riêng trước khi mở nhãn benchmark, và lưu config hash cùng kết quả thực nghiệm.

## Cách đọc báo cáo

- Mỗi cấu hình có bảng theo seed, biến thể, cửa sổ và pool. `positive_rows` trong
  bảng tổng là ground truth **Pilot**. `available` đếm nhãn đến hạn trong pool.
  `opened` đếm kết quả thật của các yêu cầu đã chọn theo hash. Sau hạn, yêu cầu
  chưa được trả nhãn được giải phóng. Ca quota chặt dùng 50% quota thường.
- Ca suy giảm ẩn đảo nhãn trên 20% âm tính được Champion dự đoán âm trong đoạn
  giữa episode. Pilot phát hiện qua audit theo lịch. Chẩn đoán dùng xác suất
  hiệu chuẩn và khoảng Newcombe–Wilson 95%. Evidence Window cuối thiếu mẫu
  vẫn xuất thống kê. Chỉ cửa sổ đầy đủ được audit.
- Điều kiện Train/Gate dùng nhãn đủ điều kiện thu được đến cuối episode.
  Các fixture xác minh giới hạn Gate, gồm cải thiện, thiếu nhãn và guardrail.
  Evaluation Gate với hai deployment thật, CBPE/ATC và các kịch bản benchmark
  chính thức được kiểm chứng ở các giai đoạn sau.
- Quota verify thường bằng `(ceil(số window / k) + 1) × (m1 + m2)`. Quota Train
  và Gate v2 bằng 110% số dòng tối thiểu của mỗi bước, làm tròn lên. Mỗi quota
  bị chặn bởi số mẫu trong pool. Cộng ba quota để ra ngân sách episode.

## Kết quả trên dữ liệu thật

Trong v1, quota Train và Gate bằng đúng số nhãn tối thiểu. Nhãn đến sau hạn
khiến hai model đều thiếu dữ liệu dù suy giảm đã được xác nhận. V2 giữ nguyên
các ngưỡng, tập dữ liệu và seed. Phần dự phòng 10% dành cho lượt yêu cầu chưa
nhận được nhãn đúng hạn.

| Model | Dòng Pilot | Dòng dành cho benchmark | Window | Audit `k` | `m1` / `m2` | Quota Pilot verify / train / gate |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| BAF-MLP | 41.001 | 164.010 | 8.192 | 3 | 512 / 512 | 3.072 / 550 / 990 |
| Diabetes-Logreg | 3.314 | 13.346 | 512 | 3 | 96 / 128 | 896 / 220 / 330 |

Ở cả ba seed, mỗi model thu đủ nhãn Train và Gate trong ca suy giảm ẩn. Ca
trễ nhãn kèm quota chặt và ca thiếu hoàn toàn feedback đều trả `HOLD`.

| Model | Ca Pilot | Dương trong verify / train / gate, khoảng qua 3 seed | Nhãn Train / Gate mở đúng hạn |
| --- | --- | --- | --- |
| BAF-MLP | Replay gốc | 337–356 / 97–119 / 111–123 | Không có yêu cầu retrain |
| BAF-MLP | Suy giảm ẩn | 2.741–2.794 / 878–884 / 895–956 | 534–539 / 956–967 |
| Diabetes-Logreg | Replay gốc | 197–205 / 69–74 / 65–74 | Không có yêu cầu retrain |
| Diabetes-Logreg | Suy giảm ẩn | 312–336 / 101–112 / 101–115 | 214–219 / 325–326 |

Ở ca ổn định BAF, chênh lệch giữa lỗi kỳ vọng từ xác suất và lỗi quan sát là
23,9–25,2 điểm phần trăm sau hai lượt audit, lớn hơn ngưỡng bất đồng 2 điểm
phần trăm. Kết quả kiểm chứng là `HOLD` ở cả ba seed. Đây là chẩn đoán của
Pilot từ xác suất Champion, trước khi triển khai và kiểm chứng CBPE/ATC.

Cấu hình chốt ở [pilot-config.lock.json](pilot-config.lock.json). Báo cáo đầy
đủ của lần chạy này nằm trong `research/rq1-locked/pilot-1.3/v2/verified-reports/`. Dữ liệu,
checkpoint Champion và nhãn được giữ ở local, ngoài Git.

## Replay Engine cho RQ1

Thiết kế [RQ1 v1](rq1-design-v1.json) dùng Pilot lock v2 để cố định
Champion, seed, kích thước cửa sổ, quota và cách đo. CLI có ba bước
`prepare`, `run` và `summarize`. Chạy từ thư mục gốc với Python 3.12.
Để xử lý dữ liệu thật, dùng môi trường đã chạy Pilot và cài **Evidently 0.7.23**
theo pin của [Evidently runner](../services/evidently/requirements.txt).

### Nghiệm thu trên fixture và Pilot

Lệnh dưới đây chạy một seed fixture BAF với toàn bộ đối chứng, ATC và
ablation. Bỏ `--seed 1701` để chuẩn bị cả ba seed. Thay `baf-mlp` bằng
`diabetes-logreg` để chuẩn bị ma trận Diabetes và chọn index tương ứng.

```powershell
python -m replay.rq1 prepare baf-mlp fixture research/rq1-locked/rq1/fixture-public research/rq1-locked/rq1/fixture-private --seed 1701
python -m replay.rq1 run research/rq1-locked/rq1/fixture-public/index-baf-mlp-fixture-all-1701.json research/rq1-locked/rq1/fixture-runs --restricted research/rq1-locked/rq1/fixture-private
python -m replay.rq1 summarize research/rq1-locked/rq1/fixture-summary research/rq1-locked/rq1/fixture-runs/run-index.json
```

Để chạy bằng Champion thật, chọn bundle **Pilot v2** và thư mục Champion
đã khóa. `prepare` xác minh checksum trước khi nạp model. Hai thư mục đầu
ra phải tách nhau và tách khỏi nguồn. Chỉ người giữ nhãn thực hiện bước chuẩn bị.

```powershell
$pilot = 'research/rq1-locked/pilot-1.3/v2/pilot/diabetes-logreg'
$champion = 'research/rq1-locked/pilot-1.3/champions/diabetes-logreg'
python -m replay.rq1 prepare diabetes-logreg pilot research/rq1-locked/rq1/pilot-public research/rq1-locked/rq1/pilot-private --pilot $pilot --champion $champion --seed 1701
python -m replay.rq1 run research/rq1-locked/rq1/pilot-public/index-diabetes-logreg-pilot-all-1701.json research/rq1-locked/rq1/diabetes-pilot-runs --restricted research/rq1-locked/rq1/pilot-private
```

Với BAF, chuyển hai đường dẫn sang `baf-mlp` và thêm
`--snapshot <thư-mục-snapshot-Base-SHA-256> --variant-dir models/baf-mlp/data`
để nghiệm thu Variant. Runner loại các hàng có fingerprint raw features trùng
với snapshot Base, giới hạn nguồn ở tháng 6–7 và phân Pilot/benchmark của
Variant bằng fingerprint. Ô thiếu nguồn, thiếu mẫu hoặc không đạt điều kiện
chất lượng/drift được giữ trong index dưới dạng `BLOCKED`.

`--scenario` và `--seed` có thể lặp để lọc khi chuẩn bị. Khi chạy, dùng
`--episode <model/seed/scenario/variant>` với một `--policy` hoặc một
`--ablation` để chọn đúng một ô. Với fixture, dùng `--fixture-gate FAIL`
hoặc `HOLD` để kiểm tra nhánh tương ứng. Dùng thư mục kết quả riêng cho
mỗi lần chọn ô hoặc chọn outcome để giữ nguyên báo cáo cũ.

### Ranh giới Evaluator và cách đọc báo cáo

- `*-public` chứa features, prediction Champion và thống kê Reference.
  `*-private` chứa nhãn, lịch feedback và kết quả kiểm tra kịch bản ghép cặp.
  Tùy chọn `--restricted` chạy Evaluator bằng tiến trình con trên cùng máy.
  Khi cần cách ly filesystem, chạy Evaluator bằng một container riêng và
  chỉ mount bundle private vào container này. Giữ cổng trong mạng Docker
  nội bộ. Evaluator phục vụ một phiên rồi thoát.

```text
python -m replay.rq1 serve /public/<episode> /restricted/<episode> B4 --listen 0.0.0.0:8192
python -m replay.rq1 run /public/<index>.json /results --episode <episode> --policy B4 --evaluator evaluator:8192
```

- `result.json` lưu cửa sổ đã chốt, pool/requests, ledger, quyết định và
  thống kê Evaluator dưới dạng tổng hợp. Research ground truth dùng để chấm
  sau episode. Trong phiên, B5 nhận cờ trigger dựa trên lỗi thật ở cửa sổ
  đã chốt. Train và Gate của B5 vẫn chịu quota như các đối chứng khác.
- `cells.csv` liệt kê các ô đã chạy và ô `BLOCKED`. `paired.csv` tính
  chênh lệch B4 so với từng đối chứng trên cùng manifest, kèm số seed, trung
  bình và độ lệch chuẩn. False-trigger rate lấy mẫu số là số cửa sổ có lỗi
  thật nằm trong biên ở ngưỡng phục vụ. Detection rate đếm đoạn suy giảm
  liên tiếp có trigger. MAE lấy trên các cửa sổ có kết quả estimator.
- Thời gian chạy cục bộ nằm trong `timing.json`; các policy chạy cùng
  lệnh có thể dùng lại kết quả drift đã tính. Số đo này gồm thời gian chạy
  Evaluator và Replay. Các bước Train, Gate, Promote trên fixture mang cờ
  `simulated`. Pilot ghi nhận `READY_FOR_RETRAIN` khi đủ nhãn. Việc đo
  cải thiện của Candidate và thời gian phục hồi cần pipeline giai đoạn 3.
- Giai đoạn 4A dùng `prepare ... benchmark --benchmark <bundle benchmark v2>`
  và ba seed `2101–2103`. Giữ nguồn và thiết kế bất biến sau khi niêm phong.
  Cất bộ nhãn hạn chế và kết quả theo từng ID ở local, ngoài Git.

Chạy bộ regression bằng `python -m pytest replay/tests`. Ma trận fixture
bao phủ cả sáu policy chính, đối chứng ATC, bốn cấu hình ablation BAF và cả
ba seed Pilot.

### Báo cáo benchmark chính thức

Cài thêm `python -m pip install -r replay/rq1/requirements.txt` trong môi trường
Replay cho Evaluator Diabetes và các test subgroup. Fairlearn 0.12.0 chạy
với Python 3.12 và bộ pin của trainer (NumPy 1.26.4, pandas 2.2.1,
scikit-learn 1.7.2). Test bundle S3 cần thêm boto3 của Control Plane.

Sau khi chạy, chỉ tổng hợp từ các index đã niêm phong. Không mở lại nhãn hay
chạy lại ô đã hoàn tất. Dùng thư mục đầu ra mới cho mỗi schema.

```powershell
$root = 'research/rq1-locked/rq1-official'
$runs = @("$root/baf-mlp/run-index.json", "$root/diabetes-logreg/run-index.json")
python -m replay.rq1 summarize --official "$root/summary" @runs
python -m replay.rq1 summarize "$root/v1" @runs
Get-FileHash "$root/summary/summary.json","$root/v1/summary.json" -Algorithm SHA256
```

Bản v2 thêm bảng subgroup Champion từ B0 và ablation BAF. Dùng
`inventory.csv` để kiểm tra đủ 630 ô, `means.csv` cho trung bình và SD mẫu,
`differences.csv` cho chênh lệch ghép cặp B4 trừ từng đối chứng.
Xem [hợp đồng Experiments](../docs/dev/rq1-web-experiments-api.md) về mẫu số,
giá trị thiếu và tương thích v1.
