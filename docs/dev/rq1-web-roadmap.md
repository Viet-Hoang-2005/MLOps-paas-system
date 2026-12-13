# Roadmap triển khai RQ1 trên Web

**Trạng thái ngày 14/12/2026** — [PR #134](https://github.com/Viet-Hoang-2005/MLOps-paas-system/pull/134) đã bổ sung CT Overview, bằng chứng B4 và Benchmark Results. Đợt 3 đã có Configuration và Replay Console. Phạm vi ưu tiên là Docker local, phục vụ thực nghiệm Giai đoạn 4A và demo bảo vệ Giai đoạn 4C.

Đã đối soát ba pool nhãn trên ba episode Docker và kiểm tra cập nhật Gate bằng phiên thử nghiệm. Các quyết định cũ thiếu snapshot vẫn hiển thị “Chưa ghi nhận”. Cần chạy lại trọn vòng B4 trên Docker với phiên bản mới để nghiệm thu mục 2.4.

Báo cáo demo dùng fixture seed `1701` của cả hai model, gồm 210 ô và 1.940 dòng so sánh ghép cặp theo chỉ số. Đã đối chiếu hai ô B4 ở S3 và một cặp B4 với B0 trên giao diện. Xem [hướng dẫn nhập báo cáo](rq1-web-experiments-api.md). Các seed benchmark `2101–2103` và kết quả phục hồi thực tế vẫn còn thiếu.

Đã nhập riêng `data/rq1-2a-final/pilot-summary/` với nguồn `pilot`, seed `1701`. API khớp 52 ô hoàn thành, 18 ô bị chặn và 426 dòng so sánh. Diabetes có 49 ô hoàn thành cho B0–B5 và B2-ATC. BAF chỉ có B4 ở S0, S3 và S4. Chưa thể so sánh B4 với đối chứng hay ablation trên BAF bằng báo cáo này.

**Câu hỏi cần trả lời** — Với cùng hạn mức nhãn và quy trình tái huấn luyện, B4 phát hiện suy giảm và phục hồi chất lượng tốt hơn các đối chứng B0–B3 đến đâu, với chi phí bao nhiêu nhãn và khoảng cách bao xa so với B5 Oracle?

Người xem cần đi từ một quyết định cụ thể của B4 đến kết quả so sánh trên nhiều kịch bản. Mỗi con số phải truy được về đúng model, Champion, episode, policy, dữ liệu và lần chạy.

Tài liệu này cụ thể hóa [câu hỏi nghiên cứu](../target/mlops-paas-overview-and-progress.md), [roadmap KLTN](../target/mlops-paas-implementation-roadmap.md), [hợp đồng CT Core](control-plane-ct-core.md) và [quy trình Replay](../../replay/README.md). Các route, trường dữ liệu và trạng thái mới dưới đây là đề xuất triển khai. Các định nghĩa thống kê và tham số thực nghiệm tuân theo thiết kế đã khóa.

## 1. Phạm vi và thứ tự thực hiện

| Đợt | Kết quả người dùng nhìn thấy | Phụ thuộc để bắt đầu | Điều kiện chuyển đợt |
| --- | --- | --- | --- |
| 1 · P0 | CT Overview, ngân sách, diễn biến chất lượng, bằng chứng B4 | Project có Champion và episode CT mẫu | Giải thích được một quyết định và đối soát nhãn với backend |
| 2 · P0 | Benchmark Results, ma trận, so sánh ghép cặp | Báo cáo Replay đã tổng hợp, có thể làm song song đợt 1 | Tái hiện đúng số liệu từ báo cáo, nhận biết dữ liệu thiếu và mô phỏng |
| 3 · P0 cho demo tương tác | Configuration và Replay Console | CT Core hoạt động, dữ liệu replay hợp lệ, Evaluator riêng | Điều khiển một episode B4 từ Web, tiếp tục sau refresh và retry an toàn |
| 4 · P1 cho UI, cần cho báo cáo | Ablation, subgroup, xuất kết quả và diễn tập | Báo cáo chính thức và kết quả Candidate thật | Hoàn thành bảng kiểm cuối tài liệu |

**Mốc demo với dữ liệu chuẩn bị trước** đạt sau đợt 1 và 2. **Mốc demo tương tác** còn chờ chạy trọn vòng trên Docker với Champion khớp Pilot lock. Việc chốt kết luận RQ1 phụ thuộc thực nghiệm thật ở Giai đoạn 4A.

### 1.1. Điểm xuất phát

- [Trang CT](../../web/src/features/ct/pages/ContinuousTrainingPage.tsx) đã có Evidence Windows, Label Requests và Maintenance Runs. Giữ các thao tác feedback, hủy yêu cầu, cấp Evaluator Token, xem timeline, Gate và kết quả cutover.
- [API CT](../../services/control-plane/src/apps/ct/urls.py) đã cung cấp danh sách và chi tiết. [Policy B4](../../services/control-plane/src/apps/ct/policy.py) lưu bằng chứng từng lần quyết định. [LabelBudget](../../services/control-plane/src/apps/ct/models/labeling.py) lưu hạn mức, nhãn giữ chỗ và nhãn đã mở.
- [Bootstrap CT](../../services/control-plane/src/apps/ct/bootstrap.py) tạo policy B4 và đăng ký cửa sổ replay từ prediction đã tồn tại. [Replay RQ1](../../replay/rq1/engine.py) thực thi ma trận offline. Hai luồng cần có mã định danh và nguồn kết quả riêng.
- [Bộ tổng hợp Replay](../../replay/rq1/report.py) xuất `summary.json`, `cells.csv`, `paired.csv`. Kết quả từng lần chạy và thời gian thực thi nằm trong `result.json`, `timing.json`. Cần bổ sung dữ liệu pipeline thật để đo phục hồi.

### 1.2. Quyết định kiến trúc

| Khu vực | Route Web | Trách nhiệm |
| --- | --- | --- |
| Continuous Training | `/dashboard/projects/:modelId/ct` | Vận hành một Project, xem episode, bằng chứng và cấu hình |
| Replay Console | `/dashboard/experiments/replays/:replayId` | Điều khiển phiên demo B4 trên Project được cấp quyền |
| Benchmark Results | `/dashboard/experiments/benchmarks/:benchmarkId` | So sánh các policy trên bộ kết quả đã công bố |
| Experiments | `/dashboard/experiments` | Chọn báo cáo, mở lại phiên hoặc tạo phiên mới |

- Mở rộng `web/src/features/ct/` và thêm `web/src/features/experiments/`. Mỗi feature sở hữu API, DTO, hooks, `queryKeys.ts`, components, pages và i18n EN/VI. Điều hướng qua router và ID. Tuân thủ [quy tắc FE](../../web/README.md) về chiều phụ thuộc và cache.
- Giữ `/dashboard/ct` để chọn Project. Duy trì các liên kết hiện có, đặc biệt `?id=...` mở chi tiết Evidence Window. Dùng `?tab=overview` và `?tab=configuration` cho hai tab mới. Giữ episode, bộ lọc và phân trang khi quay lại danh sách.
- Control Plane xác thực và kiểm tra quyền theo chủ sở hữu trên từng tài nguyên. Chỉ tài khoản được cấp quyền nghiên cứu mới truy cập Experiments. Tách quyền xem báo cáo, quyền điều khiển replay và quyền cấu hình Project.
- PostgreSQL lưu trạng thái thực thi và định danh. S3/MinIO lưu bundle, báo cáo và artifact lớn. Trình duyệt nhận DTO đã chọn trường. Chỉ Evaluator đọc nguồn nhãn riêng tư. Kết quả chấm bằng ground truth chỉ công bố ở dạng tổng hợp sau khi episode kết thúc.
- Giữ CLI cho chạy ma trận hàng loạt. Demo tương tác ưu tiên một episode B4. B0–B5, ATC và ablation xuất hiện ở Benchmark Results. Chạy tương tác từng đối chứng cần bổ sung cơ chế thực thi tương ứng trước khi mở lựa chọn trên Web.

## 2. Đợt 1 — Quan sát và giải thích vòng CT

### 2.1. Chuẩn bị dữ liệu và hợp đồng đọc

- [x] Theo [hướng dẫn CT Core](control-plane-ct-core.md), bật `CT_ENABLED=true` nhất quán cho API, worker và Beat, kiểm tra watcher, migration, Champion đang phục vụ và calibration khớp Pilot lock.
- [x] Tạo episode mẫu qua `configure_ct provision`. Chuẩn bị các cửa sổ có `KEEP`, hai lượt kiểm chứng, `HOLD`, `RETRAIN` và ít nhất một Maintenance Run có kết quả Gate. Có thể dùng nhiều episode để bao phủ đủ nhánh.
- [x] Viết truy vấn tổng hợp theo Project và episode. Trả về Champion, phiên bản policy, checksum, thời điểm cập nhật và ID liên quan để mở chi tiết. Giới hạn số cửa sổ trả về mỗi trang, sắp theo ordinal ổn định.

Các route dưới đây dùng tiền tố `/api/projects/{project_id}/ct/`.

| Method | Đường dẫn | Nội dung |
| --- | --- | --- |
| GET | `overview/` | Trạng thái cấu hình, episode hiện hành hoặc được chọn, Champion, policy, cửa sổ và run gần nhất |
| GET | `label-budgets/` | Danh sách episode và quota, held, used, available theo từng pool và toàn kỳ |
| GET | `quality-history/` | Chuỗi cửa sổ theo episode, estimator, tỷ lệ lỗi kiểm chứng, Drift và sự kiện pipeline có timestamp |
| GET | `evidence-windows/{window_id}/` | Mở rộng `decisions[]` hiện có bằng snapshot bằng chứng từng lần đánh giá |

Hỗ trợ lọc theo `episode_key` cho các truy vấn liên quan. Truy vấn episode lịch sử phải lấy policy và Champion tại thời điểm ghi nhận. Khi CT đã bật nhưng Project chưa cấu hình, trả trạng thái rõ ràng để UI dẫn sang Configuration.

### 2.2. CT Overview và Label Budget

- [x] Đầu trang hiển thị Project, Champion, mode, episode, policy version, deadline và lần cập nhật cuối. Liên kết trực tiếp đến cửa sổ, yêu cầu nhãn và run liên quan.
- [x] Hiển thị tổng số nhãn đã mở, giữ chỗ, còn khả dụng và thanh phân bổ cho `verify`, `train`, `gate`. Với mỗi pool, `available = quota − held − used`. Hiển thị riêng phần hạn mức chưa phân bổ nếu có.
- [x] Tính mức sử dụng từ `used / quota`. Pool có quota bằng 0 hiển thị “Chưa cấp ngân sách”. Chi phí nhãn lấy từ `used` đối soát với ledger. Các lần quyết định có thể cùng ghi nhận số nhãn tích lũy nên cộng các dòng quyết định sẽ đếm trùng.
- [x] Hiển thị cảnh báo khi tổng giữ chỗ và đã dùng vượt quota của pool hoặc toàn kỳ. Kiểm thử đặt chỗ, nhận feedback, hủy, hết hạn và gửi lại cùng idempotency key.

### 2.3. Quality Timeline và Decision Evidence

- [x] Trục ngang là cửa sổ, trục dọc là tỷ lệ lỗi. Vẽ reference error, CBPE, ATC và observed verification error kèm số nhãn đã quan sát. Để trống điểm thiếu dữ liệu. Phân đoạn theo Champion và policy khi thay đổi.
- [x] Đánh dấu Drift, yêu cầu nhãn, trigger, Gate, cutover và rollback. Chọn điểm để mở chi tiết tương ứng. Cung cấp bảng dữ liệu tương đương cho người dùng bàn phím.
- [x] Mở rộng snapshot quyết định ở backend khi thiếu trường. Lưu lý do kích hoạt audit, Drift hoặc CBPE, số lượt, số mẫu, nhãn dương, lỗi quan sát, khoảng Newcombe–Wilson, `delta_harm`, `min_positive_labels`, mức bất đồng và `tau_disagree` khi áp dụng.
- [x] Chỉ trả các trường bằng chứng được phép hiển thị. Lấy ngưỡng từ policy đã gắn với quyết định. Bản ghi cũ thiếu bằng chứng hiển thị “Chưa ghi nhận”. FE dùng kết luận do policy lưu.
- [x] Giải thích được chuỗi `HOLD / confirmed_harm` → thu thập nhãn train và gate → `RETRAIN` khi đủ điều kiện. Phân biệt HOLD chờ nhãn, thiếu bằng chứng và cạn ngân sách.

### 2.4. Cập nhật dữ liệu và nghiệm thu

- [x] Sửa [useCtQueries](../../web/src/features/ct/hooks/useCtQueries.ts) để trang đầu danh sách cửa sổ và run tiếp tục polling 5 giây khi episode đang hoạt động, kể cả khi toàn bộ dòng cũ đã kết thúc. Dừng khi CT tắt, episode kết thúc hoặc tab trình duyệt ẩn. Refetch khi quay lại.
- [x] Sau feedback hoặc cancel, invalidate đúng request, window, budget, overview và lịch sử bị ảnh hưởng. Khóa cache chứa Project, episode và bộ lọc tương ứng. Khi đổi Project, ngăn dữ liệu cũ xuất hiện ở Project mới.
- [x] Kiểm thử quyền truy cập chéo Project, CT tắt, chưa có episode, dữ liệu trống, lỗi mạng, số liệu thiếu, lịch sử sau đổi Champion và trường hợp run mới xuất hiện sau danh sách toàn trạng thái cuối.
- [ ] **Nghiệm thu** — Từ Overview, mở một cửa sổ, giải thích được quyết định bằng số liệu tại thời điểm đó, đối soát đủ ba pool với DB và theo dõi đến Gate mà không phải tải lại trang.

## 3. Đợt 2 — Benchmark Results và so sánh B0–B5

### 3.1. Công bố báo cáo

- [ ] Chạy `python -m replay.rq1 summarize` theo [quy trình Replay](../../replay/README.md). Dùng fixture cho kiểm thử, Pilot để diễn tập và benchmark cho kết luận. Gắn nhãn nguồn dữ liệu ngay trên màn hình và bản xuất.
- [x] Xây dựng lệnh nhập báo cáo từ nguồn tin cậy. Kiểm tra phiên bản schema, checksum, scope, thiết kế, manifest, seed và tính duy nhất của ô. Nhập lại cùng checksum phải trả cùng bản báo cáo. Dữ liệu thay đổi tạo phiên bản mới.
- [x] Dùng `summary.json` làm nguồn cho `cells` và `paired`. Đối soát với CSV. Chỉ công bố sau khi kiểm tra toàn bộ bundle. Lưu lý do `BLOCKED`, các ô còn thiếu và danh sách seed thực tế.
- [x] Bổ sung API đọc `GET /api/experiments/benchmarks/`, `GET /api/experiments/benchmarks/{id}/results/` và `GET /api/experiments/benchmarks/{id}/cells/{cell_id}/`. Cấp ID ổn định cho ô khi nhập. Lọc theo model, scenario, variant, seed, policy và ablation.

### 3.2. Màn hình kết quả

| Thành phần | Câu hỏi cần trả lời | Quy tắc hiển thị |
| --- | --- | --- |
| Ma trận S0–S5 × B0–B5 | Kịch bản nào có lợi cho B4? | Chọn metric, hiển thị độ phủ seed và lý do ô bị chặn |
| Bảng policy | Mức phát hiện, bỏ sót và kích hoạt sai ra sao? | Hiển thị detection, missed degradation, false trigger, trigger, retrain, promote và MAE CBPE/ATC |
| Biểu đồ chi phí | Mỗi policy mở bao nhiêu nhãn? | Cột chồng verify/train/gate, số nhãn dương và quan hệ chi phí với detection hoặc recovery |
| Paired comparison | B4 hơn hoặc kém từng đối chứng bao nhiêu? | Hiệu B4 trừ đối chứng, trung bình, độ lệch chuẩn, số cặp và chiều tốt hơn của metric |
| Chi tiết ô | Có thể tái lập kết quả nào? | Manifest, thiết kế, episode, seed, policy, timeline đã chấm và liên kết run nếu có |

- [x] Tách BAF-MLP và Diabetes-LogReg. Giữ variant và ablation khi nhóm dữ liệu. Hiển thị ATC riêng và chú thích B5 dùng Oracle để trigger, train/gate vẫn chịu quota.
- [x] Dùng số liệu ghép cặp của [report.py](../../replay/rq1/report.py). Chỉ ghép cùng scope, episode và manifest. Khi lọc seed, backend tổng hợp lại từ các ô tương ứng hoặc khóa bộ lọc cho bảng tổng hợp cố định. Một cặp có SD chưa xác định.
- [ ] Giữ riêng `BLOCKED`, ô chưa chạy và metric không xác định. Loại các giá trị thiếu khỏi phép tính tương ứng và công bố mẫu số. Hiển thị cảnh báo nếu thiếu một trong ba seed `2101–2103`. Rà lại các ca Pilot bị chặn trước khi công bố kết quả chính thức.

### 3.3. Kết nối kết quả Candidate thật

**Tiêu chí Recovery Windows** — Bắt đầu tính khi `error > reference_error + delta_harm`. Xác nhận phục hồi khi `error <= reference_error + delta_keep` trong hai cửa sổ đầy đủ liên tiếp. Dùng ngưỡng từ [Pilot 1.3 Design v2](../../replay/pilot-config.lock.json) và giữ nguyên Gate.

| Model | Số mẫu mỗi cửa sổ đầy đủ | `delta_harm` | `delta_keep` |
| --- | ---: | ---: | ---: |
| BAF-MLP | 8.192 | 0,02 | 0,005 |
| Diabetes-LogReg | 512 | 0,06 | 0,02 |

Phân biệt phục hồi sau cập nhật, phục hồi tự nhiên, chưa phục hồi và chưa đủ thời gian quan sát. Khi chưa đo Candidate hoặc Recovery, giữ giá trị số `null` và trạng thái `not_measured`. [Evaluator](../../replay/rq1/evaluator.py) đã tính `harm` theo Reference. Cả 31 đoạn suy giảm trong kết quả Pilot hiện tại đều ghi `not_measured`.

- [ ] Mở rộng báo cáo theo phiên bản để gắn trigger với Training Job, Candidate, Gate, cutover và điểm chất lượng sau cập nhật. Ghi rõ nguồn `simulated`, `READY_FOR_RETRAIN` hoặc thực thi thật cho từng bước.
- [ ] Giai đoạn 4A chạy Candidate thật cho các trigger B1–B5 trên S2, S3, S5. Hiển thị Average Precision của BAF, Balanced Accuracy của Diabetes, chênh lệch Candidate − Champion, tỷ lệ Gate loại và lý do.
- [ ] Ghi mốc bắt đầu suy giảm, trigger, train, promote, cửa sổ đầu tiên đạt lại biên chấp nhận và cửa sổ xác nhận. Báo cáo Recovery Windows là chỉ số chính. Tách thời gian chạy Evaluator khỏi thời gian phục hồi chất lượng.
- [ ] Với episode chưa phục hồi, ghi nhận trạng thái và thời gian theo dõi đến cuối kỳ. Hiển thị số episode phục hồi trên tổng số episode suy giảm bên cạnh thống kê thời gian.
- [ ] **Nghiệm thu** — So sánh thủ công một ô mỗi model và một cặp B4 với báo cáo gốc. Kiểm thử thiếu seed, mẫu số 0, một cặp, trùng manifest, checksum sai, ô bị chặn và report mô phỏng. Chỉ hiển thị kết luận phục hồi khi có đủ bằng chứng thật.

## 4. Đợt 3 — Cấu hình CT và điều khiển Replay

Vận hành cần chuẩn bị [tài nguyên CT](rq1-ct-configuration.md), [bundle và Evaluator](rq1-replay-input.md), rồi [cấp quyền Replay cho chủ Project demo](rq1-replay-api.md). Không dùng chung Project với luồng live.

Đã kiểm tra trên Chrome với API Django và PostgreSQL tạm. Phiên thử dùng dữ liệu tổng hợp, Pilot lock riêng cho test, đăng nhập mô phỏng và worker chạy đồng bộ. Sau khi nhấn đúp Next, mất phản hồi HTTP rồi tải lại, phiên hoàn thành đúng hai cửa sổ với 1.024 prediction. Khi mô phỏng hết hạn mà chưa nhận feedback, B4 trả HOLD và giải phóng toàn bộ hạn mức đã giữ. [Bài kiểm thử tích hợp](../../services/control-plane/src/apps/experiments/tests/test_replay_flow.py) kiểm tra lại cursor, đăng ký cửa sổ và ledger. Luồng này bỏ qua Drift bên ngoài và chưa chạy Training, Build hay Gate.

### 4.1. Configuration

- [x] Tách logic provision dùng chung giữa [management command](../../services/control-plane/src/apps/ct/management/commands/configure_ct.py) và API. Web chọn ID của bundle, lock, snapshot và recipe đã xác minh. Backend phân giải ID trong phạm vi được phép.
- [x] Thêm `GET /api/projects/{project_id}/ct/configuration/` để đọc cấu hình và điều kiện còn thiếu. Dùng `PUT` cùng route để tạo hoặc kích hoạt cấu hình theo episode với khóa idempotency và phiên bản kỳ vọng.
- [x] Form hiển thị Champion, calibration, mode live/replay, episode, deadline có múi giờ, seed, thời lượng cửa sổ, grace period, quota ba pool, snapshot, recipe và CPU profile. Hiển thị tham số Pilot đã khóa ở chế độ chỉ đọc.
- [x] Kiểm tra Champion đang hoạt động, checksum, hạn mức, deadline, watcher và cặp snapshot/recipe. Nêu rõ khi Project chỉ sẵn sàng quan sát. Cờ bật CT toàn môi trường do vận hành quản lý.
- [x] Khi cấu hình thay đổi, tạo phiên bản mới và bảo toàn lịch sử. Trả `409` nếu cùng episode có cấu hình xung đột hoặc Champion đã đổi khi người dùng đang chỉnh sửa.

### 4.2. Replay Console

**Luồng demo** — Chọn Project demo riêng → chọn bundle công khai, scenario, variant và seed hợp lệ → kiểm tra Champion và budget → chạy B4 từng cửa sổ hoặc liên tục → quan sát quyết định → mở Maintenance Run.

| API dưới `/api/experiments/replays/` | Hành vi |
| --- | --- |
| `POST` | Tạo phiên, cố định Project, episode, bundle, checksum, policy và chế độ chạy |
| `GET {id}/` | Trả trạng thái, cursor, tổng cửa sổ, lý do chờ, lỗi, liên kết CT và thao tác hợp lệ |
| `POST {id}/start/`, `pause/`, `resume/` | Chạy liên tục, dừng cấp cửa sổ tiếp theo hoặc tiếp tục từ cursor đã lưu |
| `POST {id}/advance/` | Xử lý đúng một cửa sổ khi ở chế độ từng bước hoặc đang tạm dừng |
| `POST {id}/stop/` | Kết thúc cấp dữ liệu, xử lý công việc đang chạy theo quy tắc hủy của CT và lưu lịch sử |

- [x] Lưu trạng thái `ready`, `running`, `pausing`, `paused`, `stopping`, `stopped`, `completed`, `failed` và cursor trong DB. Mỗi lệnh thay đổi trạng thái kiểm tra quyền, phiên bản và idempotency key. Chỉ cho phép một phiên điều khiển cùng Project tại một thời điểm.
- [x] Worker đưa prediction vào telemetry hoặc nhập fixture đã xác minh. Chờ đủ `PredictionRecord` thuộc đúng Project, Champion và khoảng UTC trước khi gọi logic `register_replay`. Dùng khóa mẫu ổn định và lưu ánh xạ tới Evidence Window để retry không tạo cửa sổ trùng.
- [x] Evaluator nhận quyền theo Label Request, chỉ trả feedback cho mẫu đã được yêu cầu. Tôn trọng pool, độ trễ, ca thiếu feedback và thời hạn. Giữ token ngoài URL, log và cache trình duyệt. Phân biệt Evaluator offline với API feedback nội bộ của CT khi xây dựng adapter.
- [x] Chỉ tiến cursor sau khi cửa sổ đạt trạng thái đã định. Khi chờ nhãn hoặc pipeline, hiển thị lý do và deadline. Pause dừng cấp cửa sổ mới, đồng hồ deadline CT vẫn chạy. Khi đổi Champion, kiểm tra baseline và policy phù hợp trước khi tiếp tục.
- [x] Stop phải nêu rõ những tác vụ đã khởi chạy còn đang xử lý. Bảo toàn nhãn đã mở, giải phóng reservation qua nghiệp vụ hủy hoặc hết hạn. Chờ đối soát công việc đang chạy trước khi báo kết thúc.
- [ ] **Nghiệm thu** — Chạy được từ Web với bundle đã chuẩn bị. Nhấn Next hai lần, mở hai tab, refresh, mất phản hồi HTTP hoặc khởi động lại worker đều giữ đúng cursor, một cửa sổ logic, một lần tính phí mỗi nhãn và tối đa một pipeline cho cùng quyết định.

## 5. Đợt 4 — Phân tích bổ sung và diễn tập

- [ ] **BAF-MLP** — So sánh B4 đầy đủ với từng ablation trên cùng dữ liệu ghép cặp. Hiển thị thành phần bị loại, chênh lệch về detection, false trigger, nhãn và phục hồi theo dữ liệu hiện có.
- [ ] **Diabetes-LogReg** — Nhập kết quả Fairlearn MetricFrame cho Champion và Candidate theo tuổi, giới tính và chuyên khoa. Hiển thị cỡ mẫu, metric và tình trạng thiếu dữ liệu ở từng nhóm.
- [ ] **Xuất báo cáo** — Xuất CSV theo bộ lọc và biểu đồ kèm model, scope, scenario, seed, đơn vị, phiên bản và checksum. Chỉ xuất dữ liệu tổng hợp đã được phép công bố.
- [ ] **Trải nghiệm demo** — Kiểm tra EN/VI, sáng/tối, độ tương phản biểu đồ, bàn phím, màn hình máy chiếu, bảng rộng và trạng thái mất kết nối. Chuẩn bị một phiên đã hoàn thành để mở lại khi Training hoặc Build kéo dài.

## 6. Kiểm thử và nghiệm thu cuối

### 6.1. Kiểm tra theo phạm vi thay đổi

| Phạm vi | Cách kiểm tra | Bằng chứng cần lưu |
| --- | --- | --- |
| FE | Trong `web/` chạy `pnpm exec vitest run src/features/ct` và suite `src/features/experiments` khi có, sau đó `pnpm test:quality`, `pnpm lint`, `pnpm build` | Kết quả test, ảnh các trạng thái chính, liên kết mở thẳng chi tiết |
| Control Plane | Chạy test API và worker CT với PostgreSQL, gồm phân quyền, reservation đồng thời, retry và khôi phục phiên | Đối soát budget, ledger, decision và run ID |
| Replay | Từ root chạy `python -m pytest replay/tests`, sau đó chạy fixture qua prepare, run và summarize | Checksum, số ô, paired seeds, đối chiếu báo cáo gốc với UI |
| Docker E2E | Chạy một episode B4 với Evaluator, Training, Build và Gate thật. Kiểm tra thêm một nhánh HOLD hoặc Gate fail | Timeline, ID của Champion trước và sau, kết quả Gate, ngân sách và log đã lọc |

### 6.2. Kịch bản bảo vệ 8–10 phút

| Thời gian | Thao tác trên Web | Điều cần chứng minh |
| --- | --- | --- |
| 0–1 phút | Mở Project và Configuration | Champion, baseline, policy và hạn mức cố định |
| 1–3 phút | Mở Replay Console, đi từ cửa sổ ổn định đến cửa sổ có tín hiệu | Phân biệt Drift, sai số ước lượng và suy giảm được xác nhận |
| 3–5 phút | Mở Decision Evidence và Label Budget | Lý do mở nhãn, số lượt thực tế, khoảng tin cậy, chi phí và kết luận |
| 5–7 phút | Mở Maintenance Run, có thể chuyển sang phiên thật đã chạy xong và chỉ rõ ID | Candidate, Gate, cutover hoặc giữ Champion, kết quả sau cập nhật |
| 7–10 phút | Mở Benchmark Results, chọn B4 và đối chứng | Hiệu quả, chi phí, độ bất định, giới hạn và trường hợp B4 kém hơn |

### 6.3. Điều kiện chốt kết quả RQ1

- [ ] Truy được từ cửa sổ đến quyết định, yêu cầu nhãn, ledger, Training, Build, Gate và Deployment ở các nhánh tương ứng.
- [ ] Không vượt ngân sách và không phát sinh nhãn, cửa sổ hoặc pipeline trùng khi retry.
- [ ] Có ma trận S0–S5 × B0–B5 cho hai model với seed 2101, 2102, 2103. Liệt kê riêng mọi ô bị chặn và phần thực nghiệm còn thiếu trước khi xác nhận độ phủ.
- [ ] Phân biệt được kết quả fixture, Pilot, benchmark và pipeline thật. Mỗi số liệu về phục hồi có bằng chứng định lượng sau cập nhật.
- [ ] Có kết quả ATC, ablation BAF và subgroup Diabetes. Số liệu trên Web khớp báo cáo đã niêm phong.
- [ ] Hoàn thành diễn tập trên Docker local và lưu bộ kết quả tái lập. Nghiệm thu K3s, fault injection và MTTR thuộc RQ2 trong roadmap KLTN.
