# Biểu đồ Kết quả Thực nghiệm (`pictures/charts/`)

Thư mục này chứa **4 biểu đồ chính** phục vụ Chương Kết quả và Slide bảo vệ KLTN (vẽ từ dữ liệu thực nghiệm RQ1 và RQ2, xuất PNG tiếng Anh).

> **Quy ước màu sắc & cách đọc khi in xám:**
> - Hai màu chính: xanh dương `#104AA4` (BAF-MLP / Verify) và xanh ngọc `#00897B` (Diabetes-Logreg / Train); riêng phần Gate trên cột chồng dùng xanh nhạt `#80B3FA`.
> - Vạch ngưỡng C1 (+0,01) trên biểu đồ Gate dùng nâu vàng `#8B6914`.
> - Khi in đen trắng: đọc theo thứ tự cột trái–phải, thứ tự chồng từ dưới lên (Verify → Train → Gate), ký hiệu tròn đặc vs thoi rỗng, và hai phần tách riêng của biểu đồ RQ2.
> - Số đo dưới 1 ms được ghi `<0.001` trên biểu đồ (số chính xác đến 6 chữ số thập phân nằm trong bảng phụ lục `../tables/rq2-variants.*`).

---

## Mục lục nhanh

| Thứ tự | Tệp | Chủ đề | Nội dung cốt lõi |
|---|---|---|---|
| **Hình 1** | [`rq1-detection.png`](./rq1-detection.png) | Phát hiện suy giảm & báo sai (RQ1) | So sánh 7 chính sách (`B0`–`B5`) trên 210 ô chính hoàn tất về tỷ lệ phát hiện đoạn suy giảm và tỷ lệ báo sai. |
| **Hình 2** | [`rq1-verify.png`](./rq1-verify.png) | Khối lượng nhãn theo mục đích (RQ1) | So sánh số nhãn đã mở của `B3` và `B4`, tách thành 3 tầng: `Verify`, `Train`, `Gate`. |
| **Hình 3** | [`rq1-gate.png`](./rq1-gate.png) | Đánh giá Candidate qua Evaluation Gate (RQ1) | Phân bố mức chênh lệch điểm ($\Delta$ chỉ số chính) của 19 Candidate ngoại tuyến so với Champion và ngưỡng C1 (+0,01). |
| **Hình 4** | [`rq2-recovery.png`](./rq2-recovery.png) | Thời gian phục hồi khi có sự cố (RQ2) | So sánh thời gian `restored → recovered` (p95 & trung vị) của 10 biến thể lỗi trong đợt `rq2-d5-r2`. |

---

## Chi tiết từng biểu đồ

### Hình 1 · Phát hiện và báo sai · `rq1-detection.png`

- **Mô tả:** Tổng hợp **210 ô chính hoàn tất** của 7 chính sách trên hai mô hình (`BAF-MLP` và `Diabetes-Logreg`).
  - **Phần trên:** Tỷ lệ phát hiện đoạn suy giảm (*detection rate*). Một đoạn gồm các cửa sổ liên tiếp có tỷ lệ phân loại sai vượt mức tham chiếu quá ngưỡng đã khóa; được tính là phát hiện nếu chính sách phát ít nhất 1 `TRIGGER` trong đoạn đó (`REQUEST_LABELS` không tính là `TRIGGER`).
  - **Phần dưới:** Tỷ lệ báo sai (*false trigger rate*) tính trên các cửa sổ ổn định có phát `TRIGGER`.
  - **Bố cục cặp cột:** Bên trái là **BAF**, bên phải là **Diabetes**; vị trí trống tương ứng `0%`.
- **Số liệu chi tiết:**

| Mã | Chính sách | Phát hiện BAF | Phát hiện Diabetes | Báo sai BAF | Báo sai Diabetes |
|---|---|---:|---:|---:|---:|
| `B0` | Không huấn luyện lại | 0/9 | 0/20 | 0/123 | 0/537 |
| `B1` | Theo dõi dịch chuyển phân phối đầu vào (Drift) | 0/9 | 0/20 | 0/123 | 0/537 |
| `B2` | Ước lượng bằng CBPE | 9/9 | 0/20 | 123/123 | 0/537 |
| `B2-ATC` | Ước lượng bằng ATC | 0/9 | 1/20 | 0/123 | 0/537 |
| `B3` | Kiểm tra nhãn định kỳ | 3/9 | 1/20 | 2/123 | 17/537 |
| `B4` | Kiểm chứng tối đa hai vòng (đề xuất) | 3/9 | 0/20 | 0/123 | 0/537 |
| `B5` | Oracle dùng nhãn thật làm tham chiếu | 9/9 | 20/20 | 0/123 | 0/537 |

- **Điểm cần lưu ý khi giải thích:**
  - `B4` đạt **0 báo sai** trên cả hai mô hình (`0/123` trên BAF, `0/537` trên Diabetes), trong khi `B3` báo sai `2/123` (BAF, đều ở S4) và `17/537` (Diabetes).
  - 6/9 đoạn suy giảm trên BAF là các cửa sổ đuôi cuối chỉ có **170 dự đoán** (so với 8.192 ở cửa sổ chuẩn); cả `B3` và `B4` đều bỏ sót 6 đoạn đuôi này.
  - Không có cửa sổ nào vượt ngưỡng drift `0,60` (`has_drift=true` = 0 ở cả hai mô hình; BAF từ `0,2333`–`0,5333`, Diabetes từ `0`–`0,3000`), giải thích vì sao `B1` không phát `TRIGGER`.
  - Trên BAF, chênh lệch CBPE vượt ngưỡng `+0,02` ở **159/159** cửa sổ (S0, S3, S4), nên `B2` báo sai 100%, còn `B4` nhờ bước kiểm chứng nhãn vẫn giữ `0/123` báo sai.

---

### Hình 2 · Nhãn theo mục đích · `rq1-verify.png`

- **Mô tả:** Biểu đồ cột chồng so sánh tổng số nhãn đã mở của `B3` và `B4` trên 9 lượt BAF và 21 lượt Diabetes, phân rã từ dưới lên thành 3 mục đích:
  1. **Verify** (kiểm chứng suy giảm)
  2. **Train** (huấn luyện lại Candidate)
  3. **Gate** (thẩm định Candidate)
  - Con số trên đỉnh cột là tổng 3 thành phần (xem số chi tiết từng phần tại `../tables/rq1-b3-b4.*`).
- **Kết quả chính:**
  - `B4` mở tổng số nhãn gấp **2,89 lần** `B3` trên BAF (nhiều hơn `43.793` nhãn) và **1,64 lần** trên Diabetes (nhiều hơn `10.666` nhãn).
  - Riêng nhãn **Verify**, tỷ số `B4/B3` là **3,61** (BAF) và **2,44** (Diabetes).
  - Đánh đổi: `B4` giảm báo sai xuống `0` trên cả hai mô hình (`0/123` và `0/537` so với `2/123` và `17/537` của `B3`), phát hiện ngang `B3` trên BAF (`3/9`) nhưng thấp hơn trên Diabetes (`0/20` so với `1/20`).
  - *Lưu ý:* Số nhãn đo khối lượng sử dụng, chưa quy đổi thành chi phí tiền tệ.

---

### Hình 3 · Evaluation Gate · `rq1-gate.png`

- **Mô tả:** Phân bố chênh lệch chỉ số chính ($\Delta = \text{Candidate} - \text{Champion}$) của **19 Candidate ngoại tuyến** sinh ra ở kịch bản `S2` và `S3` (10 Candidate BAF dùng Average Precision – AP; 9 Candidate Diabetes dùng Balanced Accuracy – BA).
  - **Hình tròn đặc:** 14 Candidate từ các cấu hình chính (`1 B2`, `4 B3`, `2 B4 đầy đủ`, `7 B5`).
  - **Hình thoi rỗng:** 5 Candidate từ các biến thể ablation của `B4`.
  - **Vạch dọc xám:** mức chênh lệch `0`; **vạch nâu vàng:** ngưỡng điều kiện **C1** (`+0,01`). Các điểm trùng nhau được dịch nhẹ theo chiều dọc để dễ đếm.
- **Kết quả chính:**
  - **0/19** Candidate vượt qua điều kiện C1 (`≥ +0,01`): 17 Candidate có điểm thấp hơn Champion, chỉ 2 Candidate (Diabetes) có điểm cao hơn nhưng chưa đủ ngưỡng.
  - **Tốt nhất:** trên BAF là ablation `B4` hạn mức `×1,5` (seed 2101) với $\Delta\text{AP} = -0{,}001270$; trên Diabetes là `B5` (seed 2103) với $\Delta\text{BA} = +0{,}006688$ (~2/3 ngưỡng C1). Hai Candidate của `B4` đầy đủ trên BAF đạt $-0{,}008010$ và $-0{,}019044$ AP.
  - Các điều kiện an toàn trên tập lịch sử (`C2` mức giảm chỉ số chính `≤ 0,01`, `C3` mức giảm recall `≤ 0,03`, `C4` mức tăng Brier `≤ 0,01`) đều đạt **19/19**, nhưng Gate dừng ngay tại C1 nên không có Candidate nào được đưa vào phục vụ trong benchmark này.

---

### Hình 4 · Phục hồi RQ2 · `rq2-recovery.png`

- **Mô tả:** Biểu diễn thời gian phục hồi **từ mốc `restored` đến `recovered`** (tính bằng giây) cho **10 biến thể lỗi có số đo thời gian hợp lệ** trong đợt `rq2-d5-r2` (ngày 15/12/2026).
  - **Độ dài thanh:** giá trị **p95** (giá trị thứ 19 khi $n=20$, giá trị lớn nhất khi $n=5$); **vạch đen:** trung vị (*median*).
  - **Hai phần dùng thang trục riêng:**
    - **Phần trên (2 biến thể trên K3s thật):** `Worker after claim` ($n=20$, p95 = **11,09 s**) và `Worker after side effect` ($n=20$, p95 = **11,08 s**).
    - **Phần dưới (8 biến thể chèn lỗi trong tiến trình / mô phỏng):** `Build timeout` ($n=5$), `Gate timeout` ($n=5$), `Training timeout` ($n=5$), `Label request burst` ($n=20$), `Unhealthy after cutover` ($n=5$), `Missing callback` ($n=20$), `Late callback` ($n=20$), `Storage unavailable` ($n=5$).
- **Phạm vi đo & giới hạn cần nêu rõ:**
  - Thời gian worker ở phần trên **chỉ tính từ khi worker thay thế sẵn sàng (`restored`) đến khi sự kiện hoàn tất (`recovered`)**, **không bao gồm** thời gian chờ hết lease và khởi động lại pod worker (ví dụ mẫu `worker-after-outbox` seed 20 có tổng `injected → recovered` là `192,08 s`, trong đó `restored → recovered` là `9,05 s`).
  - Trong ca `Unhealthy after cutover`, khoảng đo bắt đầu sau khi hệ thống đã quay về phiên bản Champion trước đó.
  - Probe từng ca đọc phiên bản phục vụ từ PostgreSQL mỗi giây (không gửi HTTP `/predict`), và bộ thử tự gửi lại sự kiện vào hàng đợi `rq2-test` sau `restored`, nên chưa đủ cơ sở khẳng định không gián đoạn HTTP hay phục hồi hoàn toàn tự động.

---

## Thư mục `archive/`

Thư mục [`archive/`](./archive/) lưu các biểu đồ thử nghiệm đời trước (`controlled-scenarios.png`, `controlled-service-replay.png`, `drift-share-and-predictive-harm.png`, `recall-loss-with-few-alerts.png`, `strong-drift-with-stable-quality.png`, `threshold-and-window-size-sensitivity.png`). Các tệp này chỉ để tham khảo lịch sử, **không nằm trong bộ 4 hình chính thức của Chương Kết quả**.
