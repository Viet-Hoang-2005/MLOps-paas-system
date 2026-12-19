# Bảng Kết quả Thực nghiệm (`pictures/tables/`)

Thư mục này chứa **8 bảng kết quả** (5 bảng chính dùng trong Chương Kết quả và 3 bảng phụ lục). Mỗi bảng gồm 2 định dạng:
- **`.tex` (tiếng Việt):** dùng để `\input` trực tiếp vào báo cáo KLTN bằng LaTeX.
- **`.png` (tiếng Anh):** dùng trực tiếp cho slide thuyết trình.

---

## Mục lục nhanh

### 5 Bảng chính (Chương Kết quả)

| Thứ tự | Tệp (`.tex` / `.png`) | Nhãn LaTeX | Nội dung chính |
|---|---|---|---|
| **Bảng 1** | [`rq1-coverage.tex`](./rq1-coverage.tex) / [`rq1-coverage.png`](./rq1-coverage.png) | `tab:rq1-coverage` | Độ phủ ma trận RQ1: 210/462 ô chính hoàn tất (45,5%) và 36/168 ô ablation hoàn tất. |
| **Bảng 2** | [`rq1-b3-b4.tex`](./rq1-b3-b4.tex) / [`rq1-b3-b4.png`](./rq1-b3-b4.png) | `tab:rq1-b3-b4` | Đối chiếu chi tiết `B3` vs `B4`: đoạn phát hiện, báo sai, số nhãn (`Verify`/`Train`/`Gate`), độ trễ và `READY_FOR_RETRAIN`. |
| **Bảng 3** | [`rq1-ablation.tex`](./rq1-ablation.tex) / [`rq1-ablation.png`](./rq1-ablation.png) | `tab:rq1-ablation` | Phân tích ablation của `B4` trên `BAF S3/age` (3 seed `2101–2103`): bản đầy đủ, 1 vòng, bỏ audit, tăng quota `×1,5`. |
| **Bảng 4** | [`rq2-correctness.tex`](./rq2-correctness.tex) / [`rq2-correctness.png`](./rq2-correctness.png) | `tab:rq2-correctness` | Tổng hợp tính đúng đắn RQ2 theo 5 nhóm lỗi: 260/260 ca đạt, 0 lỗi/timeout/vi phạm trên 1.740 lần kiểm tra bất biến. |
| **Bảng 5** | [`ct-local.tex`](./ct-local.tex) / [`ct-local.png`](./ct-local.png) | `tab:ct-local` | Kiểm chứng chức năng vòng kín CT trên Docker local (3 vòng: Gate từ chối, Cutover `applied`, và tự động `rolled_back`). |

### 3 Bảng phụ lục

| Vị trí đề xuất | Tệp (`.tex` / `.png`) | Nhãn LaTeX | Nội dung chính |
|---|---|---|---|
| Sau Bảng 1 / Phụ lục | [`rq1-blocked.tex`](./rq1-blocked.tex) / [`rq1-blocked.png`](./rq1-blocked.png) | `tab:rq1-blocked` | Thống kê và lý do các ô `BLOCKED` bị loại trước khi chạy theo mô hình và kịch bản. |
| Phụ lục | [`rq1-coverage-scenario.tex`](./rq1-coverage-scenario.tex) / [`rq1-coverage-scenario.png`](./rq1-coverage-scenario.png) | `tab:rq1-coverage-scenario` | Độ phủ chi tiết từng kịch bản `S0–S5` trên cả `BAF-MLP` và `Diabetes-Logreg` (gồm cả ablation). |
| Phụ lục | [`rq2-variants.tex`](./rq2-variants.tex) / [`rq2-variants.png`](./rq2-variants.png) | `tab:rq2-variants` | Chi tiết toàn bộ 19 biến thể lỗi RQ2 (cả 10 biến thể có đo thời gian đến 6 chữ số thập phân và 9 biến thể kiểm tra bất biến/từ chối). |

---

## Chi tiết từng bảng

### Bảng 1 · Độ phủ RQ1 · `rq1-coverage` (`tab:rq1-coverage`)

- **Mô tả:** Thống kê tỷ lệ hoàn tất các ô thực nghiệm RQ1. Một ô tương ứng một tổ hợp `(mô hình, kịch bản, biến thể, seed, cấu hình)`.
  - **7 chính sách chính (`B0`–`B5`):** hoàn tất **210 / 462 ô** (`45,5%`).
  - **4 biến thể ablation của `B4`:** hoàn tất thêm **36 ô**, nâng tổng lên **246 / 630 ô** (`39,0%`).
- **Điểm cần lưu ý:**
  - Ba seed `2101–2103` dùng chung nguồn dữ liệu (nên các so sánh là thống kê mô tả).
  - Các ô không chạy đều ở trạng thái `BLOCKED` do không đạt tiêu chí dữ liệu đã khóa trước khi chạy; **không có ô nào lỗi thực thi hay thất lạc**.

---

### Bảng 2 · So sánh B3 và B4 · `rq1-b3-b4` (`tab:rq1-b3-b4`)

- **Mô tả:** Bảng số liệu đối chiếu trực tiếp giữa chính sách kiểm tra định kỳ (`B3`) và chính sách đề xuất hai vòng (`B4`), đi kèm biểu đồ `../charts/rq1-verify.png`.
- **Ý nghĩa các cột & kết quả chính:**
  - **Phát hiện & độ trễ:** Trên BAF, `B3` và `B4` phát hiện cùng **3 đoạn** (`S3/age`, cửa sổ 6–15), nhưng `B4` trễ hơn **0,5 cửa sổ** (= `4.096` dự đoán) trên cả 3 seed. Trên Diabetes, chỉ `B3` phát hiện `1/20` đoạn (`S3/age`, cửa sổ 11–13, seed 2103); `B4` ghi `N/A` vì `0/20` đoạn được phát hiện.
  - **Kích thước cửa sổ chuẩn:** `8.192` dự đoán/cửa sổ (BAF) và `512` dự đoán/cửa sổ (Diabetes). Độ trễ lấy trung vị tính từ đầu đoạn đến `TRIGGER` đầu tiên trên các đoạn đã phát hiện.
  - **Báo sai & nhãn:** `B4` giảm báo sai về `0` (`0/123` và `0/537`) nhưng dùng nhiều nhãn hơn `B3` (`+43.793` nhãn trên BAF, `+10.666` nhãn trên Diabetes).
  - **`READY_FOR_RETRAIN`:** Đếm số lần đủ nhãn để kích hoạt tái huấn luyện (chưa phản ánh số Candidate thực sự được huấn luyện hay triển khai).

---

### Bảng 3 · Ablation B4 · `rq1-ablation` (`tab:rq1-ablation`)

- **Mô tả:** Đánh giá đóng góp từng thành phần của `B4` trên kịch bản `BAF S3/age` (3 seed `2101–2103`, mỗi seed có 2 đoạn suy giảm → tổng 6 đoạn).
- **Kết quả chính:**
  - **Bỏ vòng kiểm chứng thứ hai (`one-round`):** Tỷ lệ phát hiện giảm từ **3/6 xuống 0/6** dù vẫn tiêu tốn đúng **8.192 nhãn Verify/seed**. Nguyên nhân: `B4` đầy đủ chia thành 8 yêu cầu vòng 1 + 8 yêu cầu vòng 2 trên 8 cửa sổ (512 nhãn/lần), còn bản 1 vòng dồn thành 16 yêu cầu vòng 1 trên 16 cửa sổ và cả 16 lần đều rơi vào `HOLD` vì không được gọi vòng 2 để bổ sung bằng chứng.
  - **Bỏ kiểm tra định kỳ (`no-audit`):** Cho kết quả **giống hệt** `B4` đầy đủ trên cả 9 cặp lượt chạy (`S0, S3, S4`) vì trên BAF, CBPE vượt ngưỡng ở `159/159` cửa sổ nên điều kiện kích hoạt Verify luôn thỏa sẵn. Kết quả này chưa phản ánh tác dụng của audit khi CBPE dưới ngưỡng.
  - **Tăng đồng thời 3 hạn mức lên `×1,5`:** Số `TRIGGER` tăng từ **9 → 18**, số lượt `Ready` tăng từ **2/3 → 3/3**, nhưng tỷ lệ phát hiện giữ nguyên **50% (3/6)**.

---

### Bảng 4 · Tính đúng đắn RQ2 · `rq2-correctness` (`tab:rq2-correctness`)

- **Mô tả:** Tổng hợp kết quả kiểm thử độ bền hệ thống đợt `rq2-d5-r2` (ngày 15/12/2026, đã loại bỏ các lượt làm nóng và đợt `r1`) gom theo **5 nhóm sự cố** (19 biến thể, 260 ca).
  - Gồm **40 ca** dừng worker có kiểm soát trên cụm K3s thật và **220 ca** chèn lỗi trong tiến trình.
  - **Kết quả:** **260/260 ca đạt**, **0 timeout**, **0 thất bại**, **0 vi phạm** trên tổng **1.740 lần kiểm tra bất biến**.
  - **Cột có đo thời gian (`Mẫu` / `Timed`):** Chỉ **125/260 ca** có khoảng đo `restored → recovered` hợp lệ; các ca kiểm tra hành vi từ chối hoặc bất biến ghi dấu gạch ngang (`—`).
- **Ghi chú mẫu timeline worker:** Ca `worker-after-outbox` (seed 20) có tổng `injected → recovered` là **192,083581 s** (phát hiện: `178,99 s`, `detected → restored`: `4,04 s`, `restored → recovered`: `9,05 s`). Do chỉ có 1 timeline đầy đủ nên không suy ra phân phối tổng thời gian ảnh hưởng cho cả 40 ca worker.

---

### Bảng 5 · Kiểm chứng chức năng CT trên Docker local · `ct-local` (`tab:ct-local`)

- **Mô tả:** Kiểm chứng end-to-end 3 nhánh xử lý chính của vòng kín CT trên môi trường Docker local ngày 12/12/2026 (dùng `Diabetes-Logreg` với cấu hình riêng, **tách biệt với RQ1 và RQ2**):
  1. **Vòng 1:** Candidate có BA thấp hơn Champion (`52,0357%` vs `52,2143%`, $\Delta = -0{,}1786$ điểm %) → **Gate từ chối, giữ Champion**.
  2. **Vòng 2:** Candidate cải thiện BA (`47,0151%` vs `44,3561%`, $\Delta = +2{,}6590$ điểm %) → **Gate đạt, Cutover thành công (`applied`)**, API phục vụ Candidate.
  3. **Vòng 3:** Candidate cải thiện BA (`50,9257%` vs `48,8417%`, $\Delta = +2{,}0840$ điểm %) và qua Gate, nhưng container Candidate bị dừng trong cửa sổ xác minh Cutover → hệ thống tự động **`rolled_back`**, API trả lại dự đoán của Champion cũ sau **177,243 giây** kể từ lúc container Candidate thoát.

---

### Các bảng phụ lục

1. **`rq1-blocked` (`tab:rq1-blocked`):**
   - Tổng cộng **363 ô bị chặn trên BAF** và **21 ô trên Diabetes**, kèm mã lý do (`reason_code`).
   - Cụ thể trên BAF: `S1` có 44 ô không đạt điều kiện ổn định và 22 ô dưới ngưỡng Evidently; `S2` (132 ô) và `S5` (165 ô) chưa xác nhận đồng thời mức tăng lỗi `> 0,02` và mức giảm AP trên dữ liệu ghép cặp.
2. **`rq1-coverage-scenario` (`tab:rq1-coverage-scenario`):**
   - Chi tiết số ô hoàn tất (gồm cả ablation) cho từng kịch bản `S0–S5` trên hai mô hình: BAF chỉ hoàn tất **S0, S3, S4** (nên chỉ kết luận cho 3 kịch bản này trên BAF); Diabetes hoàn tất cả 6 kịch bản nhưng `S1` chỉ có biến thể `emergency` (và cửa sổ 9 của seed 2101 vẫn ghi nhận suy giảm cục bộ).
3. **`rq2-variants` (`tab:rq2-variants`):**
   - Bảng đầy đủ cả **19 biến thể lỗi RQ2** với các cột: `N` (tổng lượt), `Đạt` (số ca đạt), `Mẫu` / `Timed` (số ca đạt có đủ mốc `restored` & `recovered`), `TO` (timeout), `Lỗi` (thất bại), `VP` (vi phạm bất biến), cùng trung vị và p95 giữ chính xác đến **6 chữ số thập phân** (kể cả các biến thể `<0.001 s`).
