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
python -m replay.pilot --design replay/pilot-design-v2.json prepare baf-mlp "$BAF_SNAPSHOT" data/pilot/baf-mlp data/benchmark-evaluator/baf-mlp
python -m replay.pilot_champion baf-mlp "$BAF_SNAPSHOT" data/champions/baf-mlp
python -m replay.pilot --design replay/pilot-design-v2.json run data/pilot/baf-mlp data/champions/baf-mlp data/pilot-reports/baf-mlp.json
```

`prepare` và `pilot_champion` chạy bằng quyền của người quản lý dữ liệu.
Chạy `run` với quyền chỉ đọc bundle Pilot và Champion tự huấn luyện.
Chỉ cấp quyền vào thư mục nguồn và benchmark cho người quản lý dữ liệu hoặc
Evaluator có thẩm quyền. Khi dùng Docker, có thể mount riêng hai thư mục đầu
vào ở chế độ chỉ đọc và cấp một thư mục ghi báo cáo. Phân quyền được thiết lập
ở filesystem hoặc runtime. Lệnh `run` chỉ chấp nhận bộ file Pilot đã xác minh
và manifest không chứa checksum hay thống kê nhãn benchmark.

```bash
python -m replay.pilot --design replay/pilot-design-v2.json lock data/pilot-config.lock.json data/pilot-reports/baf-mlp.json data/pilot-reports/diabetes-logreg.json
python -m replay.pilot --design replay/pilot-design-v2.json verify-lock data/pilot-config.lock.json data/pilot-reports/baf-mlp.json data/pilot-reports/diabetes-logreg.json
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
đủ của lần chạy này nằm trong `data/pilot-1.3/v2/verified-reports/`. Dữ liệu,
checkpoint Champion và nhãn được giữ ở local, ngoài Git.
