# Lộ trình CT và Replay tự phục vụ trên Web

Đề xuất triển khai sau Đợt 5 của [roadmap demo](rq1-rq2-demo-roadmap.md). Đợt 6 vẫn dành cho tổng duyệt. Dùng nhánh phát triển và Project thử riêng, lưu revision, digest, dữ liệu và báo cáo đã dùng cho bảo vệ trước khi chuyển đổi.

## 1. Người dùng sẽ làm gì trên Web?

Một tài khoản mới tạo Project riêng, triển khai model phân loại nhị phân dạng bảng và hoàn thành các bước dưới đây với quyền của chủ Project. Mục tiêu là mỗi lần thêm model, bộ dữ liệu hay kịch bản đều thực hiện được trên Web, kể cả khi API và worker có nhiều replica.

| Màn hình | Thao tác | Kết quả |
| --- | --- | --- |
| Model Project → Continuous Training → Setup | Chọn Version đang phục vụ, kiểm tra schema, lớp dương, xác suất, calibration và threshold | Bảng điều kiện đã đạt, lỗi và liên kết bổ sung artifact |
| Data | Chọn dữ liệu sẵn có hoặc upload CSV, ánh xạ cột, khai báo vai trò và thời gian | Xem mẫu, phân bố lớp, lỗi theo dòng, snapshot có phiên bản |
| Configuration | Chọn mẫu policy, sửa trên form hoặc nhập JSON, chọn baseline, cửa sổ và ngân sách nhãn | Bản nháp, so sánh thay đổi, kiểm tra rồi phát hành revision |
| Experiments → Replay | Chọn Project, revision, dữ liệu, tốc độ, độ trễ nhãn, seed và giới hạn chạy | Ước tính số cửa sổ, lượt predict, nhãn, mức tài nguyên, lý do bị chặn |
| Replay → Run | Step hoặc Auto, Pause, Resume, Stop, chạy lại với kỳ mới | Timeline, Version thực chấm từng cửa sổ, feedback, ledger và quyết định CT |
| Continuous Training → Automation | Chọn snapshot Training Workspace, ánh xạ input/output, tài nguyên, Gate và quyền triển khai | Chạy thử Candidate, xem kết quả, phê duyệt hoặc từ chối chuyển traffic |
| Reports | So sánh các lượt tương thích, xuất cấu hình, kết quả và lịch sử | Tái lập được từ Web khi các đầu vào còn được lưu |

Cho phép chạy Replay trước khi cấu hình retrain. Ai đã có model chỉ cần cung cấp dữ liệu và chọn mẫu phù hợp để thử một cửa sổ. Người có pipeline riêng có thể chỉnh script trong Workspace Editor. Nền tảng cung cấp recipe mẫu có phạm vi hỗ trợ rõ ràng cho người muốn thao tác hoàn toàn bằng form.

## 2. Những chỗ đang phụ thuộc vào quy trình nghiên cứu

| Hiện trạng trong checkout | Thay đổi cần thực hiện |
| --- | --- |
| [CT Configuration](../../services/control-plane/src/apps/ct/configuration.py) đọc catalog trên đĩa, lọc hai tên model và xác minh Pilot lock | Tra revision theo Project, kiểm tra khả năng của Version, tạo manifest trên server |
| [Replay bundle](../../services/control-plane/src/apps/experiments/replay_bundle.py) kiểm tra các quy luật riêng của episode RQ1 | Tách bộ đọc RQ1 khỏi bộ kiểm tra dataset chung |
| [Replay input](../../services/control-plane/src/apps/experiments/replay_input.py) dựng PredictionRecord từ xác suất có sẵn, định danh theo bundle và sample | Thêm chấm điểm bằng Version thật, tách định danh theo lượt chạy |
| [Evaluator](../../replay/ct_evaluator.py) nhận danh sách bundle lúc khởi động và lưu token trong RAM | Tra dữ liệu theo từng yêu cầu, khôi phục giao feedback sau restart |
| [Dataset](../../services/control-plane/src/apps/ct/datasets.py) và [pipeline](../../services/control-plane/src/apps/ct/pipeline.py) gắn recipe, flavor và tên output với model demo | Hợp đồng input/output có phiên bản, kiểm tra theo loại model và artifact |
| [Replay API](../../services/control-plane/src/apps/experiments/replay_api.py) yêu cầu quyền demo ngoài điều kiện chủ Project | Cấp quyền theo gói và Project, kiểm tra lại ở cả API lẫn tác vụ nền |

## 3. Các quyết định thiết kế đề xuất

- Giữ Modular Monolith. Registry sở hữu hợp đồng Version, Training sở hữu workspace và snapshot code, CT sở hữu policy, baseline, budget và pipeline, Experiments sở hữu kịch bản, phiên và báo cáo. Tận dụng ReplaySession, ledger, outbox, reconciler và các thao tác Web hiện có.
- PostgreSQL lưu chủ sở hữu, trạng thái, revision, quan hệ và checksum. S3/MinIO lưu dữ liệu lớn theo phạm vi chủ sở hữu và Project. Backend sinh object key. Form và JSON cùng qua một validator. Chỉ nhận tham chiếu tài nguyên được phép dùng, từ chối đường dẫn nội bộ, URI tùy ý, secret và lệnh thực thi trong cấu hình.
- Mỗi phiên ghim revision, dataset, Version, digest ảnh, seed, đồng hồ mô phỏng và hạn mức. Chỉnh sửa tạo revision mới. Chạy lại tạo session, episode và ledger riêng. Giữ giới hạn một Replay đang hoạt động mỗi Project ở bản đầu.
- Mặc định Replay chạy cô lập. Prediction, drift, feedback, budget và quyết định có phạm vi riêng. Lượt mô phỏng chỉ ghi nhận quyết định. Lượt thử retrain có thể tạo Candidate trong phạm vi thử. Việc đưa Candidate vào phục vụ cần quyền và xác nhận riêng. Khi chưa tách được phạm vi, dùng Project thử riêng và chặn chạy cùng CT live.
- Tách quyền đọc dữ liệu đầu vào, điều khiển phiên, tiêu tài nguyên và triển khai. Nhãn ẩn khỏi worker ra quyết định đến lúc được cấp theo ngân sách. Với nhãn do người dùng tự tải lên, báo cáo ghi rõ nguồn tự cung cấp. Mức tin cậy này khác bộ đánh giá độc lập.
- GitOps quản lý dịch vụ, kết nối, IAM, secret và hạn mức toàn nền tảng. Thêm dataset không phát sinh ConfigMap, Secret, IAM user, PR hay restart. Nếu tạm dùng role Worker Node, ghi rõ giới hạn cô lập ở tầng ứng dụng. Trước khi mở cho các tenant độc lập, kiểm chứng workload chạy code người dùng không lấy được quyền node và chỉ Evaluator được đọc kho nhãn Replay riêng. Dùng danh tính workload phạm vi hẹp hoặc dịch vụ cấp quyền theo object.

## 4. Các đợt thực hiện

### P0 — Khóa hợp đồng và phạm vi

1. Sau khi tích hợp Đợt 5, rà lại các điểm phụ thuộc ở mục 2, ghi nhận thay đổi từ nhánh của Thái. Chọn model thứ ba, ví dụ Random Forest nhị phân với tên Project tùy ý và bộ CSV độc lập.
2. Định nghĩa schema có phiên bản cho dataset, policy, recipe, replay và báo cáo. Lập bảng điều kiện cho Replay, tính chất lượng, retrain và cutover. Chặn riêng từng tính năng thiếu đầu vào.
3. Chốt hai đồng hồ. Thời gian sự kiện và thời điểm nhãn đến dùng cho mô phỏng. Deadline thực, chi phí tính toán và thời gian chạy dùng đồng hồ hệ thống.
4. Lưu ca đối chiếu RQ1 với đầu vào cố định và thử nghiệm quyền bằng hai tài khoản. Dùng migration mới cho thay đổi PostgreSQL.

**Qua đợt khi** có ví dụ JSON hợp lệ và lỗi, DTO, sơ đồ trạng thái và bộ kiểm thử hợp đồng cho cả ba model.

### P1 — Dataset và lưu trữ theo Project

1. Tái sử dụng presigned upload. Tạo phiên upload, xác minh kích thước và checksum, đóng băng bản sao đã xác minh, xử lý CSV theo luồng ở worker. Cho chọn artifact sẵn có nếu đủ cột và đúng quyền.
2. Wizard ánh xạ feature theo schema đầu vào thô, ID mẫu, thời gian hoặc thứ tự, nhãn và thời điểm có nhãn. Hỗ trợ CSV có nhãn hoặc file nhãn riêng ghép bằng ID. Báo ID trùng, nhãn thiếu, sai kiểu, sai lớp, thời gian bất hợp lệ và tập dữ liệu giao nhau.
3. Tách reference, calibration, replay, train và gate theo mục đích. Có thể chọn file riêng hoặc chia xác định theo thời gian/seed. Chỉ yêu cầu các tập cần cho chế độ đã chọn. Lưu quy tắc chia và digest từng tập. Loại cột nhãn khỏi request predict.
4. Theo dõi trạng thái uploading → validating → ready hoặc failed. Hỗ trợ retry, hết hạn upload dở, quota dung lượng, chặn xóa snapshot còn tham chiếu và dọn object qua cơ chế retry khi xóa Project.

**Qua đợt khi** hai tài khoản tải file cùng tên, mỗi bên chỉ xem và sử dụng được bản của mình. File lỗi có hướng sửa trên Web. Thử ghi đè staging sau xác minh và xác nhận snapshot vẫn khớp.

### P2 — Cấu hình và baseline trên Web

1. Thêm API draft, validate, publish, list revisions và diff dưới Project. Sử dụng expected_version và idempotency key. Export JSON có schema_version. Khi nhập sang Project khác, yêu cầu ánh xạ lại Version và dataset.
2. Cung cấp mẫu B4 với mô tả từng tham số. Kiểm tra kích thước cửa sổ, số nhãn dương tối thiểu, ngưỡng, quota verify/train/gate, seed và hạn chạy. Phân biệt quota nhãn với hạn mức compute.
3. Chạy job tính baseline từ reference có nhãn qua Version đã ghim. Ghi nguồn calibration, threshold, class mapping và checksum. Phân biệt cấu hình do người dùng chọn với cấu hình đã qua Pilot. Khi Champion đổi, yêu cầu kiểm tra lại trước khi kích hoạt.
4. Thay đường đọc catalog tĩnh cho luồng mới bằng truy vấn theo Project. Duy trì bộ nhập RQ1 có kiểm soát để mở lại bằng chứng cũ.

**Qua đợt khi** tạo, sửa, xuất và nhập cấu hình cho model thứ ba trên Web. Hai editor lưu đồng thời phải thấy xung đột. Mọi replica đọc được cùng revision ngay sau publish.

### P3 — Replay với dữ liệu người dùng và dự đoán thật

1. Tạo kịch bản từ dataset, xem trước cửa sổ, giới hạn tốc độ, số dòng, trễ nhãn và số lượt predict. Tự sinh manifest và khóa kỳ. Giữ đường đọc xác suất đã ghi cho tái lập nghiên cứu và hiển thị nguồn điểm trên báo cáo.
2. Chấm theo batch qua route Version, kiểm tra Version thực trả lời, giới hạn đồng thời và lưu checkpoint. Đảm bảo gateway và Consumer nhận biết phạm vi Replay để mỗi mẫu chỉ tạo một bản ghi logic, tránh đưa dữ liệu thử vào monitoring live. Dừng rõ lý do nếu Version ghim mất khả dụng.
3. Evaluator nạp nhãn theo revision và yêu cầu đã xác thực. Ràng buộc Project, session, request, tập ID và thời hạn. Phục hồi được yêu cầu đang chờ khi đổi Pod. Gửi lại feedback giữ nguyên chi phí.
4. Mở rộng Replay Console với tiến độ, lỗi theo cửa sổ và Run again. Pause dừng cấp cửa sổ mới. Stop ngừng phát thêm công việc, đối soát phần đang chạy và giải phóng reservation phù hợp. Hiển thị rõ tác vụ con còn chạy.

**Qua đợt khi** tài khoản mới chạy Step, Auto, Pause, Resume, Stop và chạy lại cùng dataset trên Docker rồi K3s. Đối chiếu mẫu với route Version trực tiếp, thử restart worker và Evaluator, xác nhận ledger và metric live không lẫn dữ liệu thử.

**Mốc MVP tự phục vụ** kết thúc tại P3. Người dùng đã đo tác động của policy trên dữ liệu riêng và xem lý do quyết định.

### P4 — Retrain, Gate và triển khai

1. Từ Workspace Editor chọn snapshot code, dependencies, entrypoint và ánh xạ các file dữ liệu. Đóng băng recipe. Cung cấp mẫu sklearn trước, tiếp theo PyTorch và Transformer tùy chọn. Chạy code bằng Training Runner hiện có.
2. Khai báo các vai trò output bằng form, kiểm tra thiếu, trùng, sai kiểu, calibration và schema trước Build. Dùng flavor và hợp đồng artifact thay nhánh theo tên model. Chạy thử một Training Job để xác nhận recipe.
3. Theo dõi từ Evidence Window đến Candidate và Gate. Chỉ cấp dữ liệu Gate cho bước đánh giá. Kiểm tra hạn mức trước khi giữ chỗ, giới hạn job nặng theo tenant và toàn cụm, thu hồi sau lỗi hoặc hủy.
4. Mặc định dừng ở Candidate khi thử nghiệm. Với luồng live, hỗ trợ duyệt thủ công và tùy chọn tự chuyển có phân quyền. Kiểm tra Champion và revision dưới khóa trước chuyển, kiểm readiness, probe và rollback. Ghi riêng chế độ tự chuyển của ca nghiên cứu hiện có.

**Qua đợt khi** model thứ ba đi từ dữ liệu tới Candidate, có ca Gate từ chối, ca được duyệt và ca rollback. Cấu hình thử không thể làm đổi Champion live. Mọi quyết định truy ngược được về revision và snapshot.

### P5 — Báo cáo, CT live và vận hành nhiều người dùng

1. Tạo báo cáo tự động từ dữ liệu từng phiên. Hiển thị nguồn điểm, độ phủ nhãn, chất lượng, độ trễ, chi phí nhãn và tài nguyên. Tách quan sát thực khỏi mô phỏng. Đánh dấu thiếu dữ liệu khi chưa đủ cửa sổ tính recovery.
2. Cho tạo ma trận policy × kịch bản × seed có ước tính và trần số lượt. So sánh trên cùng tập mẫu và điều kiện đo. Các template RQ1 được lưu phiên bản riêng.
3. Bổ sung inbox gán nhãn và upload feedback theo prediction ID cho CT live, kiểm tra quyền, nhãn đến trễ và trùng. Kiểm thử riêng đường dữ liệu live từ predict đến CT.
4. Quản trị viên quản lý hạn mức, quyền, retention và lịch sử thao tác trên Web. Người dùng xem báo cáo RQ2 được cấp quyền. Nếu mở chạy RQ2, giới hạn cho operator trên mục tiêu thử cô lập, kịch bản đã duyệt, có dừng và xác nhận cleanup.
5. Đối chiếu kết quả nhập RQ1 với bản đã khóa. Sau khi xác nhận mọi Project đã chuyển và có đường phục hồi, gỡ yêu cầu mount catalog, bundle và nhãn theo từng kịch bản khỏi Compose và GitOps.

**Qua đợt khi** hai chủ Project chạy đồng thời trên K3s, độc lập về dữ liệu, quyền, quota và kết quả. Thử truy cập chéo qua UUID, download, callback, cache và báo cáo. Thử xóa Project khi còn job rồi đối soát PostgreSQL, S3, Harbor và runtime.

## 5. Quy tắc bàn giao

- Làm tuần tự P0 → P1 → P2 → P3. Sau khi chốt DTO có thể làm FE song song với backend. Phần báo cáo từng lượt bắt đầu ngay ở P3, phần ma trận phụ thuộc dữ liệu thực.
- Mỗi đợt ghi revision, môi trường đã chạy, Project thử, kết quả, lỗi còn mở và cách quay lui. Kiểm tra Docker trước rồi K3s với nhiều replica. Giữ riêng kết quả kiểm thử tĩnh và kết quả chạy thật.
- Điều kiện phát hành tự phục vụ là một người mới chỉ dùng trình duyệt hoàn thành luồng bằng model thứ ba. Không cần tài khoản AWS, thao tác Git, SSH, kubectl, Django Admin hay nhờ người vận hành thêm Project vào catalog.
