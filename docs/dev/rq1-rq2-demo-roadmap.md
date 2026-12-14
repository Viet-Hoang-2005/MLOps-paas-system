# Lộ trình hoàn thiện demo Web RQ1 và RQ2 trên AWS/K3s

**Mốc rà soát 14/12/2026 · Mục tiêu 25/12/2026 · Phạm vi Giai đoạn 4A–4C**

Tài liệu này dùng để chia việc, nghiệm thu từng đợt và tổng duyệt trên Web. Câu hỏi nghiên cứu và tiêu chí cuối kỳ theo [tổng quan KLTN](../target/mlops-paas-overview-and-progress.md) và [roadmap triển khai](../target/mlops-paas-implementation-roadmap.md). Lịch, phân công và các thiết kế mới dưới đây là đề xuất. Đánh dấu hoàn thành khi có bằng chứng kèm phiên bản mã và môi trường chạy.

## 1. Điểm xuất phát và đích đến

Tại lần kiểm tra ngày 14/12, các Deployment chính đã Ready với image `cc38b404`. K3s có tám WorkflowTemplate, CT bật, Gate dùng Argo, watcher Training và Drift bật. PostgreSQL có 0 Project, Version, Deployment, Policy, Evidence Window, Maintenance Run, Benchmark Report và Replay Session. API thiếu cả ba biến `RQ1_REPLAY_*`. Cần kiểm tra thêm `CT_CONFIGURATION_CATALOG` trước khi dùng form cấu hình. Bộ test FE CT và Experiments đã qua 52/52 ca local. Chưa xác minh một phiên từ trình duyệt đến cutover trên K3s.

| Mốc | Người xem phải thấy được | Bằng chứng cần giữ |
| --- | --- | --- |
| Demo cơ bản | Mở báo cáo Pilot, chạy từng cửa sổ Diabetes, xem budget và quyết định B4 | Report ID, Session ID, Window ID và ledger |
| RQ1 | So sánh B4 với B0–B3 và B5, giải thích một quyết định bằng dữ liệu, theo dõi Candidate thật và chất lượng sau cập nhật | Ma trận đã kiểm tra, timeline CT, prediction mới, kết quả Gate và recovery |
| RQ2 | Quan sát một ca lỗi và phục hồi trên Web, tra cứu đủ năm nhóm lỗi trên K3s | Timeline từng lần chạy, probe, bất biến, số mẫu, trung vị và p95 |
| Bảo vệ | Chạy lại được từ tài khoản demo, có bằng chứng lưu sẵn nếu chờ cấp node hoặc mất mạng | Kịch bản đã bấm giờ, bản ghi màn hình, báo cáo và manifest tái lập |

### Lịch dự kiến và phụ thuộc

| Đợt | Ngày | Phụ trách chính | Phụ thuộc và đầu ra |
| --- | --- | --- | --- |
| 0. Chốt đầu vào | 14/12 | Cả nhóm | Kiểm kê artifact, quyền, giao thức đo và giới hạn chi phí |
| 1. Pilot trên Web | 14–15/12 | Dữ liệu + FE | Sau 0, đọc được báo cáo Pilot và có Champion Diabetes |
| 2. Replay trên K3s | 15–16/12 | BE + hạ tầng | Sau 0, dùng Project đợt 1 để kiểm tra S0 |
| 3. CT xuyên suốt | 16–18/12 | Cả nhóm | Sau 1–2, có ít nhất một vòng CT thật và một ca Gate giữ Champion |
| 4A. Ma trận RQ1 | 15–22/12 | Dữ liệu + BE + FE | Chuẩn bị song song từ 0, đối chiếu pipeline thật sau 3 |
| 4B. Đo phục hồi RQ2 | 15–21/12 | BE + hạ tầng + FE | Chốt API và dựng UI bằng fixture từ 0, chạy thử với đợt 3 |
| 5. Thực nghiệm lỗi | 21–23/12 | Cả nhóm | Sau 3 và 4B, thu đủ năm nhóm bằng chứng |
| 6. Tổng duyệt | 24–25/12 | Cả nhóm | Sau 4A và 5, khóa phiên bản, số liệu và bản demo |

Sau lần chạy thử đầu tiên, tính lại thời lượng theo số ô thực tế, thời gian Train/Build/Gate, độ trễ nhãn và số node chạy đồng thời. Nếu vượt lịch, ưu tiên chạy sớm các ô có retrain và các ca phục hồi dài. Báo rõ phần thiếu khi nghiệm thu.

## 2. Đợt 0 — Khóa đầu vào và quy ước đo

Xem [hướng dẫn kiểm kê và nghiệm thu](rq1-rq2-preflight.md) và [giao thức v2](../../replay/demo-protocol-v2.json). Báo cáo kiểm tra lại ngày 14/12/2026 nằm tại `data/demo-preflight/20261214-02/` trên máy kiểm kê. Manifest có digest `00275fcacd1ab72c1db071043892cef4b9ea2e7b3e62e17b30738ce267d540ed`. Hai thành viên đối chiếu độc lập với manifest này.

- [x] Đã xác minh hai Champion, snapshot, phân tập, recipe và ba file Pilot summary bằng tài khoản Windows. Diabetes có 7/8 episode READY, BAF có 3/14. S0 của cả hai đạt kiểm tra đầu vào. Báo cáo Pilot này chỉ có B4 cho BAF.
- [x] Đã ghi Git SHA, image digest từ Pod và Harbor, kiểm tra migration, trạng thái Argo, Beat, watcher và cấu hình queue. Chưa kiểm tra cấp node thực tế hoặc quyền đọc dữ liệu trong Pod.
- [x] Khóa trần AWS **100 USD**. AWS CLI xác nhận Standard On-Demand (`L-1216C47A`) và Standard Spot (`L-34B43A08`) đều 32 vCPU tại `ap-southeast-1`. G/VT On-Demand (`L-DB2E81BA`) và G/VT Spot (`L-3819A6DF`) đều 0 vCPU. Chạy một job nặng tại một thời điểm, dùng CPU cho BAF với `c6i.2xlarge` hoặc `c6i.4xlarge` và dọn sau mỗi lượt.
- [x] Đối chiếu image digest và hạ tầng với revision `27221c7652465d93bdc8ad687a331f6836b7f56d`. Hai worker tĩnh dùng khoảng 63% và 67% RAM, không có MemoryPressure tại thời điểm kiểm tra. Chạy lại preflight sau mỗi lần promote và kiểm tra lại tài nguyên trước khi thêm workload.
- [ ] Thu hai xác nhận độc lập. Manifest hiện có 0 xác nhận.
- [ ] Bổ sung UUID chủ tài khoản demo và ba Project private khi provision dữ liệu Đợt 1. PostgreSQL hiện có 0 Model Project.
- [ ] Xác minh quyền đọc dữ liệu và kết nối Evaluator trong runtime sau khi triển khai Đợt 2. Bốn biến catalog và Evaluator chưa hiện diện trên API Production tại revision đã kiểm tra.
- [ ] Đo cấp node bằng một lượt Diabetes CPU sau khi có workload. Ghi mốc scheduling, Ready, Pod bắt đầu chạy và thu hồi node theo hướng dẫn preflight. Chỉ chạy trong trần đã duyệt và phạm vi đã xác minh.
- [x] Khóa onset theo delta_harm và recovery theo delta_keep trong hai cửa sổ đầy đủ liên tiếp của cùng Version, quan sát đến cuối episode theo giao thức v1.
- [x] Khóa số lượt RQ2 theo từng biến thể với 20 lượt nhóm 1–3, 5 lượt nhóm 4–5, một lượt làm nóng riêng, timeout, probe, phân vị và điều kiện dừng theo giao thức v1.

**Nghiệm thu** — Hai thành viên kiểm tra độc lập cùng một manifest, xác định được nguồn dữ liệu và cách tái lập một episode. Mọi kết quả có trường môi trường, nguồn, model, seed, phiên bản và thời gian UTC.

## 3. Đợt 1 — Có dữ liệu để trình bày trên Web

Xem [quy trình nhập Pilot và xác minh Champion trên K3s](rq1-pilot-production.md).

### Tiến độ Production ngày 14/12/2026

- [x] Cấp hai quyền Experiments cho chủ demo. Nhập báo cáo Pilot seed `1701` hai lần và nhận cùng UUID. API Production trả 52 ô hoàn tất, 18 ô BLOCKED và 426 dòng paired. Timeline của cả hai model đọc được.
- [x] Xác minh bốn checksum Diabetes theo Pilot lock. Champion endpoint và Version endpoint đều khớp nhãn, threshold, calibration và Version trên 20 mẫu S0 mỗi route. Sai số xác suất tối đa là `1.11e-16`.
- [x] Tạo đủ ba Project private. Preview BAF có năm artifact bắt buộc đã đối chiếu byte S3. Project RQ2 có Preview Diabetes.
- [ ] Hoàn tất build, đăng ký, deploy CPU và predict BAF sau khi ghi nhận xác nhận vận hành. Kiểm tra chéo tài khoản có quyền trên Production khi có tài khoản kiểm thử thứ hai. Test backend đã kiểm tra quyền theo chủ báo cáo.
- [x] Chuẩn bị baseline, snapshot automation, recipe và bộ mẫu S0 cho hai model. Biên bản UUID, SHA-256 và smoke test nằm tại `data/rq1-demo/phase1/evidence.json`.

### 3.1. Tài khoản và báo cáo Pilot

1. Tạo tài khoản demo, cấp riêng `experiments.view_benchmarkreport` và `experiments.control_replay`. Đăng nhập lại. Kiểm tra tài khoản thứ hai bị từ chối khi mở báo cáo hoặc phiên của chủ khác.
2. Kiểm tra `data/rq1-2a-final/pilot-summary/` với seed `1701`. Tìm đủ `summary.json`, `cells.csv`, `paired.csv`, từng `run-index.json` và kết quả gốc tương ứng. Đối chiếu checksum và giữ `timing.json` nếu đã dùng. Tái tạo từ nguồn theo [Replay CLI](../../replay/README.md) nếu bộ file thiếu.
3. Đóng gói một image dùng chung (kế thừa `mlops-paas-control-plane` kèm `replay/` và `models/dataset_snapshot.py`) để phục vụ cả Job nhập dữ liệu ở Đợt 1 lẫn `rq1-evaluator` ở Đợt 2. Chuẩn bị Job nhập một lần kết nối đúng DB và chỉ đọc thư mục kết quả đã duyệt, chạy [lệnh `import_benchmark`](../../services/control-plane/src/apps/experiments/management/commands/import_benchmark.py) (đối chiếu [API Experiments](../../services/control-plane/src/apps/experiments/api.py)) với `--source-kind pilot`, UUID chủ sở hữu, SHA-256 và tất cả `--run-index`. Kiểm tra nhập lại cùng checksum trả về cùng báo cáo.
4. Mở `/dashboard/experiments`, chọn báo cáo và kiểm tra bộ lọc, số ô, seed thiếu, timeline và giá trị chưa đo. Đối chiếu một ô với file gốc. Hiển thị rõ Pilot, fixture, benchmark và dữ liệu pipeline thật.

### 3.2. Champion

- [ ] Tạo Project Diabetes, upload đúng byte của model, calibration, label mapping và input schema. Build, đăng ký Version, deploy và thử predict bằng mẫu đã biết. So sánh nhãn, xác suất, threshold và checksum artifact trong Version với Pilot lock.
- [ ] Lặp lại cho BAF-MLP với Transformer và schema đầu vào thô. Xác nhận cả hai Deployment phục vụ đúng Version. Ghi UUID Project, Version, Deployment và checksum. Dùng bộ Champion đã khóa khi khởi tạo lại mỗi thí nghiệm.
- [ ] Chuẩn bị baseline, snapshot automation và recipe theo [hướng dẫn dữ liệu Replay](rq1-replay-input.md). Kiểm tra năm partition, manifest, feature schema, calibration và reference. Chỉ đưa dữ liệu được phép vào từng tiến trình.

**Nghiệm thu** — Chủ demo mở được báo cáo Pilot và dự đoán thành công với Champion Diabetes. Hoàn tất đối chiếu BAF trước khi chạy ma trận của BAF.

## 4. Đợt 2 — Kết nối Replay Console với K3s

Ngày 14/12/2026, BAF-MLP đã đạt 20/20 mẫu trên từng route Champion và Version tại Production. Năm artifact khớp Pilot lock, sai số xác suất lớn nhất là `4.4011849137381986e-08` và hai lỗi đầu vào trả HTTP 400 trên cả hai route. Xem bằng chứng và quy trình kích hoạt Replay. [Replay RQ1 trên K3s](rq1-replay-production.md)

Đối chiếu [Compose Replay](../../docker-compose.rq1-replay.yml), [CT Configuration](rq1-ct-configuration.md), [Replay API](rq1-replay-api.md) và [kiểm tra đầu vào của backend](../../services/control-plane/src/apps/experiments/replay_input.py). Các hướng dẫn Docker là mẫu dữ liệu. K3s cần phân phối file tới mọi replica.

| Đầu vào | Nơi sử dụng | Công việc triển khai |
| --- | --- | --- |
| `CT_CONFIGURATION_CATALOG` | API | Ánh xạ Project và Champion sang lock, baseline, snapshot, recipe và digest đã duyệt để form cấu hình có lựa chọn B4 |
| `RQ1_REPLAY_CATALOG` | API và Celery worker | Ánh xạ Project và khóa kỳ CT sang episode đã niêm phong cùng checksum manifest, phân phối cả các file tương đối |
| `RQ1_REPLAY_EVALUATOR_URL` | API và worker | Trỏ đến Service nội bộ của Replay Evaluator, xác nhận đúng đường dẫn mà trình xử lý HTTP nhận |
| `RQ1_REPLAY_EVALUATOR_KEY` | API, worker và Evaluator | Cấp cùng khóa HMAC qua Secret, kiểm tra chữ ký sai bị từ chối |
| Bundle nhãn | Replay Evaluator | Chỉ Evaluator đọc phần nhãn riêng và dữ liệu đối chiếu cần thiết, giới hạn kết nối feedback về API |

1. Nâng cấp [Replay Evaluator](../../replay/ct_evaluator.py) trước khi đưa lên K3s: (a) thay URL hardcode `http://control-plane:8000` bằng biến môi trường `CONTROL_PLANE_INTERNAL_URL` (trỏ `http://mlops-paas-control-plane.mlops-paas-core.svc.cluster.local:8000`); (b) bổ sung `GET /healthz` (hoặc dùng `tcpSocket` probe) vì handler hiện tại chỉ hỗ trợ `POST`; (c) chuyển `HTTPServer` sang `ThreadingHTTPServer` để không bị nghẽn tuần tự khi nhiều worker gọi đồng thời hoặc test burst ở Đợt 5; (d) chốt cách nạp nhiều `--bundle`/catalog và lưu ý `self.tokens` lưu trong RAM khi restart Pod. Dùng chung image có `replay` từ Đợt 1 để triển khai Deployment một replica, Service ClusterIP cổng 8090, probe, `requests/limits` gọn, ServiceAccount và NetworkPolicy. Kiểm tra luồng worker → Evaluator → API. Evaluation Gate của Candidate là một bước độc lập.
2. Đề xuất lưu bundle bất biến trên S3 theo digest. Init container tải đúng tập file cho từng workload vào `emptyDir`, xác minh checksum trước Ready, mount chỉ đọc cho tiến trình chính. Giới hạn quyền đọc theo nguồn, kiểm tra IAM thực tế của Pod. Tách quyền nhãn khỏi API và worker. Tính dung lượng ephemeral storage cho mỗi replica.
3. Khai báo manifest qua GitOps, chỉ lưu tham chiếu Secret và digest trong Git. Đồng bộ catalog giữa mọi replica, kể cả khi KEDA tăng worker. Đổi phiên bản catalog sau khi kết thúc phiên cũ. Thử khởi động lại worker và xác nhận tiếp tục đọc cùng checksum.
4. Chuẩn bị Diabetes Pilot S0 seed `1701`. Trên `/dashboard/projects/<uuid>/ct?tab=configuration`, kiểm tra lựa chọn Champion, snapshot, recipe và CPU profile. Chọn B4, `replay`, khóa kỳ trùng catalog, seed, quota từng pool, độ dài cửa sổ và deadline có múi giờ. Đọc lại policy, snapshot đã seal và budget mở.
5. Mở Experiments. Xác nhận đúng bundle có `issues=[]`, tạo phiên Step, chạy một cửa sổ, tải lại trang và kiểm tra cursor, trạng thái, feedback, chi phí. Thử Auto, Pause, Resume, Stop theo `allowed_actions` trên kỳ thử riêng. Kiểm tra lệnh lặp cùng idempotency key và xung đột phiên bản.

**Nghiệm thu** — Theo được một cửa sổ từ Web tới Evidence Window, reservation và feedback khi đến hạn. Cùng một lệnh chỉ tính phí một lần. S0 dùng kiểm tra đường đi dữ liệu. Chọn kịch bản suy giảm đã chạy thử cho bước retrain.

## 5. Đợt 3 — Chứng minh một vòng CT trên K3s

1. Chọn một episode Diabetes có đủ cửa sổ, nhãn dương và quota để đi tới quyết định retrain theo cấu hình khóa. Dùng kỳ mới và ghi trạng thái Champion ban đầu. Khởi động probe predict qua endpoint đang phục vụ, lưu timestamp, HTTP status, latency và Version trả lời.
2. Theo dõi trên CT Dashboard các cửa sổ, ước lượng chất lượng, audit, hai lượt xác minh khi đủ điều kiện, quyết định B4 và lý do. Đối chiếu số nhãn `verify/train/gate` với ledger. Nếu hệ thống HOLD, lưu lý do và chọn episode khác phù hợp.
3. Theo Maintenance Run tới snapshot retrain, Kubeflow TrainJob, output, Build, Harbor, Candidate Version, Gate và Deployment. Lưu ID liên kết, attempt, thời điểm từng bước, verdict và trạng thái cuối. Kiểm tra callback, watcher và outbox không còn bước treo.
4. Chạy hai ca đã chọn trước. Ca được chấp nhận phải qua kiểm tra cutover và xác nhận Version phục vụ mới. Ca Gate từ chối hoặc HOLD phải giữ đúng Champion. Kiểm tra route và probe sau mỗi ca.
5. Dừng dùng prediction đã chấm bằng Champion cũ khi đổi Version. Chuẩn bị prediction mới trên các cửa sổ tiếp theo để đo recovery theo mục 6. Kiểm tra lại budget, reservation còn mở, tài nguyên tạm, workflow và khả năng thu hồi node.

**Nghiệm thu** — Có ít nhất một vòng CT thật trên AWS/K3s, một ca giữ Champion và chuỗi ID kiểm chứng từ Web đến Argo và probe. Tải lại trang vẫn tìm được đúng run. Thử lại ca đại diện cho BAF trước khi công bố kết quả của model này.

## 6. Đợt 4A — Hoàn tất bằng chứng RQ1

### 6.1. Chạy và kiểm kê ma trận

- [ ] Rà và xử lý dứt điểm các ô `BLOCKED` phát sinh từ Pilot `1701` (nếu có) trước khi chạy toàn bộ ma trận chính thức. Tạo index kỳ vọng theo thiết kế bao phủ cả hai model, S0–S5, các variant, B0–B5, ba seed ghép cặp `2101/2102/2103`. Theo dõi từng ô hoàn tất, bị chặn, thiếu hoặc lỗi kèm nguyên nhân. Chạy lại đúng ô lỗi với cùng đầu vào.
- [ ] Dùng `python -m replay.rq1 prepare`, `run`, `summarize` theo [README](../../replay/README.md). Giữ cùng dữ liệu, lịch nhãn và quota cho các so sánh ghép cặp. Đánh dấu B5 Oracle, ATC và các bước mô phỏng. Lưu manifest, run index, result, timing và bảng tổng hợp.
- [ ] Chạy ablation BAF bỏ audit, bỏ xác minh lần hai và thay đổi quota theo thiết kế. Với Diabetes, dùng Fairlearn MetricFrame cho tuổi, giới tính và chuyên khoa, báo cáo số mẫu mỗi nhóm và các nhóm thiếu dữ liệu.

### 6.2. Bổ sung đường đo Candidate thật

Replay Console dùng prediction lịch sử. Trạng thái `completed` chỉ xác nhận đã xử lý các cửa sổ. Để đo phục hồi, cần bổ sung bước chấm sau cập nhật và đường đưa kết quả lên Web.

1. Với các trigger B1–B5 trên S2, S3, S5, chạy Candidate thật theo cùng quy trình retrain, calibration và Gate, dùng đúng nhãn được phép tại thời điểm quyết định. Tách runner so sánh offline khỏi phiên B4 trên Web. Đánh dấu rõ nguồn từng lần chạy.
2. Ghi onset, trigger, train, verdict, promote và cửa sổ phục hồi. Sau promote, chấm lại dữ liệu tương lai bằng Version mới. Dùng Ground Truth trong Evaluator để đối chiếu với biên đã khóa. Theo dõi cả trường hợp tự phục hồi khi Champion giữ nguyên.
3. Phân biệt phục hồi sau cập nhật, tự phục hồi, chưa phục hồi trong kỳ, thiếu thời gian quan sát và chưa đo. Giữ `null` cho số chưa đo. Ghi số cửa sổ và thời gian thực riêng, gồm cả số trường hợp bị kiểm duyệt cuối kỳ.
4. Rà schema từ kết quả → importer → DTO → Web cho recovery, Gate, subgroup và ablation. Bổ sung trường còn thiếu cùng test đọc lại Pilot cũ. Chỉ dùng `real_pipeline` khi có liên kết CT hợp lệ theo [API Experiments](../../services/control-plane/src/apps/experiments/api.py). Khi cần, hiển thị bảng bổ sung có nguồn và checksum riêng.

### 6.3. Nghiệm thu báo cáo

- [ ] Đối chiếu detection, missed degradation, false trigger, số lần retrain/promote, chi phí từng pool, nhãn dương, MAE CBPE/ATC, tỷ lệ Gate loại và recovery. Báo cáo Average Precision cho BAF và Balanced Accuracy cho Diabetes.
- [ ] Hiển thị trung bình ± độ lệch chuẩn qua ba seed và chênh lệch ghép cặp B4 với từng đối chứng. Hiển thị seed thiếu, ô bị chặn và mẫu số. So sánh thủ công một ô mỗi model từ file gốc tới Web.
- [ ] Nhập báo cáo chính thức theo đúng chủ sở hữu. Lưu đường dẫn báo cáo và liên kết đến một Maintenance Run có thật. Ghi kết luận theo số liệu, gồm cả các ca B4 kém hơn đối chứng.

## 7. Đợt 4B — Chuẩn bị đo và trình bày RQ2

### 7.1. Quy ước thời gian

Phục hồi chất lượng RQ1 và phục hồi vận hành RQ2 dùng hai đồng hồ riêng. Theo [định nghĩa RQ2](../target/mlops-paas-overview-and-progress.md), ghi các mốc UTC sau cho từng lần thử.

| Mốc | Cách xác định |
| --- | --- |
| `injected_at` | Runner xác nhận lỗi đã xảy ra tại đúng bước |
| `detected_at` | Hệ thống phát hiện sự cố lần đầu |
| `restored_at` | Thành phần lỗi hoạt động trở lại hoặc điều kiện gây lỗi đã được gỡ và kiểm chứng |
| `recovered_at` | CT tiếp tục đúng bước hoặc kết thúc có kiểm soát, bất biến đã kiểm tra |

- Tính thời gian phục hồi từng lượt bằng `recovered_at - restored_at`. Báo cáo riêng thời gian phát hiện, tổng thời gian chịu ảnh hưởng và gián đoạn predict. Với lỗi tức thời, ghi mốc kết thúc tác động đã quan sát. Ca chỉ kiểm tra từ chối hợp lệ hoặc không có mốc khôi phục ghi N/A và đo độ trễ xử lý riêng.
- Để có mẫu phục hồi cho cả năm nhóm, thiết kế mỗi nhóm ít nhất một biến thể có điểm kết thúc tác động và sự kiện CT tiến tiếp quan sát được. Ví dụ với tranh chấp quota, kết thúc burst rồi xác nhận request hợp lệ tiếp theo được xử lý đúng. Chốt định nghĩa trước khi chạy.
- Chạy thử một lượt mỗi biến thể, sau đó phân tầng số mẫu theo chi phí và thời gian: thực hiện **20 lượt đo độc lập** mỗi biến thể có MTTR cho **Nhóm 1–3** (tác động nhanh ở API/Worker/Callback) và **5 lượt** cho **Nhóm 4–5** (Training/Build/Gate/Cutover cần cấp node Karpenter/Argo). Báo cáo đầy đủ số lượt thử `N`, số mẫu hợp lệ, timeout và lỗi. Tính trung vị và p95 theo thứ hạng gần nhất cho p95 từ mẫu gốc từng biến thể. Nêu rõ độ bất định khi ít mẫu. Giữ timeout trong báo cáo, tránh quy thành 0 hoặc âm thầm loại khỏi tỷ lệ thành công.

### 7.2. BE, hạ tầng và FE

1. **Lưu bằng chứng.** Đề xuất lưu mỗi lần chạy với UUID, chủ sở hữu, Project, kịch bản, biến thể, seed, revision, ID nghiệp vụ, các mốc trên, outcome, reason, kết quả bất biến và tham chiếu log/probe. Ghi sự kiện bền vững, chống trùng theo run và bước. Tách số attempt khỏi số job logic.
2. **Metrics.** Bổ sung `ct_budget_remaining`, `ct_maintenance_run_state`, `ct_recovery_mttr_seconds`, `ct_decisions_total`, `ct_gate_evaluations_total` và probe. Tránh dùng ID request, mẫu dữ liệu hoặc run làm nhãn Prometheus. Kiểm tra scrape, tránh đếm lặp giữa replica, đối chiếu histogram với mẫu gốc.
3. **Grafana.** Cấp dashboard qua GitOps gồm budget, quyết định, Gate, trạng thái run, label request, lỗi predict, trung vị và p95. Kiểm tra dữ liệu sau restart và gắn liên kết theo khoảng thời gian từ Web.
4. **Điều phối.** Dùng CLI/Job Runner chuyên biệt với danh sách kịch bản cố định, RBAC tối thiểu, mục tiêu thuộc Project demo và namespace thử nghiệm, timeout và tự hoàn tác. Với worker dùng chung, dựng worker và queue thử riêng với `requests/limits` chặt (do RAM 2 worker tĩnh đã ở mức 60–64%) và dọn ngay sau khi kết thúc lượt chạy. Xác nhận cleanup kể cả khi Runner dừng giữa chừng.
5. **Web (phân tầng MVP vs tùy chọn).**
   - **MVP bắt buộc cho bảo vệ:** Thêm trang **chỉ đọc** `/dashboard/experiments/resilience` và trang chi tiết theo UUID (nạp kết quả từ Runner vào DB tương tự cơ chế `import_benchmark` của RQ1), hiển thị danh sách, chi tiết, timeline, probe, bộ lọc, bất biến, trung vị/p95 và liên kết sang Grafana. Chốt DTO trước khi FE dựng fixture.
   - **Tùy chọn (chỉ làm nếu còn dư thời gian sau 21/12):** Bổ sung nút kích chạy/dừng lỗi trực tiếp từ Web với quyền điều phối riêng, idempotency, giới hạn một ca trên mỗi mục tiêu, nút dừng có xác nhận cleanup và chỉ cho chọn kịch bản đã duyệt.

**Nghiệm thu** — Chạy một ca thử, đối chiếu cùng một run trên Web, DB, Grafana và Argo. Người khác không xem được dữ liệu riêng hoặc điều khiển lượt chạy. Lượt lỗi, thiếu mốc và timeout hiển thị đúng lý do.

## 8. Đợt 5 — Chạy năm nhóm lỗi trên K3s

Trước mỗi lượt, xác nhận Champion gốc, budget mới, probe ổn định và cô lập mục tiêu. Lưu baseline, kích hoạt đúng điểm, xác nhận tác động, gỡ lỗi, quan sát phục hồi, kiểm tra bất biến, lưu bằng chứng rồi khôi phục điều kiện ban đầu.

| Nhóm | Tác động cần thử | Dấu hiệu đạt và bằng chứng |
| --- | --- | --- |
| 1. Trùng request và tranh quota | Reserve/feedback đồng thời, lặp cùng key, đổi payload, quá hạn, sát quota | Ledger chỉ trừ một lần, xung đột đúng mã, held + used trong quota từng pool, request hợp lệ sau burst được xử lý |
| 2. Worker gián đoạn | Dừng worker thử sau commit outbox hoặc trước callback, chờ replica mới Ready | Outbox được nhận lại, cùng Maintenance Run và job logic, lưu attempt và thời điểm tiến tiếp |
| 3. Callback | Bỏ một callback, sau đó thử callback trễ, trùng và đảo thứ tự | Reconciler đối soát trạng thái Argo, callback cũ không làm lùi trạng thái, một kết quả cuối |
| 4. Timeout và artifact | Tách ca timeout Training/Build/Gate, lỗi đọc object thử và checksum sai trên bản sao | Retry đúng giới hạn hoặc kết thúc có reason, snapshot gốc nguyên vẹn, Champion tiếp tục phục vụ |
| 5. Gate và cutover | Tách Gate từ chối, đổi Champion thủ công giữa run, Candidate lỗi khi xác minh cutover | Giữ Champion, superseded hoặc rolled_back đúng ca, kiểm tra previous deployment, Version thực trả lời và khoảng gián đoạn |

**Điều kiện dừng** — Nếu sai phạm vi, vượt quota, tạo job logic trùng, chuyển sai Champion hoặc probe phát hiện gián đoạn ngoài dự kiến, dừng lượt kế tiếp. Khôi phục mục tiêu, lưu lượt thất bại, xác định nguyên nhân và chạy lại với revision riêng.

**Nghiệm thu** — Đủ năm nhóm, có bảng trung vị/p95 cho các biến thể phục hồi, mẫu gốc và số lần vi phạm. Mục tiêu toàn bộ RQ1/RQ2 là 0 vi phạm ngân sách, 0 job logic hoặc cập nhật Deployment trùng, 0 lần chuyển sai Champion. Kiểm tra tính liên tục bằng probe và ghi rõ độ phân giải lấy mẫu. Đối soát 100% quyết định từ Evidence Snapshot qua Policy, Label Ledger đến Training/Build/Gate và Deployment, ghi lý do cho bước được bỏ qua.

## 9. Đợt 6 — Tổng duyệt và bàn giao

### Kịch bản trình bày dự kiến 12 phút

| Thời lượng | Thao tác trên Web | Nội dung cần chứng minh |
| --- | --- | --- |
| 1 phút | Project → Version → predict | Champion ban đầu và dữ liệu đầu vào |
| 2 phút | CT → Configuration → Overview | B4, quota ba pool, baseline và deadline |
| 2 phút | Experiments → Replay → Step | Một cửa sổ, chi phí nhãn, quyết định hoặc lý do đang chờ |
| 2 phút | CT → Maintenance Runs → Gate | Mở run thật đã hoàn thành, chỉ ra Candidate và Version sau xử lý |
| 2 phút | Experiments → Benchmark | So sánh B4, chi phí và recovery trên hai model |
| 3 phút | Resilience → Timeline → Grafana | Một lần phục hồi, kiểm tra bất biến và bảng năm nhóm lỗi |

### Kiểm tra trước buổi demo

- [ ] Tổng duyệt hai lần bằng tài khoản demo trên trình duyệt mới. Kiểm tra điều hướng, JWT, phân quyền, tải lại trang, mạng và liên kết Grafana. Đo thời gian thật của từng đoạn.
- [ ] Chuẩn bị riêng kỳ tổng duyệt và kỳ bảo vệ. Mỗi kỳ có khóa mới, budget mở, deadline đủ dài, catalog khớp Champion, bundle không có cảnh báo. Pause vẫn tiêu tốn thời gian đến deadline. Stop giữ các khoản đã ghi và thay đổi Champion đã áp dụng.
- [ ] Ghim sẵn một phiên có quyết định, một ca Gate thành công, một ca giữ Champion, một ca rollback và hai báo cáo chính thức. Ghi rõ đoạn đang chạy trực tiếp và đoạn mở lại từ lịch sử. Với cửa sổ dài hoặc node khởi động chậm, chuyển sang lượt đã ghi.
- [ ] Lưu manifest, Git SHA, digest, lệnh tái lập, bảng số liệu, ảnh và video tại nơi kiểm soát quyền. Kiểm tra bản lưu mở được khi mất kết nối. Loại nhãn riêng, token, khóa và URL ký sẵn khỏi tài liệu trình bày.
- [ ] Sau demo, dừng Runner và các phiên thử còn hoạt động, xác minh cleanup, thu hồi quyền tạm, kiểm tra node phát sinh và bảo quản bằng chứng theo thời hạn đã thống nhất.

### Mẫu ghi nhận tiến độ

| Mốc | Người phụ trách | Revision / môi trường | ID hoặc liên kết bằng chứng | Kết quả và tồn đọng |
| --- | --- | --- | --- | --- |
| Pilot và Replay S0 | | | | Chờ thực hiện |
| CT E2E và Gate | | | | Chờ thực hiện |
| Ma trận và recovery RQ1 | | | | Chờ thực hiện |
| Metrics và Web RQ2 | | | | Chờ thực hiện |
| Năm nhóm lỗi và MTTR | | | | Chờ thực hiện |
| Tổng duyệt và bản lưu | | | | Chờ thực hiện |
