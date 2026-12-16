# P0: hợp đồng và phạm vi CT / Replay tự phục vụ

Bản thiết kế P0 của [lộ trình CT và Replay tự phục vụ](ct-replay-self-service-roadmap.md). Rà soát trên `origin/main` `b5245ee1` (đã gồm Đợt 3–5: RQ1 import v2, BAF pilot, IAM node, sửa khóa predict/CT #154, RQ2 resilience #150/#156). Khi tài liệu và code khác nhau, tin code. Mọi `path:line` dưới đây đúng tại revision này.

## 0. Đích nghiệm thu của cả chương trình (P0–P5)

Một tài khoản mới, chỉ dùng trình duyệt, tự làm được:

1. Tạo Project, upload model và deploy.
2. Upload dataset riêng.
3. Cấu hình Continuous Training.
4. Tạo và chạy Replay.
5. Quan sát quyết định HOLD hoặc RETRAIN.
6. Huấn luyện Candidate và chạy Evaluation Gate.
7. Triển khai Version mới.
8. Xem và xuất báo cáo.
9. Xóa toàn bộ tài nguyên đã tạo.

Hai tài khoản khác nhau làm được quy trình này với dữ liệu, quyền và ngân sách độc lập. Không cần tài khoản AWS, Git, SSH, kubectl, Django Admin hay người vận hành thêm Project vào catalog. Đợt nào làm hỏng một trong các điều trên là chưa qua.

## 1. Phạm vi P0 và những gì không đổi

P0 chỉ khóa hợp đồng. **Không đổi hành vi** của CT live, Replay, RQ1 và RQ2. Không có migration PostgreSQL. Không chạm Production hay cluster.

| Thêm mới | Vị trí | Ai dùng |
| --- | --- | --- |
| Roadmap của Hoàng, giữ nguyên | `docs/dev/ct-replay-self-service-roadmap.md` | Cả nhóm |
| Tài liệu này | `docs/dev/ct-replay-self-service-p0-contracts.md` | Cả nhóm |
| 5 JSON Schema tài liệu, 1 schema DTO, 1 schema dùng chung | `services/control-plane/src/common/contracts/schemas/v1/` | P1 (dataset), P2 (policy, recipe), P3 (scenario, report) |
| Validator dùng chung cho form và JSON | `services/control-plane/src/common/contracts/validator.py` | API, Celery task, test |
| Bảng điều kiện chặn từng tính năng | `services/control-plane/src/common/contracts/conditions.py` | `validate`, `preview`, Web |
| Ví dụ hợp lệ, không hợp lệ, DTO, ca RQ1 | `services/control-plane/src/common/contracts/examples/v1/` | FE dựng fixture, test |
| Test hợp đồng | `services/control-plane/src/common/contracts/tests/test_contracts.py` | CI (`pytest src`) |
| Model thứ ba: schema đặc trưng, nguồn dữ liệu, script tải (trainer và Champion do worker `ss-third-model` chứng minh trên Docker) | `models/bank-marketing-hgb/` | P1, P4 |
| Dependency `jsonschema==4.23.0` (cùng bản với `services/model-packager`) | `services/control-plane/requirements.txt` | Validator |

Chưa có import nào trỏ tới package `common.contracts`, nên merge không đổi hành vi. Dependency mới chỉ làm image control-plane build lại khi merge.

## 2. Rà soát phụ thuộc vào quy trình nghiên cứu

### 2.1. Bảng chính

Cột “Đổi nhỏ nhất” là thay đổi tối thiểu để gỡ phụ thuộc, không phải thiết kế đầy đủ của pha đó.

| # | Phụ thuộc | `path:line` | Hiện nay | Đổi nhỏ nhất | Pha |
| --- | --- | --- | --- | --- | --- |
| D1 | Catalog cấu hình trên đĩa | `ct/configuration.py:80-119`, `:91`, `:179-203` | `catalog()` đọc JSON từ `CT_CONFIGURATION_CATALOG` theo UUID Project (`:81-84`), chỉ nhận hai tên model (`:91`), đòi artifact `calibration` khớp checksum ghim trong lock (`:95`), ghép thư mục `automation_snapshot` và `automation_recipe` (`:110-116`). `ConfigurationInput` nhận `lock_id`, `bundle_id`, `snapshot_id`, `recipe_id` là SHA của file (`:29-45`). `activate` gọi `bootstrap.provision` đọc lại chính các file đó. | Tách phần sau `verified_bundle` của `bootstrap.provision` (`ct/bootstrap.py:110-224`) thành hàm nhận `(model_block, bundle, contents)`. Đường mới dựng ba đầu vào đó từ DB (artifact của Version, dataset `ready`, recipe đã phát hành). Đường catalog giữ nguyên để mở lại RQ1. | P2 |
| D2 | Pilot lock làm khung cho mọi policy | `ct/bootstrap.py:100-107`, `:133`; người đọc `ct/policy.py:107`, `:187`, `ct/gate.py:54`, `ct/quality.py:21`, `ct/publication.py:165`, `experiments/replay_sessions.py:87` | `provision` ghi `config["pilot_model"]` (khối model trong lock) và `config["pilot_lock_sha256"]`. Năm module CT đọc khối này, `configuration_issue` từ chối policy không có `pilot_lock_sha256`. Lock là JSON soạn tay trước. | Giữ nguyên tên khóa `pilot_model`. Revision mới ghi khối cùng hình dạng, sinh từ policy doc theo bảng ánh xạ ở §4.4, và ghi checksum revision vào `pilot_lock_sha256` cùng `config["origin"]`. Sửa `replay_sessions.py:87` chấp nhận cả hai nguồn. Đổi tên khóa để sau. | P2 |
| D3 | Bộ đọc bundle RQ1 | `experiments/replay_bundle.py:22`, `:47-53`, `:56-98`, `:111-175` | Catalog từ `RQ1_REPLAY_CATALOG` (`:47-53`). `approved()` khóa vào digest thiết kế `DESIGN` (`:22`, `:58-60`), episode đúng bốn đoạn `model/seed/scenario/variant` (`:62-66`), quy tắc riêng BAF/Diabetes (`:158-165`). `validate()` đòi CSV có cột `sample_id, *features, probability, observed_at` (`:127`), `observed_at = clock_start + tick` (`:139`), mỗi cửa sổ khớp `membership_sha256`, và thời điểm mô phỏng kết thúc phải trước `now` (`:156`). | Giữ `replay_bundle.py` nguyên làm bộ đọc RQ1. Thêm bộ kiểm tra dataset chung cho dataset `ready` (cột theo `dataset.schema.json`, thứ tự theo `event_time`, cửa sổ cắt theo `policy.window.size_rows`). Dùng lại phép cắt cửa sổ và `pool_and_rank`. | P1, P3 |
| D4 | Dựng PredictionRecord từ xác suất có sẵn | `experiments/replay_input.py:145-194` (`:152-160`), `:141-142`, `:29-76` | `register_next` đọc `probability` từ CSV (`:152-153`), gán `positive_class_probability=score` (`:159`), nhãn lớp theo ngưỡng trong manifest (`:160`). ID là `uuid5(project.public_id, f"{bundle_id}:{key}")` (`:141-142`), nên chạy lại cùng bundle sinh cùng ID. `_ready` đối chiếu mọi ghim với manifest, kể cả `transformer_sha256` tùy chọn (`:60-61`). | Thêm `score_window()` gọi route predict của Version đã ghim theo batch và ghi `PredictionRecord` với `uuid5(session.public_id, sample_key)` (§7). Chọn bằng `scoring.source` của scenario. `register_next` giữ cho nguồn `recorded_probability`. | P3 |
| D5 | Evaluator nạp bundle lúc khởi động | `replay/ct_evaluator.py:21-35`, `:149-169`, `:143`, `:65-71` | `--bundle PUBLIC RESTRICTED` lặp lại (`:151`). `Delivery` tải nhãn từ thư mục khi khởi động (`:22-35`), tra theo `manifest.sha256` (`:160`). Thêm dataset là thêm đối số và mount rồi restart Pod. `BoundedSemaphore(4)` cho cả tiến trình (`:143`). **Token trong RAM không còn là lỗ hổng:** mất token trả `428` (`:70-71`) và API cấp lại (`replay_input.py:258-271`). | Evaluator nhận trong yêu cầu đã ký HMAC một tham chiếu nhãn `{dataset_id, labels_sha256}`. Control Plane cấp presigned GET ngắn hạn cho đúng đối tượng. Evaluator tải, kiểm digest, giữ cache LRU theo digest. Không cần đối số `--bundle` hay quyền S3 cho Pod. | P3 |
| D6 | Recipe, flavor, tên output gắn model | `ct/datasets.py:16-17`, `:46-93`, `:96-104`, `:138-175`; `ct/pipeline.py:71-73`, `:75-87`, `:124`, `:126`, `:146-176`; `ct/bootstrap.py:158` | `PARTITIONS` và `RECIPE_FILES` cố định (`datasets.py:16-17`). `provision_recipe` đọc thư mục trên đĩa, đòi digest manifest bằng `snapshot_id` trong lock (`:49-50`) và `feature_schema.json` khớp ghim (`:84-85`). `prepared_config` gán cứng `train_csv, retrain_csv, validation_csv, calibration_csv, report_csv` và nhánh `baf-mlp` (`:99-104`). `pipeline.py:71` chọn `pytorch` nếu `policy["model"] == "baf-mlp"`, `:150-154` chọn tên output `model.pt` + `preprocessor.skops` hay `model.joblib`. `bootstrap.py:158` chọn profile `large` theo tên. | Thay `policy["model"] == "baf-mlp"` bằng `recipe.flavor`. `names` ở `select_training_outputs` lấy từ `recipe.outputs`. `prepared_config` lấy khóa từ `recipe.inputs[].config_key`. Recipe doc ở §4 mang đủ ba thứ. | P4 |
| D7 | Quyền demo của Replay API | `experiments/replay_api.py:16-18`, `experiments/models.py:143`, `experiments/tasks.py:142`, `experiments/management/commands/grant_demo_research_access.py:23`, `experiments/replay_sessions.py:32-33`, `replay_input.py:32` | `ReplayAccess` đòi quyền Django toàn cục `experiments.control_replay` do lệnh quản trị cấp. Tài khoản mới không có quyền này nên bị 403. Phần kiểm tra lại trong tác vụ nền **đã có** (`tasks.py:142`). Chủ Project và `access_mode == "private"` đã được kiểm (`replay_sessions.py:32-33`, `replay_input.py:32`). | Một hàm `can_replay(user, project)` dùng ở `ReplayAccess` và `tasks.py:142`. Điều kiện: chủ Project, Project private, cờ quyền theo gói. Lưu cờ gói là việc của P3 (cần migration). Cho tới lúc đó cờ cấu hình đủ để mở cho tài khoản thử. | P3 |
| D8 | IAM theo từng archive | `replay/production_bundle.py:121-129`, `k8s/workloads/overlays/production/control-plane/replay/api-patch.yaml:8-32`, `worker-patch.yaml:8`, `evaluator.yaml:26-51`, `:90-93` | `fetch()` dùng chuỗi credential mặc định của boto3, nghĩa là IAM role của worker node (quyết định 15/12), đọc `research/rq1/phase2/{kind}/{sha}.tar.gz` trong `RQ1_BUCKET`. Nhãn Diabetes nằm trong Secret `rq1-diabetes-s0-labels`, nhãn BAF trong PVC EBS `rq1-baf-s3-restricted`. Hệ quả đã ghi nhận: mọi Pod trên worker đọc được bucket, kể cả nhãn riêng. | Dataset tự phục vụ nằm ở tiền tố tenant/Project (`project_prefix(...)`, đã dùng ở `ct/bootstrap.py` và `ct/datasets.py:141`). Không thêm IAM cho dataset. Control Plane (đã có quyền S3) cấp presigned URL ngắn hạn cho Evaluator và Training Runner (xem D5). Trước khi mở cho tenant độc lập: chứng minh Pod chạy code người dùng không lấy được quyền node. | P1, P3 |

### 2.2. Roadmap mục 2 đã lệch so với code sau Đợt 3–5

| Dòng roadmap | Thực tế tại `b5245ee1` |
| --- | --- |
| “Evaluator… lưu token trong RAM, khôi phục giao feedback sau restart” | Phần khôi phục đã có bằng `428` và cấp lại token (D5). Còn lại là danh sách bundle cố định lúc khởi động. |
| (Đợt 2 ghi cần `ThreadingHTTPServer`, `/healthz`, URL từ biến môi trường) | Đã xong: `ct_evaluator.py:9`, `:105-112`, `:142`, `:154`. |
| “Replay API yêu cầu quyền demo ngoài điều kiện chủ Project… kiểm tra lại ở cả API lẫn tác vụ nền” | Kiểm tra nền đã có (`tasks.py:142`). Cái còn thiếu là nguồn của quyền (D7). |
| “Giữ giới hạn một Replay đang hoạt động mỗi Project” | Đã có ràng buộc DB `one_active_replay_per_project` (`experiments/models.py:146`) và kiểm tra `busy` trong `replay_sessions.bundles()`. |

### 2.3. Roadmap bỏ sót

| # | Phát hiện | Bằng chứng | Hệ quả và đề xuất |
| --- | --- | --- | --- |
| N1 | **Contract calibration yêu cầu `decision_function`, nên Random Forest chưa phục vụ được.** Vì vậy model thứ ba là `HistGradientBoostingClassifier` (có `decision_function`), không phải Random Forest. | `services/model-packager/src/mlops_calibration.py:84-87` (`check_binary_estimator`), `services/machine-learning-serving/src/inference.py:56`. CT yêu cầu artifact calibration (`ct/configuration.py:95`, `experiments/replay_input.py:62`). | Mô hình chỉ có `predict_proba` (Random Forest) cần nguồn điểm `predict_proba_logit` ở ba chỗ: `read_calibration`, `check_binary_estimator`, `run_calibrated_inference`. Ghi là việc **sau** (Q1), không chặn P1–P3. Recipe schema giữ `calibration.score_source` và validator trả cảnh báo `serving_score_source_unsupported` cho giá trị chưa được serving hỗ trợ. |
| N2 | Khối `pilot_model` là hợp đồng ngầm của năm module CT. | D2 | Giữ hình dạng, sinh từ policy doc. Đây là lý do tên trường trong `policy.schema.json` ánh xạ 1:1 (§4.4). |
| N3 | Thời gian mô phỏng phải nằm trong quá khứ. Chạy lại cùng dataset trong một Project va chạm. | `ct/bootstrap.py:236` (`end > now` bị từ chối), `experiments/replay_bundle.py:156`, `ct/bootstrap.py:249-256` (so khớp `PredictionRecord` theo khoảng `observed_at` của Version) | Validator chặn `event_time_in_future`. “Chạy lại” dùng execution policy, episode, budget và ID dự đoán gắn session nên không va chạm (§7.2). |
| N4 | Không có khái niệm hạn mức compute. | `LabelBudget` chỉ có quota nhãn (`ct/models/labeling.py:7-26`). Quota training theo chủ sở hữu nằm ở `apps/training/resources/quota` (`pipeline.py:110-112`), không gắn với CT. | Policy có khối `compute_budget` tách khỏi `label_budget`. P2 cần chỗ lưu (migration) và kiểm tra trước khi giữ chỗ. |
| N5 | `ReplaySession` ghim vào `MaintenancePolicy` (FK, `experiments/models.py:107`) và Project chỉ có một policy hoạt động (`ct/configuration.py:144`). `provision` tạo policy mới mỗi lần đổi (`ct/bootstrap.py:200-215`). | | Revision bất biến cần bảng riêng và FK mới trong `ReplaySession`. Migration thuộc P2/P3. |
| N6 | Replay ghi `PredictionRecord` vào chính bảng và Champion của Project live. | `experiments/replay_input.py:154-185` | Giám sát live đọc cùng bảng. Cô lập thật cần cờ phạm vi trên bản ghi (migration) hoặc Project thử riêng. Scenario schema ép `isolation: "isolated"`. |
| N7 | Predict batch của Replay cạnh tranh khóa với CT. | PR #154 đổi `project_lock` sang `FOR NO KEY UPDATE`. Đăng ký build, rollout, cutover vẫn `FOR UPDATE`. | P3 phải giới hạn `scoring.batch_size ≤ 1000`, `max_concurrency ≤ 8` (đã ràng buộc trong schema) và thử cutover dưới tải predict. |
| N8 | Recipe và config của trainer là tệp phẳng. | `ct/datasets.py:153-162` ghi zip với tên phẳng. | Schema ép tên tệp phẳng (`filename`), không có thư mục con. |
| N9 | Dataset RQ1 là snapshot niêm phong nhiều tệp. Schema mới mô tả một CSV và các split bên trong. | `models/dataset_snapshot.py`, `ct/datasets.py:16` | Nhập snapshot RQ1 vào mô hình mới cần quyết định riêng (câu hỏi mở Q4). |
| N10 | Tên model còn trong công cụ vận hành và FE. | `registry/management/commands/verify_champion_checksums.py:20`, `web/src/features/experiments/pages/BenchmarkPage.tsx`, `web/src/features/experiments/i18n/*.ts` | Rủi ro thấp, không chặn luồng tự phục vụ. |
| N11 | `record_only` cần cờ trong execution policy. | `ct/policy.py:106-124`: `collect()` tạo `MaintenanceRun` ngay khi đủ nhãn retrain. | Cờ `execution_mode` trong config thực thi, `collect()` dừng ở quyết định. Test “0 job, 0 cutover” ở P3 (§7.3). |

## 3. Model thứ ba: HistGradientBoosting nhị phân trên Bank Marketing

### 3.1. Lựa chọn

| Mục | Giá trị |
| --- | --- |
| Thuật toán | `sklearn.ensemble.HistGradientBoostingClassifier`, nhị phân (flavor `sklearn`, `algorithm: hist_gradient_boosting`). Có `decision_function`, nên dùng Platt như Diabetes mà không đổi serving. Cây ensemble khác họ tuyến tính của Diabetes và MLP của BAF. |
| Dữ liệu | UCI Bank Marketing, tệp `bank-additional-full.csv` |
| Trang nguồn | https://archive.ics.uci.edu/dataset/222/bank+marketing |
| URL tải | https://archive.ics.uci.edu/static/public/222/bank+marketing.zip |
| Giấy phép | CC BY 4.0 (`https://creativecommons.org/licenses/by/4.0/legalcode`). Ghi nguồn: Moro, Rita, Cortez (2014), DOI 10.24432/C5K306. Dữ liệu không đưa vào Git. |
| Kích thước | zip 1.023.843 byte; CSV 5.834.924 byte; 41.188 dòng; 21 cột |
| SHA-256 zip | `e0bf5f5de5b846e2f18e9d90606637267d46dfa260e0f17bb12e605db5efbeb4` |
| SHA-256 zip lồng `bank-additional.zip` | `a607b5edab6c6c75ce09c39142a77702c38123bd5aa7ae89a63503bbe17d65cd` |
| SHA-256 CSV | `74adfc578bf77a7ff4bb1ba4a9f8709d9e3c6907342959c2c8416847e0afb4d8` |
| Cột nhãn | `y`, dương = `yes`, âm = `no`. Tỷ lệ dương 4.640 / 41.188 = 11,3%. |
| Cột thời gian / thứ tự | Không có cột thời gian. UCI ghi tệp “ordered by date (May 2008 to November 2010)”. **Quy tắc thứ tự: chỉ số dòng trong tệp** là `sample_id` và thứ tự sự kiện (`event_time.mode = row_order`). Đồng hồ mô phỏng sinh từ `event_clock` của scenario. |
| Bỏ cột | `duration` (UCI nêu chỉ biết sau cuộc gọi, rò rỉ nhãn). Còn 19 feature: 9 số, 10 phân loại. |
| Chia tập | Băm xác định `stable_hash(445, "split", row_index) mod 100`: train 0–40, validation 40–50, calibration 50–60, reference 60–70, historical_holdout 70–80, replay 80–100 (xem dataset example). Số dòng: 16.579 / 4.064 / 4.203 / 4.141 / 4.081 / 8.120. |
| Tải và kiểm | `python models/bank-marketing-hgb/scripts/fetch_bank_marketing.py` ghi vào `data/third-model/bank-marketing/` (đã nằm trong `.gitignore` qua `data/` và `*.csv`). Kiểm SHA-256 zip, zip lồng và CSV, chỉ đọc đúng một thành viên đã biết. |

### 3.2. Vì sao hợp

- **Không dùng trong RQ1.** RQ1 dùng BAF, Diabetes (và NIDS ngoài ma trận CT). Bank Marketing khác miền, khác nguồn, khác giấy phép.
- **Giấy phép rõ**, dung lượng 5,8 MB nên chạy được trong Docker và CI.
- **Khác hai model cũ về thuật toán** (cây boosting trên đặc trưng hỗn hợp số và phân loại) nhưng **đi qua đúng đường calibration hiện có**: `decision_function` và Platt. Random Forest bị loại vì lý do N1.
- **Có dịch chuyển tự nhiên.** Tỷ lệ dương theo thứ tự tệp tăng từ 2,8% (đầu) lên 45,9% (cuối), cùng lúc các biến kinh tế vĩ mô (`euribor3m`, `nr.employed`) đổi vùng giá trị. Không cần chèn nhiễu nhân tạo.
- **Quy mô khớp B4 mà không phải sửa tham số:** tỷ lệ dương gần Diabetes (11,3% so với 11,2%), nên dùng cùng cỡ cửa sổ nhỏ.

### 3.3. Đã thử gì (thử nhanh, không nằm trong repo)

Thử trong container `mlops-paas-control-plane` (scikit-learn 1.10.0): `HistGradientBoostingClassifier(max_iter=200, learning_rate=0.05, max_leaf_nodes=15, min_samples_leaf=40, class_weight="balanced", early_stopping=False, random_state=445)`, one-hot cho 10 cột phân loại, huấn luyện trên split `initial_train`. Đây là thử nhanh để chọn dữ liệu và cỡ cửa sổ, **không** phải trainer. Trainer, hiệu chuẩn Platt, deploy và predict end to end do worker `ss-third-model` chứng minh và là nguồn đúng cho các số đó.

| Tập | Dòng | Dương | ROC AUC | Average Precision |
| --- | ---: | ---: | ---: | ---: |
| validation | 4.064 | 457 | 0,832 | 0,512 |
| calibration | 4.203 | 471 | 0,799 | 0,479 |
| reference | 4.141 | 451 | 0,791 | 0,423 |
| historical_holdout | 4.081 | 448 | 0,795 | 0,451 |
| replay | 8.120 | 924 | 0,790 | 0,477 |

Replay 8.120 dòng, cửa sổ 500 dòng cho 17 cửa sổ (16 đầy, một cửa sổ 120 dòng). Sai số đo ở ngưỡng 0,5 trên xác suất chưa hiệu chuẩn: cửa sổ 1–11 trong khoảng 2,4–8,6%, từ cửa sổ 12 là 45%, 15%, 25%, 58%, 48%, 43%. Sai số reference là 16,3%. Đây là dịch chuyển tiên nghiệm lớp mà audit có thể phát hiện (cửa sổ 12 là bội của `audit_k = 3`). Kết quả này **chưa** nói B4 sẽ chọn RETRAIN hay HOLD. Việc đó do P3 đo.

### 3.4. Hạn chế phải nêu khi dùng

1. Split băm nội suy được chấp nhận để chứng minh nền tảng tổng quát hóa sang model và dữ liệu thứ ba. Các tập có thể cùng chứa những chế độ kinh tế của tệp, nên kết quả thuộc phần nghiệm thu nền tảng và không dùng để so sánh với kết quả khóa luận. Thử chia theo thời gian với Random Forest (huấn luyện trên 10.000–24.000 dòng đầu, kiểm trên phần sau) cho AUC 0,36–0,60 khi các biến vĩ mô nằm ngoài miền huấn luyện.
2. Thứ tự dòng là thứ tự ngày theo mô tả của UCI nhưng không có dấu thời gian. Không dùng để kết luận về thời gian thực.
3. 12 dòng trùng và 10.700 dòng có giá trị `unknown`. Giữ nguyên, `sample_id` là chỉ số dòng nên các dòng trùng vẫn phân biệt.
4. Champion AUC ≈ 0,8 là vừa phải. Đủ để quan sát suy giảm, không dùng để so với kết quả KLTN.

## 4. Schema có phiên bản

### 4.1. Danh sách

| Schema | `kind` | Ai viết | Vai trò |
| --- | --- | --- | --- |
| `dataset.schema.json` | `dataset` | Người dùng (Web) | Ánh xạ một CSV: feature, nhãn, nhóm, đồng hồ sự kiện, các split theo mục đích, giới hạn |
| `policy.schema.json` | `ct.policy` | Người dùng | Một revision policy B4: cửa sổ, audit, ngưỡng, retrain, gate, ngân sách nhãn, giới hạn chạy, ngân sách compute, cutover |
| `recipe.schema.json` | `training.recipe` | Người dùng | Hợp đồng input và output của một Training Job. Mã nằm trong Workspace snapshot |
| `scenario.schema.json` | `replay.scenario` | Người dùng | Một lượt Replay: ghim, hai đồng hồ mô phỏng, nhịp, giới hạn |
| `report.schema.json` | `replay.report` | Nền tảng | Xuất báo cáo từng phiên. Không upload |
| `api.schema.json` | (không có) | Nền tảng | 18 DTO yêu cầu và phản hồi của P1–P3 |
| `common.schema.json` | (không có) | | `uuid`, `sha256`, `timestamp`, `identifier`, `filename`, `issue`, `blocked_feature`… |

Mọi tài liệu có `kind` và `schema_version: 1`. `$id` dạng `https://contracts.mlops-paas.internal/v1/<tên>.schema.json`, chỉ để tham chiếu chéo, không bao giờ được tải qua mạng (validator nạp từ đĩa). `additionalProperties: false` ở mọi đối tượng. Khi đổi không tương thích, thêm `schemas/v2/` và `schema_version: 2`, giữ v1 để đọc revision cũ.

### 4.2. Validator: một đường cho form và JSON

```text
Form (DRF serializer)  ─┐
                        ├─ dict ─► validate(document, now=...) ─► Result(errors, warnings)
JSON editor / import   ─┘          ▲
 load_json(text)  ─────────────────┘ từ chối khóa trùng, NaN/Infinity, quá 256 KiB, sâu hơn 12 tầng
```

- `validate()` kiểm theo thứ tự: `kind` và `schema_version` → quét nội dung bị cấm → JSON Schema → quy tắc ngữ nghĩa theo `kind`. Quy tắc ngữ nghĩa chỉ chạy khi phần cấu trúc sạch.
- `Issue` có `code`, `path` (JSON Pointer vào tài liệu gửi lên), `message`. Cùng một lỗi trả cùng `code` và `path` dù đến từ form hay JSON, nên FE tô đúng ô.
- `validate_dto(name, payload)` kiểm DTO. Tên kết thúc bằng `Request` còn bị quét nội dung bị cấm. Phần `document` lồng trong DTO được kiểm ngữ nghĩa với tiền tố `/document`.
- `unbound(document)` trả các ô ghim còn `null`. Bản xuất (export) để toàn bộ ô ghim là `null`, nên nhập sang Project khác bắt buộc ánh xạ lại Version và dataset trước khi publish.
- `checksum(document)` là SHA-256 của canonical JSON (`ct_statistics.canonical_json`), không phụ thuộc thứ tự khóa. Revision lưu giá trị này.

### 4.3. Chặn đường dẫn nội bộ, URI tùy ý, secret và lệnh

Có hai lớp:

1. **Từ vựng đóng.** Schema không có trường chuỗi tự do nào mở được tệp hay chạy được. Định danh phải khớp `identifier` hoặc `filename` (không `/`, `\`, `:`, khoảng trắng, `..`). Tham chiếu tài nguyên chỉ là UUID hoặc SHA-256. Mã của người dùng ở trong Workspace snapshot, **không** trong tài liệu. `hyperparameters` chỉ nhận số, bool, null hoặc chuỗi `[A-Za-z0-9_.-]` tối đa 64 ký tự.
2. **Quét nội dung** (`validator.forbidden`) trên mọi khóa và chuỗi:

| Mã | Bắt cái gì | Ví dụ bị chặn |
| --- | --- | --- |
| `forbidden_secret` | Khóa chứa `secret`, `password`, `token`, `api_key`, `credential`, `private_key`, `authorization`, `access_key`. Giá trị: `AKIA…`, `-----BEGIN … PRIVATE KEY-----`, JWT, `Bearer …`, `password=…` | `{"api_key": "x"}` |
| `forbidden_uri` | `scheme://`, `data:`, `file:`, `javascript:`, `mailto:`, `blob:` | `s3://bucket/key`, `https://…/a.csv` |
| `forbidden_path` | `/`, `\`, bắt đầu `~`, `C:`, đoạn `..` | `/etc/passwd`, `../train.py` |
| `forbidden_command` | Ký tự `; | & \` $ < >` và xuống dòng. Từ đầu là `rm`, `curl`, `bash`, `python`, `kubectl`, `docker`, `git`… theo sau khoảng trắng | `python train.py`, `a; b` |

Trường văn bản hiển thị (`title`, `description`, `positive`, `negative`, `message`, `hint`) cho phép `/` và dấu câu vì chỉ được hiển thị, nhưng vẫn bị chặn `forbidden_secret` và `forbidden_uri`. Frontend phải render chúng dưới dạng text. Quét theo mẫu không thay thế được cách đóng từ vựng: nó bắt lỗi dễ và cho thông báo rõ, không phải lớp chống tấn công duy nhất. Secret dạng ngẫu nhiên không có tiền tố nhận ra được sẽ qua được quét, nhưng cũng không có ô chuỗi tự do nào để chứa nó ngoài văn bản hiển thị.

Khi một giá trị bị `forbidden_*`, lỗi cấu trúc cùng đường dẫn bị bỏ để người dùng chỉ thấy một thông báo.

### 4.4. Ánh xạ policy doc sang khối `pilot_model` hiện có (D2)

| `ct.policy` | `config["pilot_model"]` / `config` | Ghi chú |
| --- | --- | --- |
| `window.size_rows` | `window_size` | Tối đa 20.000 (`ct/evidence.py:18`, `MAX_ROWS`) |
| `window.duration_seconds`, `grace_seconds` | `config["window_seconds"]`, `["grace_seconds"]` | Chỉ mode `live` (đồng hồ hệ thống) |
| `audit.every_n_windows`, `first_round_rows`, `second_round_rows` | `audit_k`, `m1`, `m2` | |
| `thresholds.*` | `delta_keep`, `delta_harm`, `tau_disagree`, `min_positive_labels` | |
| `retrain.min_rows`, `min_positives` | `retrain.rows`, `retrain.positives` | `support()` ở `ct/policy.py:73-75` |
| `gate.metric`, `min_rows`, `min_positives` | `gate.metric`, `gate.rows`, `gate.positives` | |
| `gate.minimum_primary_improvement`, `historical_*` | `config["gate_limits"]` | Hiện lấy từ `lock["gate"]` |
| `label_budget.pool_percent`, `collection_percent` | `config["pool_percent"]`, `lock["collection_quota_percent"]` | |
| `label_budget.quota` | `config["quota"]`, `LabelBudget.*_quota` | `auto` dùng `nominal_quota()` rồi bị chặn bởi số mẫu từng pool |
| `seed` | `config["seed"]` | |
| `run_limits.deadline_at` | `config["deadline"]`, `LabelBudget.deadline_at` | Đồng hồ hệ thống |
| `compute_budget` | (chưa có chỗ lưu, N4) | |
| `cutover.mode` | (chưa có, P4) | Chỉ CT live. Replay không bao giờ chuyển traffic |
| `scenario.execution_mode` | `config["execution_mode"]` của execution policy (mới, N11) | `record_only` hoặc `candidate_only` |

Số liệu từ `champion` (calibration, ngưỡng, class mapping, checksum artifact) **không** nằm trong policy doc. P2 điền chúng từ artifact của Version đã ghim, như `provision` làm hôm nay từ lock.

### 4.5. Ví dụ

Mọi `kind` có một ví dụ hợp lệ cho từng model và một tệp ví dụ lỗi nhiều ca. Thư mục `examples/v1/`:

| Đường dẫn | Nội dung |
| --- | --- |
| `valid/<kind>.<model>.json` | 15 tệp: 5 loại × `baf-mlp`, `diabetes-logreg`, `bank-marketing-hgb` |
| `invalid/<kind>.json` | 13 ca dataset, 12 policy, 11 recipe, 10 scenario, 9 report. Mỗi ca ghi `expect: [{code, path}]` |
| `dto/valid.json`, `dto/invalid.json` | Một payload hợp lệ cho mỗi trong 18 DTO, 15 ca lỗi |
| `reference/rq1-diabetes-s0-1701.json` | Ca đối chiếu RQ1 (§10.2) |

Mã lỗi: `missing_field`, `unknown_field`, `invalid_type`, `invalid_value`, `invalid_format`, `out_of_range`, `duplicate_item`, `forbidden_path|uri|secret|command`, `unsupported_version`, `unknown_kind`, và các mã ngữ nghĩa (`feature_mismatch`, `column_conflict`, `duplicate_purpose`, `split_rule_unsupported`, `empty_range`, `percent_sum`, `quota_total`, `threshold_order`, `positives_exceed_rows`, `calibration_mismatch`, `output_mismatch`, `duplicate_output`, `conflicting_field`, `event_time_in_future`, `window_order`, `ledger_overdrawn`, `recovery_inconsistent`).

Ví dụ BAF và Diabetes dùng đúng tham số trong `replay/pilot-config.lock.json` (test đối chiếu từng giá trị). Ví dụ dataset BAF/Diabetes mô tả tệp CSV tải lên theo luồng mới. Snapshot RQ1 niêm phong vẫn là nguồn chuẩn cho RQ1.

## 5. Bảng điều kiện

Một bảng dữ liệu duy nhất trong `conditions.py` (`INPUTS`, `RULES`, `blocked()`), dùng chung cho `validate`, `preview` và Web. Thiếu một đầu vào chỉ chặn đúng các tính năng cần nó. Tính năng phía sau chịu chặn theo tính năng phía trước (`blocked_by_<feature>`). Cho phép Replay trước khi cấu hình retrain: `replay`, `quality`, `decision` không đòi recipe. `blocked(available, requested=...)` chỉ báo các tính năng mà `execution_mode` yêu cầu (`REQUESTED`): scenario `record_only` không bao giờ bị báo thiếu recipe hay `deploy_permission`.

### 5.1. Replay

| Đầu vào (mã) | Cần để | Thiếu thì chặn | Web cho người dùng làm gì |
| --- | --- | --- | --- |
| `policy_published` | Chọn revision đã ghim | `replay` | Tạo policy từ mẫu B4 rồi phát hành |
| `run_limits` | Trần dòng, cửa sổ, predict, thời gian | `replay` | Đặt giới hạn trên scenario |
| `champion_serving` | Chấm bằng Version thật | `replay` | Deploy model |
| `input_schema_match` | Feature của dataset khớp input schema của Version | `replay` | Sửa ánh xạ cột |
| `class_mapping_match` | Nhãn dương/âm khớp class mapping nhị phân của Version | `replay` | Sửa nhãn dương/âm |
| `dataset_replay` | Split `replay` đã `ready` với thứ tự sự kiện | `replay` | Upload hoặc chọn dataset |

### 5.2. Chất lượng

| Số đo | Đầu vào | Thiếu thì | Hiển thị |
| --- | --- | --- | --- |
| Drift (Evidently) | Feature của reference (không cần nhãn) | Không có tín hiệu drift | “Chưa có reference” |
| Ước lượng CBPE | `champion_probability`, `threshold` (không cần nhãn) | `quality` bị chặn | `null`, không phải 0 |
| Ước lượng ATC | `dataset_calibration` có nhãn đủ hai lớp, `threshold` | `quality` bị chặn | `null` |
| Sai số quan sát (audit) | Nhãn do `dataset_labels` cấp qua quota `verify`, cộng đồng hồ nhãn | `decision` bị chặn | “Chưa đủ nhãn” |
| Baseline | `baseline_computed` (job tính trên reference qua Version đã ghim) | `quality` bị chặn | “Đang tính baseline” hoặc “Cần tính lại” khi Champion đổi |
| Số đo Gate | ≥ `gate.min_rows` nhãn với ≥ `gate.min_positives` dương và cả hai lớp (`support()`), cộng `historical_holdout` | `gate` bị chặn | Nêu thiếu bao nhiêu nhãn |
| Recovery | Đủ cửa sổ sau cutover bằng Version mới | `recovery.status = not_enough_windows` | “Chưa đủ cửa sổ”, không điền số |

### 5.3. Retrain

| Đầu vào | Thiếu thì chặn | Ghi chú |
| --- | --- | --- |
| `decision` (quyết định RETRAIN) | `retrain` | Mặc định HOLD |
| `recipe_published` (recipe phát hành và chạy thử) | `retrain`, `gate`, `cutover` | Replay vẫn chạy |
| `dataset_train` (initial_train, validation) | `retrain` | |
| `compute_budget` (số job, vCPU-giây, dung lượng profile) | `retrain` | `ct/configuration.py:62-67` đã có `profiles()` |
| Quota nhãn `train` đủ hỗ trợ (`support`) | `retrain` | `ct/policy.py:112-113` |
| `dataset_gate_holdout` | `gate` | Chỉ cấp dữ liệu Gate cho bước đánh giá, không đưa vào recipe (`recipe.inputs[].role` không có `gate`) |

### 5.4. Cutover

| Đầu vào | Thiếu thì chặn | Ghi chú |
| --- | --- | --- |
| `gate` đạt | `cutover` | |
| `deploy_permission` | `cutover` | `cutover.mode`: `stop_at_candidate` (mặc định thử nghiệm), `manual_approval`, `automatic` |
| `previous_deployment_healthy` | `cutover` | Để rollback (`ct/pipeline.py:314-321`) |
| Champion và revision không đổi dưới khóa | Hủy run `superseded` | `publication.expected` (`ct/pipeline.py:301-302`) |

Cấu hình thử và Replay chỉ ghi quyết định, không chạm Champion live.

## 6. Hai đồng hồ

| Đồng hồ | Dùng cho | Trường |
| --- | --- | --- |
| **Thời gian sự kiện** (mô phỏng) | Vị trí của mẫu trên trục thời gian | `dataset.columns.event_time`; `scenario.event_clock.start_at`, `seconds_per_sample`; `windows[].starts_at/ends_at` của báo cáo; `PredictionRecord.observed_at`; `pins.event_clock_start` |
| **Thời điểm nhãn đến** (mô phỏng) | Lúc nhãn của mẫu trở nên dùng được | `dataset.columns.label_time`; `scenario.label_clock.*`; `labels_observed` của cửa sổ |
| **Đồng hồ hệ thống** (wall) | Hạn thật, chi phí, thời gian chạy | `policy.run_limits.*`, `compute_budget`, `window.duration_seconds/grace_seconds` (chỉ `live`); `scenario.pace.window_wall_seconds`, `limits.deadline_at/max_wall_seconds`; `expires_at` của yêu cầu nhãn và upload; `created_at`, `generated_at`; `report.cost.*` |

Quy tắc:

1. Không bao giờ so sánh thời gian sự kiện với wall-clock, trừ hai chỗ có sẵn: (a) thời điểm kết thúc mô phỏng phải trước `now` (`ct/bootstrap.py:236`), validator báo `event_time_in_future` khi biết `now`; (b) cầu nối nhãn bên dưới.
2. **Cầu nối giữa hai đồng hồ** là `pace.window_wall_seconds` (hiện là `payload["window_seconds"]`). Evaluator đổi thời gian thật trôi qua kể từ lúc niêm phong cửa sổ thành tick mô phỏng: `tick = window.end + floor(elapsed_wall × window_size / window_seconds)` (`replay/ct_evaluator.py:60-61`). Nhãn dùng được khi `available_at ≤ tick`.
3. Pause dừng cấp cửa sổ mới nhưng đồng hồ hệ thống vẫn chạy đến hạn (`rq1-rq2-demo-roadmap.md` §9).
4. Mode `live` dùng một đồng hồ: sự kiện là thời điểm thật.
5. Hạn mức nhãn (quota) và hạn mức compute là hai thứ khác nhau và nằm ở hai khối khác nhau (`label_budget`, `compute_budget`).

## 7. Revision bất biến, thực thi riêng cho mỗi lần chạy, chế độ record-only

### 7.1. Ba lớp, ba vòng đời

| Lớp | Đối tượng | Tạo khi | Đổi được không | Lưu ở |
| --- | --- | --- | --- | --- |
| Ý định | Policy revision `published` / `superseded` | publish | **Không bao giờ.** Sửa là copy sang `draft` mới có `parent_revision_id`. `PUT` lên revision không phải `draft` trả `409 revision_immutable`. DTO có cờ `immutable` bằng `state ∈ {published, superseded}` | Bảng revision (P2, migration mới) |
| Ý định | Dataset `ready` | complete + validate | Không. Đổi mapping sau đó tạo dataset mới | Bảng dataset (P1) |
| Thực thi | **Execution policy** | tạo session | Không. Sinh từ revision, ghim Version, dataset digest, seed và `execution_mode`. Ghi checksum | `ct.MaintenancePolicy` (đã có) |
| Thực thi | **Episode** và **LabelBudget** | tạo session | Chỉ ledger (held/used) | `ct.LabelBudget`, `UniqueConstraint(project, episode_key)` |
| Thực thi | **ID mẫu theo session** | chấm cửa sổ | Không | `PredictionRecord.public_id = uuid5(session.public_id, sample_key)`, thay cho `uuid5(project.public_id, bundle_id:key)` ở `replay_input.py:141-142` |
| Kết quả | Báo cáo | session kết thúc | Không (sinh lại từ session) | |

### 7.2. Run again

- Tạo một **session mới** từ cùng scenario, `rerun_of_session_id` trỏ session gốc, `run_number = gốc + 1`. Chỉ cho khi session gốc đã `stopped`, `completed` hoặc `failed`.
- Mỗi lần có **execution policy, episode, budget mới**: `execution.policy_id`, `execution.episode_key = replay-<session id>`, `execution.budget_id`. Cùng revision, cùng dataset digest, cùng Version đã ghim. Version đã bị xóa hoặc thay thì dừng với lý do rõ, không tự chọn Version khác.
- ID mẫu theo session nên hai lần chạy cùng dataset không va chạm trên `PredictionRecord`, và bước chặn trùng khoảng thời gian (N3) chỉ còn tính trong phạm vi policy thực thi của session. Ledger bắt đầu rỗng.
- Một Project vẫn chỉ có một session chưa kết thúc (`one_active_replay_per_project`) và một execution policy hoạt động (như `provision()` hiện nay: khóa policy cũ rồi tạo bản mới).
- **Tạo session là idempotent.** Cùng `Idempotency-Key` và cùng body trả lại đúng session đã tạo (không sinh execution thứ hai). Cùng khóa khác body trả `409 idempotency_conflict`. Cơ chế `receipt()` hiện có (`ct/labeling.py`) đã làm việc này cho lệnh Replay.

```mermaid
flowchart LR
    R["Policy revision (published, bất biến)"] --> S1["Session 1: execution policy 1, episode 1, budget 1, ID mẫu 1"]
    R --> S2["Session 2 = Run again: execution policy 2, episode 2, budget 2, ID mẫu 2"]
    D["Dataset ready (digest)"] --> S1
    D --> S2
    V["Version đã ghim"] --> S1
    V --> S2
    S1 --> B1[Báo cáo 1]
    S2 --> B2[Báo cáo 2]
```

### 7.3. `execution_mode`: record-only và candidate-only

| | `record_only` | `candidate_only` |
| --- | --- | --- |
| Evidence Window, drift, ước lượng chất lượng, quyết định HOLD/RETRAIN, ledger nhãn, báo cáo | Có | Có |
| TrainingJob, Build, Candidate Version, Gate | **Không tạo (0)** | Có, trong phạm vi session |
| Deployment, **cutover**, đổi Champion | **Không (0)** | **Không (0)** |
| Tính năng bảng điều kiện được yêu cầu | `replay`, `quality`, `decision` | thêm `retrain`, `gate` |

- Replay không có chế độ nào đổi traffic. `cutover` chỉ tồn tại ở CT live theo `policy.cutover.mode`. Mặc định của scenario là `record_only`.
- `record_only`: B4 vẫn ghi quyết định RETRAIN nhưng không tạo `MaintenanceRun`. Code hiện nay tạo `MaintenanceRun` ngay khi đủ nhãn (`ct/policy.py:106-124`), nên P3 phải thêm cờ `execution_mode` vào config của execution policy và để `collect()` dừng ở quyết định (N11).
- Báo cáo ghi `execution_mode` và validator từ chối báo cáo `record_only` có `cost.training_jobs` hoặc `cost.vcpu_seconds` khác 0 (`record_only_violation`).
- Điều kiện nghiệm thu P3 cho chế độ này: sau một session `record_only`, số `TrainingJob`, `Build`, `Deployment` và `MaintenanceRun` do session tạo đều bằng 0.

## 8. DTO cho P1–P3

Nguồn chuẩn là `api.schema.json`. Đường dẫn dưới đây là đề xuất để chia việc, từng pha chốt lại khi viết view. Quy ước: lỗi cấu trúc trả `400` với `{errors:[Issue], warnings:[Issue]}`; đối tượng của người khác trả `404` (như `NotFound` hiện nay), không trả `403`; xung đột `expected_version` trả `409` (`Conflict`); lệnh ghi nhận header `Idempotency-Key` (`ct/api.idempotency_key`, `ct/labeling.receipt`), cùng khóa khác nội dung trả `409`.

| DTO | Đường dẫn đề xuất | Pha | Ghi chú |
| --- | --- | --- | --- |
| `ConfigDraftCreateRequest` → `ConfigRevision` | `POST /projects/{pid}/ct/configurations/drafts` | P2 | `base_revision_id` null khi tạo từ mẫu |
| `ConfigDraftUpdateRequest` → `ConfigRevision` | `PUT …/configurations/{rid}` | P2 | `expected_version` bắt buộc, hai editor cùng lưu thì một bên `409 version_conflict`. Revision không phải `draft` trả `409 revision_immutable` |
| `ConfigValidateRequest` → `ConfigValidateResponse` | `POST …/configurations/validate` | P2 | Có `blocked[]` từ bảng điều kiện và `unbound[]` |
| `ConfigPublishRequest` → `ConfigRevision` | `POST …/configurations/{rid}/publish` | P2 | Kèm `Idempotency-Key`. Mọi replica đọc cùng revision ngay sau publish (đọc từ PostgreSQL, không từ đĩa) |
| `ConfigRevisionList` | `GET …/configurations?cursor=` | P2 | Cursor opaque `[A-Za-z0-9_-]`, tối đa 100 mục |
| `ConfigDiffResponse` | `GET …/configurations/diff?from=&to=` | P2 | `changes[]` theo JSON Pointer, `op` add/remove/replace |
| `DatasetUploadCreateRequest` → `DatasetView` | `POST /projects/{pid}/datasets/uploads` | P1 | Request chỉ có `file_name`, `size_bytes`, `sha256`. Response mới có `upload.url` do backend sinh |
| `DatasetUploadCompleteRequest` → `DatasetView` | `POST …/datasets/{did}/complete` | P1 | Xác minh kích thước và checksum, đóng băng bản sao, đưa sang `validating` |
| `DatasetMappingRequest` → `DatasetView` | `PUT …/datasets/{did}/mapping` | P1 | `document` là dataset doc. `expected_version` |
| `DatasetView` | `GET …/datasets/{did}` | P1 | Có `error_summary[]` kèm `hint` sửa lỗi, `referenced_by` để chặn xóa |
| `DatasetRowErrorList` | `GET …/datasets/{did}/errors?cursor=` | P1 | Lỗi theo dòng, tối đa 200 mục mỗi trang |
| `ReplayScenarioPreviewRequest` → `ReplayScenarioPreviewResponse` | `POST …/replay/scenarios/preview` | P3 | Số cửa sổ, lượt predict, quota nhãn, ước lượng tài nguyên, `blocked[]` |
| `ReplaySessionCreateRequest` → `ReplaySessionView` | `POST /api/experiments/replays/` (hiện có, đổi thân) | P3 | `scenario_id`, `mode`, `rerun_of_session_id`. Idempotent theo `Idempotency-Key` (§7.2) |
| `ReplaySessionView` | `/api/experiments/replays/…` (hiện có) | P3 | Cùng tên trường và trạng thái với `snapshot()` hiện nay, thêm ID revision, dataset, Version, báo cáo, `execution_mode`, `execution`, `run_number`, `rerun_of_session_id` |
| `ErrorResponse` | mọi endpoint trên | P1–P3 | `code` ∈ `validation_failed`, `version_conflict`, `revision_immutable`, `idempotency_conflict`, `not_found`, `feature_blocked`, `quota_exceeded` |

## 9. Sơ đồ trạng thái

### 9.1. Dataset

```mermaid
stateDiagram-v2
    [*] --> uploading: tạo phiên upload
    uploading --> validating: complete (đủ byte, SHA-256 khớp)
    uploading --> expired: quá expires_at
    uploading --> failed: size hoặc SHA-256 sai
    validating --> ready: ánh xạ và nội dung hợp lệ
    validating --> failed: lỗi theo dòng hoặc thiếu lớp
    failed --> uploading: retry, phiên upload mới
    failed --> validating: sửa mapping rồi kiểm lại
    ready --> deleting: xóa (referenced_by = 0)
    failed --> deleting: xóa
    expired --> deleting: dọn
    deleting --> [*]: object S3 đã xóa, retry nếu lỗi
```

- Chuyển `uploading → validating` đóng băng bản sao đã xác minh. Ghi đè staging sau đó không đổi snapshot (digest vẫn khớp, đây là điều kiện qua P1).
- `ready` bất biến: sửa mapping tạo dataset mới cùng nội dung, không sửa tại chỗ khi `referenced_by > 0`.
- Xóa Project khi còn upload hoặc job: xóa ở trạng thái `deleting` và retry dọn object qua outbox.

### 9.2. Revision cấu hình

```mermaid
stateDiagram-v2
    [*] --> draft: tạo từ mẫu, bản copy hoặc import
    draft --> draft: PUT (expected_version tăng)
    draft --> validated: validate không lỗi, ô ghim đã ánh xạ
    validated --> draft: sửa lại
    validated --> published: publish (Idempotency-Key)
    published --> published: PUT bị từ chối, 409 revision_immutable
    published --> superseded: revision mới được publish
    superseded --> superseded: PUT bị từ chối, 409 revision_immutable
    note right of published: Bất biến. Sửa là copy sang một draft mới có parent_revision_id
```

Trục phụ `baseline`, gắn với revision `published`:

```mermaid
stateDiagram-v2
    [*] --> not_started
    not_started --> computing: publish kích hoạt job tính trên reference
    computing --> ready: ghi nguồn calibration, threshold, class mapping, checksum
    computing --> failed: thiếu nhãn hai lớp hoặc Version không trả xác suất
    failed --> computing: chạy lại
    ready --> stale: Champion đổi
    stale --> computing: kiểm tra lại trước khi kích hoạt
```

Revision `published` và `superseded` **bất biến**: không có cạnh nào quay về `draft`, `PUT` trả `409 revision_immutable`. Sửa là copy sang `draft` mới có `parent_revision_id`. Mỗi session ghim đúng một revision và tự tạo execution policy riêng (§7).

### 9.3. Phiên Replay

Giữ nguyên tám trạng thái hiện có (`experiments/models.py:106-110`). Hành động cho phép lấy từ `actions()` (`experiments/replay_sessions.py:42-50`).

```mermaid
stateDiagram-v2
    [*] --> ready: tạo phiên (gửi lại cùng Idempotency-Key trả cùng phiên)
    stopped --> ready: Run again tạo phiên MỚI, execution mới
    completed --> ready: Run again tạo phiên MỚI, execution mới
    failed --> ready: Run again tạo phiên MỚI, execution mới
    ready --> running: start hoặc advance
    ready --> stopping: stop
    running --> pausing: pause khi đang có cửa sổ
    running --> paused: pause khi chưa có cửa sổ
    pausing --> paused: cửa sổ hiện tại xong
    paused --> running: resume hoặc advance
    running --> paused: advance xong một cửa sổ (chế độ step)
    running --> stopping: stop
    pausing --> stopping: stop
    paused --> stopping: stop
    running --> completed: cursor = total_windows
    stopping --> stopped: đã đối soát yêu cầu nhãn đang chờ
    stopping --> failed: có lỗi (đầu vào đổi, CT từ chối, hết hạn)
    running --> failed: policy hoặc budget không còn hợp lệ
    completed --> [*]
    stopped --> [*]
    failed --> [*]
```

Chạy lại không đi ngược trạng thái: nó tạo một **session mới** ở `ready` với execution policy, episode, budget và ID mẫu mới (§7.2). Tạo session idempotent theo `Idempotency-Key`. Một Project chỉ có một phiên chưa kết thúc (`one_active_replay_per_project`).

## 10. Kiểm thử hợp đồng

### 10.1. Test đã viết

`services/control-plane/src/common/contracts/tests/test_contracts.py`, không dùng DB hay mạng, chạy trong CI qua `pytest src`.

- Mỗi schema là Draft 2020-12 hợp lệ. 15 ví dụ hợp lệ (5 loại × 3 model) qua `validate`.
- Mọi ca lỗi trả đúng cặp `(code, path)` mong đợi. Ca lỗi phủ cả bốn loại `forbidden_*`, thiếu trường, trường lạ, sai kiểu giá trị, sai định dạng, ngoài khoảng.
- 18 DTO đều có ví dụ hợp lệ. Request không có trường URL. Trạng thái và hành động của `ReplaySessionView` khớp mô hình hiện tại.
- Nhập JSON từ chối khóa trùng, `NaN`, quá lớn, quá sâu.
- Bản export có ô ghim `null` hợp lệ nhưng `unbound()` liệt kê chúng.
- Bảng điều kiện: thiếu một đầu vào chỉ chặn đúng tính năng cần nó.
- Với BAF và Diabetes (cần checkout đầy đủ): từng giá trị trong policy example khớp `replay/pilot-config.lock.json`; danh sách feature khớp `models/*/training/feature_schema.json`. Với Bank Marketing: dataset example khớp `models/bank-marketing-hgb/data-source.json` và `feature_schema.json`.
- Cả ba recipe dùng nguồn điểm mà serving hỗ trợ nên không có cảnh báo. Một recipe mô hình chỉ có `predict_proba` (Random Forest, `predict_proba_logit`) hợp lệ nhưng có cảnh báo `serving_score_source_unsupported`.
- Revision `published` và `superseded` bất biến (`editable()`, cờ `immutable` khớp trạng thái). `record_only` không tạo job (báo cáo có `training_jobs = 0`, `vcpu_seconds = 0`) và chỉ yêu cầu `replay`, `quality`, `decision` từ bảng điều kiện. “Chạy lại” có `execution` mới và `run_number > 1` kèm `rerun_of_session_id`.

### 10.2. Ca đối chiếu RQ1 với đầu vào cố định

`examples/v1/reference/rq1-diabetes-s0-1701.json` ghim:

| Đầu vào | Giá trị |
| --- | --- |
| Episode | `diabetes-logreg/1701/S0/base`, seed 1701 |
| `pilot_lock_sha256` | `6f46e48efcc0f63b69c7ff5708af22d5034fb14ce8add32cc137da8e91de95cc` |
| `design_sha256` | `a009f3f5ccb0d659a5c301467ae53fe5ca0313ce54ae9ade34b87239e29f3a0e` |
| `snapshot_id` | `9138f18374288a730e9ef41b13d8874045b783505845fa9eb97a3d1195d38a74` |
| Checksum manifest bundle | trong tệp ví dụ (lấy từ `public-catalog.json` của gói 14/12) |
| Cửa sổ | 512 dòng, 3.314 dòng Pilot, 7 cửa sổ |
| Quota kỳ vọng | verify 896, train 220, gate 330 (tổng 1.446) |
| Phân pool | 8 khóa cố định với `(pool, rank)` của `ct_statistics.pool_and_rank` |

Test dựng lại quota từ policy bằng `nominal_quota()` cho cả Diabetes (3.314 dòng → 896/220/330) và BAF (41.001 dòng → 3.072/550/990, đúng bảng trong `replay/README.md`). Luồng tự phục vụ phải tái tạo các số này khi nạp lại cùng dữ liệu. Ca quan sát trên Production ngày 15/12 (Diabetes S0 Step tới cửa sổ 3 → HOLD, nhãn 96 + 128) lấy từ ghi chú dự án, **không** nằm trong test.

### 10.3. Kế hoạch thử quyền bằng hai tài khoản

Hai tài khoản A, B, mỗi bên một Project private, không có `experiments.control_replay` hay quyền Django nào khác. Kết quả mong đợi cho đối tượng của người kia: `404`, không để lộ tồn tại.

| Bước | A làm | B thử trên đối tượng của A | Kỳ vọng |
| --- | --- | --- | --- |
| Dataset | Upload `bank.csv` | Upload tệp cùng tên. Mở, xóa, lấy URL, đọc lỗi theo dòng bằng UUID của A | Mỗi bên chỉ thấy bản của mình. B nhận `404` |
| Ghi đè staging | Ghi đè object sau `ready` | | Snapshot vẫn khớp digest |
| Policy | Tạo, publish revision | List, diff, publish, export bằng UUID của A. Import bản xuất của A | `404`. Import bắt ánh xạ lại mọi ô ghim |
| Scenario và phiên | Tạo và chạy Step, Auto | Lệnh `start/pause/stop`, xem báo cáo, xuất báo cáo | `404` |
| Nhãn và Evaluator | Chạy tới yêu cầu nhãn | Gọi feedback bằng token của A, gọi Evaluator với checksum của A | Từ chối |
| Cache và URL ký sẵn | | Tái dùng presigned URL hoặc khóa cache của A | Hết hạn hoặc bị từ chối |
| Ngân sách | Tiêu hết quota nhãn và compute | Chạy Replay | B không bị ảnh hưởng. Ledger và quota độc lập |
| Xóa Project | Xóa khi còn job | | Đối soát PostgreSQL, S3, Harbor, runtime không còn mồ côi |
| Đồng thời | A và B chạy cùng lúc | | Dữ liệu, quyền, quota và kết quả độc lập |

Tự động hóa ở mức API bằng pytest với hai `User` (cùng cách các test `apps/ct` đang dùng), thủ công ở mức trình duyệt trên Docker rồi K3s. Chỉ chạy trên cụm sau Đợt 5.

## 11. Rủi ro và việc cần Hoàng quyết

| # | Câu hỏi | Đề xuất của P0 |
| --- | --- | --- |
| Q1 (việc sau) | Hỗ trợ mô hình chỉ có `predict_proba` như Random Forest cần nguồn điểm `predict_proba_logit` ở packager và serving (N1). Làm khi nào? | Sau P3, không chặn tự phục vụ. Model thứ ba đã đổi sang HistGradientBoosting để dùng đường calibration hiện có. |
| Q2 (đã chốt) | Dùng split băm nội suy cho Bank Marketing (§3.4) để chứng minh nền tảng tổng quát hóa? | Chấp nhận cho nghiệm thu nền tảng. Báo cáo riêng và không so sánh với kết quả khóa luận. |
| Q3 | Tên khóa `pilot_model` và `pilot_lock_sha256` giữ nguyên trong P2 (D2)? | Giữ, đổi tên sau khi P3 ổn định. |
| Q4 | Nhập snapshot RQ1 niêm phong (nhiều tệp) vào mô hình dataset một CSV: nhập từng tệp thành dataset riêng, hay thêm nhóm dataset? | Nhập từng tệp, ghi nguồn là `sealed_snapshot`. Không chặn P1. |
| Q5 | Cờ quyền Replay theo gói (D7) lưu ở đâu? | Cờ cấu hình ở P2, bảng riêng ở P3. |
| Q6 | Ba biến Replay `RQ1_REPLAY_CATALOG`, `CT_CONFIGURATION_CATALOG`, `RQ1_REPLAY_EVALUATOR_*` giữ cho tới P5 như roadmap? | Giữ. Chỉ catalog được gỡ ở P5 (mục 5.5 roadmap). |

Rủi ro đã biết: (a) dependency `jsonschema` đổi image control-plane khi merge, nên merge sau Đợt 5; (b) quét nội dung dựa trên mẫu, không thay thế việc đóng từ vựng và render text ở FE; (c) quy tắc `hash_split` dùng `ct_statistics.stable_hash`, đổi hàm này sẽ đổi cách chia mọi dataset đã công bố, nên cần phiên bản hóa (`schema_version` hoặc tên `domain`) trước khi sửa.
