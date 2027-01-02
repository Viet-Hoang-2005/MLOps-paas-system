# Hướng dẫn cấu hình và Demo Continuous Training (CT) trên Web cho `Diabetes-Logreg`

Tài liệu này hướng dẫn từng bước cấu hình **Huấn luyện liên tục trực tiếp (Live CT)** cho model project **Diabetes-Logreg** trên giao diện Web MLOps PaaS và kết hợp chạy demo nhanh với ứng dụng Web bệnh viện độc lập (**Diabetes-demo**).

---

## 0. Điều kiện tiên quyết

Trước khi bắt đầu cấu hình CT, đảm bảo dự án **Diabetes-Logreg** đã hoàn tất các bước sau:

1. **Training Workspace & Training Job:** Đã chạy huấn luyện thành công ít nhất 1 lần bằng bộ mã nguồn trong [models/diabetes-logreg/training/](../../models/diabetes-logreg/training/).
2. **Build, Register & Deploy Champion:** Đã đóng gói image, đăng ký phiên bản (ví dụ `v1`) và triển khai làm **Champion** ở trạng thái **Healthy**.
3. **Artifact đạt chuẩn CT:** Phiên bản Champion có đầy đủ:
   - `input_schema.json` (20 đặc trưng đầu vào)
   - `label_mapping.json`: `0 = No Readmission within 30 Days`, `1 = Readmission within 30 Days`
   - `calibration.json` (Platt scaling) và `decision_threshold`
   - `reference.csv` (artifact dữ liệu tham chiếu)
4. **Web demo (`Diabetes-demo`):** Đã khởi chạy ứng dụng Flask (mặc định tại `http://127.0.0.1:8765`) và có tệp `diabetic_data.csv` để phát lại dữ liệu.

---

## Bước 1 — Thiết lập (Chọn chế độ thực thi)

Mở dự án **Diabetes-Logreg** → mục **Huấn luyện liên tục** → bấm **Cấu hình**.

1. Ở khung **Chế độ thực thi**, chọn **Huấn luyện liên tục trực tiếp (Live CT)** để giám sát dự đoán và phản hồi thực tế từ Web demo.
   - *(Nếu chỉ muốn thử nghiệm offline trên dữ liệu lịch sử mà không chạy Web demo, chọn **Mô phỏng Replay**.)*
2. Kiểm tra bảng **Thiết lập Huấn luyện liên tục (CT)** cho phiên bản Champion đang phục vụ (`v1`):

| Điều kiện | Trạng thái yêu cầu | Chi tiết kỳ vọng (`Diabetes-Logreg`) |
|---|---|---|
| Champion đang phục vụ | **Đạt** | `Version 1 is serving as Champion.` |
| Lược đồ đầu vào thô | **Đạt** | `20 features declared.` |
| Ánh xạ nhãn nhị phân | **Đạt** | `0 = No Readmission within 30 Days, 1 = Readmission within 30 Days` |
| Hiệu chỉnh xác suất | **Đạt** | `v1 - <sha256>` |
| Ngưỡng quyết định | **Đạt** | `decision_threshold = ~0.11` |
| Artifact CSV tham chiếu (tùy chọn) | **Đạt** | `Reusable reference_data CSV artifact available.` |

3. Khi khung xanh hiển thị **Phiên bản 1 đã sẵn sàng cho Huấn luyện liên tục (CT)**, bấm **Tiếp theo**.

---

## Bước 2 — Dữ liệu (Tạo bản chụp dữ liệu)

Tại màn hình **Bản chụp dữ liệu**, bấm **Tải CSV lên** và điền lần lượt theo 2 bước của hộp thoại:

### 2.1. Chọn nguồn và ánh xạ nhãn

| Trường | Giá trị cần điền | Lưu ý |
|---|---|---|
| **Phiên bản Champion** | `1` *(phiên bản đang chạy)* | Khớp với Bước 1 |
| **Nguồn dữ liệu** | `Dùng artifact sẵn có của phiên bản` | Không cần tải lại file từ máy |
| **Artifact dữ liệu tham chiếu** | `reference.csv` | Tự động liệt kê từ artifact của Champion |
| **Tên bản chụp / chính sách** | `Diabetes References` | Tên hiển thị trên giao diện |
| **Cột nhãn** | `Label` | Khớp với `config.json` của `diabetes-logreg` |
| **Ký tự phân tách CSV** | `,` | Dấu phẩy |
| **Giá trị nhãn dương** | `Readmission within 30 Days` | **Bắt buộc khớp chính xác từng ký tự** với `label_mapping.json` |
| **Giá trị nhãn âm** | `No Readmission within 30 Days` | **Bắt buộc khớp chính xác từng ký tự** với `label_mapping.json` |

Bấm **Xem trước** để chuyển sang bước phân chia tập.

### 2.2. Phân chia tập dữ liệu

Giữ nguyên cấu hình mặc định:

| Trường | Giá trị |
|---|---|
| **Phân chia tập** | `Chia theo hàm băm cố định (seed 1701)` |
| **Seed chia tập** | `1701` |
| **Huấn luyện ban đầu (%)** | `40` |
| **Xác thực (%)** | `10` |
| **Hiệu chuẩn (%)** | `10` |
| **Tham chiếu (%)** | `10` |
| **Tập kiểm tra lịch sử (%)** | `10` |
| **Phát lại (%)** | `20` |

*(Tổng tỷ lệ phân bổ phải bằng đúng `100%`.)*

Bấm **Tải lên và kiểm tra**. Chờ bản chụp chuyển sang badge **Sẵn sàng** (hiển thị khoảng `8.411 dòng · 975 dương tính` kèm bảng xem trước 20 đặc trưng), sau đó bấm **Tiếp theo**.

---

## Bước 3 — Tự động hóa / Live (Đóng băng công thức huấn luyện)

### 3.1. Nguồn công thức & Tệp công thức

| Trường | Giá trị cần điền |
|---|---|
| **Nguồn công thức** | `Bản chụp không gian huấn luyện` |
| **Bộ dữ liệu** | `Diabetes References` |
| **Bản chụp không gian huấn luyện** | Chọn Training Job thành công của `Diabetes-Logreg` *(sklearn)* |
| **Tên chính sách** `*` | `Diabetes policy` *(tùy đặt)* |
| **Thuật toán (tùy chọn)** | `logistic_regression` |
| **Framework** | `sklearn` |
| **Nguồn điểm hiệu chỉnh** | `Hàm quyết định (Platt)` |

### 3.2. Tài nguyên huấn luyện

| Trường | Giá trị cần điền |
|---|---|
| **Cấu hình CPU** | `Vừa (2 vCPU)` |
| **Thời gian chạy tối đa (giây)** | `30m 0s (1800s)` |

### 3.3. Ánh xạ tên tệp nâng cao

Mở rộng mục **Ánh xạ tên tệp nâng cao** và kiểm tra các giá trị khớp với [models/diabetes-logreg/training/train.py](../../models/diabetes-logreg/training/train.py):

- **Tệp mã nguồn trong workspace:**
  - **Tệp chạy chính:** `train.py`
  - **Tệp cấu hình:** `config.json`
  - **Tệp thư viện phụ thuộc:** `requirements.txt`
  - **Tệp lược đồ đặc trưng:** `feature_schema.json`
- **Vai trò dữ liệu đầu vào (Tên tệp CSV ↔ Khóa cấu hình trong `train.py`):**

| Vai trò | Tệp CSV (bên trái) | Khóa cấu hình (bên phải) |
|---|---|---|
| Huấn luyện lại | `retrain.csv` | `retrain_csv` |
| Kiểm định | `validation.csv` | `validation_csv` |
| Hiệu chỉnh | `calibration.csv` | `calibration_csv` |
| Tham chiếu | `reference.csv` | `report_csv` |

- **Tệp đầu ra bắt buộc:**
  - **Mô hình:** `Model/model.joblib`
  - **Lược đồ đầu vào:** `Metadata/input_schema.json`
  - **Ánh xạ nhãn:** `Metadata/label_mapping.json`
  - **Hiệu chỉnh:** `Metadata/calibration.json`
  - **Chỉ số:** `Metadata/metrics.json`
  - **Bộ biến đổi (tùy chọn):** *để trống*

### 3.4. Kiểm tra và đóng băng công thức

1. Bấm **Kiểm tra công thức** để xác nhận ánh xạ hợp lệ.
2. *(Khuyến nghị lần đầu)* Bấm **Chạy thử công thức** để kiểm chứng `train.py` chạy thành công với dữ liệu chia từ `Diabetes References`.
3. Bấm **Đóng băng công thức**. Khi khung xanh hiển thị **Đã đóng băng công thức huấn luyện thành công**, bấm **Tiếp theo**.

> **Lưu ý:** Nếu cần sửa lại cấu hình công thức cho cùng bản chụp đó, bấm **Xóa công thức đã đóng băng** (chỉ xóa được khi chưa gắn vào bản chính sách), chỉnh sửa lại rồi đóng băng mới.

---

## Bước 4 — Chính sách B4 & Tính đường cơ sở (Baseline)

Để demo trọn vẹn vòng đời CT chỉ trong **vài phút** (với khoảng `400–500` ca phát lại thay vì hàng nghìn ca và chờ 15 phút/cửa sổ), dùng bộ thông số **Demo nhanh** dưới đây (hợp lệ hoàn toàn theo [policy.schema.json](../../services/control-plane/src/common/contracts/schemas/v1/policy.schema.json)):

### 4.1. Thông tin chính sách, Tài nguyên & Chuyển lưu lượng

| Trường | Giá trị cần chọn / điền |
|---|---|
| **Tên chính sách** | `Diabetes Live Demo` |
| **Chế độ** | `Trực tiếp` *(tự đồng bộ theo Bước 1)* |
| **Seed ngẫu nhiên** | `1701` |
| **Phiên bản Champion** | Chọn `v1` |
| **Bộ dữ liệu** | Chọn `Diabetes References` |
| **Công thức huấn luyện** | Chọn `Diabetes policy` |
| **Chế độ chuyển đổi** | `Duyệt thủ công` *(để demo bấm duyệt Cutover)* hoặc `Tự động` |

### 4.2. Cửa sổ bằng chứng

| Trường | Mặc định | Giá trị Demo nhanh |
|---|---:|---:|
| **Số dòng mỗi cửa sổ** | `500` | **`100`** |
| **Thời lượng (giây)** | `900` | **`120`** *(2 phút — đủ rộng để cả lô `350–400` hồ sơ rơi gọn trong 1 cửa sổ)* |
| **Thời gian chờ (giây)** | `0` | **`0`** |

### 4.3. Tham số chính sách nâng cao

| Nhóm | Trường | Mặc định | Giá trị Demo nhanh |
|---|---|---:|---:|
| **Kiểm tra nhãn** | Chu kỳ kiểm tra | `3` | **`1`** |
| | Vòng đầu | `96` | **`32`** |
| | Vòng hai | `128` | **`32`** |
| **Ngưỡng quyết định** | Ngưỡng giữ lại | `0.02` | **`0.02`** |
| | Ngưỡng suy giảm | `0.06` | **`0.05`** |
| | Ngưỡng bất đồng | `0.05` | **`0.05`** |
| | Nhãn dương tính | `1` | **`1`** |
| **Hạn mức nhãn** | Nhóm xác minh (%) | `60` | **`40`** |
| | Nhóm huấn luyện (%) | `20` | **`30`** |
| | Nhóm đánh giá (%) | `20` | **`30`** |
| | Mục tiêu thu thập (%) | `110` | **`110`** |
| | Chế độ hạn mức | `Tự động` | **`Thủ công`** *(tổng **456 nhãn**: Xác minh **`256`** / Huấn luyện **`100`** / Kiểm định **`100`** → thanh hiển thị 3 màu **`56% / 22% / 22%`**, trực quan cho chủ đề ngân sách nhãn hạn chế)* |
| **Giới hạn tính toán** | Tác vụ huấn luyện / Giây vCPU / Thời gian chạy tối đa | `1 / 7200 / 86400` | **`1 / 7200 / 3600`** *(1 giờ — vừa đủ buổi bảo vệ, tránh chế độ tự động phình hạn mức lên hàng chục nghìn nhãn)* |
| **Điều kiện huấn luyện lại** | Dòng huấn luyện | `200` | **`80`** |
| | Mẫu dương để huấn luyện | `20` | **`8`** |
| **Cổng đánh giá (Gate)** | Chỉ số chính | `Độ chính xác trung bình` | **Giữ nguyên** |
| | Dòng đánh giá | `300` | **`80`** |
| | Mẫu dương để đánh giá | `25` | **`8`** |
| | Mức cải thiện tối thiểu | `0.01` | **`0.01`** |
| | Mức giảm chỉ số lịch sử | `0.01` | **`0.02`** |
| | Mức giảm độ nhạy | `0.03` | **`0.05`** |
| | Mức tăng điểm Brier | `0.01` | **`0.02`** |

### 4.4. Lưu, Phát hành và Tính đường cơ sở (Baseline)

Thực hiện tuần tự theo thanh nút ở cuối trang:

1. Bấm **Lưu bản nháp**.
2. Bấm **Kiểm tra** để xác thực toàn bộ chính sách và các tài nguyên liên kết.
3. Bấm **Phát hành**.
4. Sau khi phát hành thành công, khung **Đường cơ sở (Baseline)** xuất hiện → bấm **Tính đường cơ sở** và chờ trạng thái chuyển sang **Sẵn sàng** *(hệ thống đo hiệu năng gốc của Champion `v1` trên tập tham chiếu để làm mốc so sánh suy giảm)*.
5. Bấm **Hoàn tất** để quay lại trang tổng quan **Huấn luyện liên tục**.

---

## Bước 5 — Kích hoạt Live CT & Chạy demo cùng Web `Diabetes-demo`

### 5.1. Bật phiên Live CT trên MLOps PaaS

Tại trang **Huấn luyện liên tục → Tổng quan** của `Diabetes-Logreg`, chọn đúng phiên bản chính sách vừa tính đường cơ sở ở ô chọn bên trái rồi bấm **Kích hoạt CT Live**. Hệ thống sẽ tạo một `episode_key`, hiển thị thanh ngân sách nhãn `456` nhãn (`56% / 22% / 22%`) và bắt đầu ghi nhận các yêu cầu dự đoán + nhãn phản hồi.

### 5.2. Kết nối trên Web demo (`Diabetes-demo`)

1. Mở trang **Cấu hình** (`/settings`) của Web demo:
   - Đặt **Control Plane URL** (`http://127.0.0.1:8000`) và **Serving Gateway URL** (`http://localhost:5002` ở Docker local).
   - Chọn dự án `Diabetes-logreg` (hoặc dán trực tiếp **Model Endpoint URL** từ tab **Tổng quan dự án** trên MLOps PaaS).
   - Nhập **API Key** nếu endpoint đang ở chế độ `Private`.
   - Đặt **Số giây tương ứng 30 ngày mô phỏng (`FOLLOWUP_SECONDS`)** = **`60`** giây *(hoặc `30` giây nếu muốn rút ngắn thêm)*.
   - Bấm **Kiểm tra kết nối** → **Lưu cấu hình**.
2. Mở trang **Phát lại dữ liệu** (`/replay`) của Web demo:
   - Tải lên tệp `diabetic_data.csv`.
   - **Số hồ sơ gửi:** **`350`**–**`400`**.
   - **Độ trễ nhãn đến hạn (giây):** **`60`** *(khớp với `FOLLOWUP_SECONDS`)*.
   - **Số luồng song song:** **`4`**.
   - **Căn lề cửa sổ UTC (giây):** **`120`** *(khớp với `Thời lượng = 120s` để cả lô rơi gọn vào cùng 1 cửa sổ, không bị cắt đôi)*.
   - Bật ✅ **Mô phỏng suy giảm khái niệm (`--drill`)** *(đảo nhãn nhóm `had_inpatient_days = 0 & num_medications >= 16` để tạo concept drift rõ rệt)*.
   - Bật ✅ **Tự động chờ nhãn đến hạn và đồng bộ lên Inbox sau khi gửi xong**.
   - Bấm **Bắt đầu phát lại**.

### 5.3. Quan sát vòng đời CT hoàn chỉnh

Theo dõi đồng thời trên trang **Giám sát mô hình** (`/monitor`) của Web demo và tab **Huấn luyện liên tục** trên MLOps PaaS:

1. **Cửa sổ & Xác minh (`Verify`):** Sau khi hết chu kỳ `120` giây với ít nhất `100` ca, cửa sổ đóng lại và hệ thống kiểm tra suy giảm từ nhãn phản hồi.
2. **Xác nhận suy giảm (`Confirm Harm`):** Nhờ `--drill`, độ suy giảm vượt ngưỡng `0.05` → CT chuyển sang giai đoạn thu thập nhãn cho **Huấn luyện lại** (`80` dòng) và **Cổng đánh giá** (`80` dòng).
3. **Huấn luyện lại & Đóng gói (`Retrain` → `Build` → `Staging`):** Khi đủ nhãn, hệ thống tự tạo Training Job mới từ công thức `Diabetes policy`, build image ứng viên và triển khai staging.
4. **Cổng đánh giá (`Candidate Gate`):** So sánh ứng viên mới với Champion `v1` trên cả tập đánh giá mới và tập kiểm tra lịch sử.
5. **Chuyển lưu lượng (`Cutover`):**
   - Nếu chọn **Duyệt thủ công:** nhận thông báo (Web & Gmail), bấm **Duyệt chuyển đổi (Approve Cutover)** trên trang CT để nâng ứng viên lên làm Champion mới (`v2`).
   - Nếu chọn **Tự động:** hệ thống tự chuyển lưu lượng sang `v2` ngay khi qua Gate.

---

## Xử lý sự cố thường gặp

- **Lỗi `label_mapping` khi bấm Kiểm tra ở Bước 4:** Kiểm tra lại ở Bước 2 xem **Giá trị nhãn dương / âm** có gõ đúng chính xác `Readmission within 30 Days` và `No Readmission within 30 Days` (phân biệt chữ hoa/thường và khoảng trắng) không. Nếu sai, xóa bản chụp dữ liệu cũ và tạo lại.
- **Không xóa được công thức đã đóng băng ở Bước 3:** Nếu đã lỡ tạo bản nháp chính sách B4 ở Bước 4 gắn với công thức đó, hãy xóa bản nháp ở Bước 4 trước rồi quay lại Bước 3 để xóa công thức.
- **Tính đường cơ sở thất bại với lý do `scoring_unavailable`:** Kiểm tra file `.env` ở local đã đặt `SCORING_SERVICE_TOKEN` chưa, sau đó chạy `docker compose up -d --force-recreate control-plane celery-worker model-server` để nạp lại biến môi trường.
- **Cửa sổ không hợp lệ (`empty_window`) / chưa kích hoạt Retrain:** Các cửa sổ đóng lại khi chưa có ca dự đoán nào sẽ mang trạng thái `Không hợp lệ` (bình thường). Đảm bảo phiên **CT Live** đã được bật trước khi chạy `/replay`, `Căn lề cửa sổ UTC = 120`, và chức năng **Tự động đồng bộ nhãn** trên Web demo đang bật (hoặc bấm **Đồng bộ nhãn đã có ngay** tại `/replay` / `/monitor`).
