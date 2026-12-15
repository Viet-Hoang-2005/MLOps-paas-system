# Chấm điểm theo Version đã ghim (Replay và baseline)

Nền chung cho P2 (baseline) và P3 (Replay). Mọi lần chấm điểm đi qua một route nội bộ của model-server, nhắm đúng một Version, và không chạm vào sự kiện, số đo hay Redpanda của luồng live.

## Thành phần

| Phần | Vị trí | Vai trò |
| --- | --- | --- |
| Route gateway | `services/model-server/src/scoring.py`, route trong `src/api.py` | Xác thực dịch vụ, chấm một lô trên Version đã ghim, kiểm tra Version trả lời |
| Client batch | `apps/scoring/client.py` | Gọi route, ánh xạ lỗi thành lý do dừng |
| Bộ ghi | `apps/scoring/service.py` | Checkpoint, lease, bản ghi dự đoán logic, kiểm tra lại trước khi commit |
| Task | `apps/scoring/tasks.py` | `score_session` chạy một phiên, `scan_scoring` cứu phiên mất worker |
| Bảng | `apps/scoring/models.py` | `ScoringSession`, `ScoredSample` |

## Cổng bật

- `SCORING_ENABLED` (control plane): cờ toàn cục, mặc định `false`.
- Quyền `scoring.run_scoring` cấp riêng cho chủ Project (theo tài khoản hoặc nhóm thử). Kiểm tra ở `create_session`, ở mỗi `claim` và lại ở `commit`, nên cả API gọi lẫn task Celery đều bị chặn khi quyền bị thu hồi.
- `SCORING_SERVICE_TOKEN` (cả control plane và model-server): bí mật dùng chung. Model-server thiếu biến này trả 503 `scoring_disabled`. Control plane thiếu biến này dừng phiên với `scoring_unavailable`, không gọi mạng.
- Cấu hình khác (control plane): `SCORING_CONNECT_TIMEOUT_SECONDS` (2), `SCORING_READ_TIMEOUT_SECONDS` (120), `SCORING_LEASE_SECONDS` (300), `SCORING_MAX_ATTEMPTS` (5). Model-server: `SCORING_MAX_IN_FLIGHT` (8) giới hạn số lời gọi pod đồng thời của mọi lô scoring, để Replay không chặn predict live.

## API gateway

`POST /internal/scoring/model-versions/{version_id}/predict-batch`

Route không nằm trong IngressRoute công khai (chỉ `/model-versions/<uuid>/(predict|health)` và champion được định tuyến ra ngoài), và không chấp nhận API key hay JWT. Chỉ header `X-Service-Token` khớp `SCORING_SERVICE_TOKEN` (so sánh thời gian hằng) mới qua. Phạm vi (`scope`) chỉ đọc từ body của route này. Body hay header của `/predict` công khai mang `scope` vẫn bị bỏ qua và vẫn phát sự kiện live như thường.

Request:

```json
{
  "scope": "replay",
  "project_id": "<uuid của Project sở hữu Version>",
  "batch_id": "<=64 ký tự, dùng để truy vết",
  "max_concurrency": 4,
  "items": [{"sample_id": "s0", "features": {"x": 1}}]
}
```

- `scope`: `replay` hoặc `baseline`. Giá trị khác trả 422.
- `items`: 1 đến 1000 phần tử, `sample_id` duy nhất trong lô, tối đa 128 ký tự.
- `max_concurrency`: 1 đến 8, số lời gọi pod đồng thời của lô.
- Gateway không gửi `model_version_id` cho pod, nên pod trả lời bằng `MODEL_VERSION_ID` của chính nó. Gateway so với Version được ghim và từ chối khi khác.

Response 200:

```json
{
  "model_version_id": "<uuid>",
  "scope": "replay",
  "results": [
    {"sample_id": "s0", "ok": true, "prediction": "pos", "confidence": 90.0,
     "positive_class_probability": 0.9, "decision_threshold": 0.5,
     "calibration_version": "v1-...", "class_mapping": {"0": "neg", "1": "pos"}},
    {"sample_id": "s1", "ok": false, "code": "invalid_input"}
  ]
}
```

Một mẫu bị pod từ chối (4xx) chỉ làm mẫu đó `ok: false`, không làm hỏng lô. Mọi lỗi dưới đây làm hỏng cả lô với `detail = {"code", "message"}`:

| HTTP | `code` | Ý nghĩa | Control plane |
| --- | --- | --- | --- |
| 401 | `service_token_invalid` | Thiếu hoặc sai token | dừng `scoring_unavailable` |
| 503 | `scoring_disabled` | Gateway chưa cấu hình token | dừng `scoring_unavailable` |
| 404 | `version_not_found` | Không có Version hoặc không thuộc `project_id` | dừng `version_unavailable` |
| 409 | `version_unavailable` | Version không có deployment `succeeded` | dừng `version_unavailable` |
| 409 | `version_mismatch` | Pod trả lời cho Version khác hoặc không nêu Version | dừng `version_mismatch` |
| 503 | `worker_unavailable` | Pod không với tới được hoặc lỗi 5xx | thử lại |
| 503 | `registry_unavailable` | Không đọc được registry | thử lại |

Route không phát sự kiện Redpanda, không tăng `paas_predictions_total` hay histogram độ trễ, không ghi bộ đếm runtime. Version được đọc thẳng từ registry, không qua cache Redis.

## Phiên chấm điểm

`ScoringSession`: một phiên cho mỗi `(scope, subject_id)`. `subject_id` là id của chủ phiên (Replay session hay job baseline) do người gọi giữ.

| Trường | Ý nghĩa |
| --- | --- |
| `project`, `version` | Ghim Project và Version. Không đổi sau khi tạo |
| `revision_id` | Revision cấu hình đã ghim, do người gọi kiểm tra bằng `validate` |
| `total`, `cursor`, `batch_size`, `max_concurrency` | Checkpoint: `cursor` là số mẫu đã commit |
| `state` | `ready`, `running`, `stopping`, `stopped`, `completed`, `failed` |
| `stop_reason` | `completed`, `stopped`, `version_unavailable`, `version_mismatch`, `scoring_unavailable`, `revision_changed` (hoặc lý do do `validate` trả), `project_unavailable`, `not_enabled`, `scope_unavailable`, `source_changed` |
| `lease_token`, `lease_expires_at`, `attempts` | Lease của worker đang chấm và số lần thử lại liên tiếp |

`ScoredSample`: một dòng cho mỗi `(session, sample_key)`.

- `prediction_id = uuid5(session.public_id, sample_key)`. Mỗi lần chạy lại tạo `session.public_id` mới nên có ID dự đoán mới.
- `ok`, `prediction`, `confidence`, `positive_class_probability`, `decision_threshold`, `calibration_version`, `class_mapping`, `error_code`.
- Không lưu đặc trưng: nguồn của người gọi giữ chúng.
- Giao hàng trùng không tạo dòng mới (ràng buộc duy nhất + `ignore_conflicts`).

Bộ ghi **không** tạo `PredictionRecord`. L9 dựng bản ghi tách biệt khỏi live từ `ScoredSample` (xem N6 trong tài liệu hợp đồng P0).

## API Python (`apps.scoring.service`)

```python
service.register_scope("replay", source_factory, validate)   # một lần, lúc app khởi động
session = service.create_session(project, version, "replay", subject_id, revision_id, total,
                                 batch_size=500, max_concurrency=4)
tasks.score_session.delay(str(session.public_id))
service.request_stop(session.public_id)                       # an toàn khi đang chấm
```

- `source_factory(session)` trả đối tượng có `read(offset, limit) -> [Sample(key, features)]`, xác định và có thứ tự. Trả thiếu hàng thì phiên dừng `source_changed`.
- `validate(session) -> reason | None` chạy khi `claim` và khi `commit`. L2 và L9 kiểm tra revision hay trạng thái Replay ở đây. Trả lý do nào thì phiên dừng với đúng lý do đó.
- `create_session` thử lại với cùng tham số trả về cùng phiên. Khác tham số ném `Conflict`. Thiếu cờ hay quyền ném `Stop("not_enabled")`, Version đã xóa ném `Stop("version_unavailable")`.
- Đọc kết quả: `ScoredSample.objects.filter(session=...).order_by("ordinal")`.

## Kỷ luật khóa

1. `claim`: giao dịch ngắn khóa chỉ dòng `ScoringSession`, cấp lease, rồi đọc lô từ nguồn. Không khóa Project.
2. Chấm điểm qua HTTP, không giữ khóa DB nào.
3. `commit`: giao dịch ngắn, `project_lock` (`FOR NO KEY UPDATE`, như CT) rồi khóa phiên, kiểm tra lại: trạng thái, lease còn hạn và đúng token, `cursor` khớp, Project còn hoạt động, quyền của chủ, Version còn thuộc Project và chưa bị xóa, `validate`, kích thước lô. Chỉ khi đủ mới ghi dòng và tăng `cursor`. Sai một điều kiện thì bỏ lô.

Dừng khi đang chấm: `request_stop` đặt `stopping` nếu lease còn sống, `commit` thấy `stopping`, bỏ lô và chuyển `stopped`. Phiên rảnh dừng ngay.

Mất worker: lease hết hạn, `scan_scoring` (30 giây, chỉ bật khi `SCORING_ENABLED`) giao lại phiên. Worker mới tiếp tục từ `cursor`. Worker cũ nếu còn sống không commit được vì token đã đổi.

Sự cố tạm thời (`Retryable`): trả lease, tăng `attempts`, task đặt lịch lại sau 30 giây. Tới `SCORING_MAX_ATTEMPTS` thì dừng `scoring_unavailable`. Một lô commit thành công đặt `attempts` về 0.

## Xóa Project

`ScoringSession` và `ScoredSample` xóa theo cascade khi Project bị xóa, và không có đối tượng lưu trữ. `_ct_writes_in_progress` chờ khi còn lease chấm điểm sống, nên dọn dẹp không chạy chồng lên một lô đang chấm. Lô đó cũng bị bỏ vì Project không còn hoạt động.

## Triển khai

- `SCORING_SERVICE_TOKEN` cùng giá trị cho model-server và worker Celery (chỉ worker gọi route; API và beat không cần). Overlay Production lấy từ `mlops/production-secrets` qua hai ExternalSecret `scoring-service-token.yaml`. Xem [self-service-production-rollout.md](self-service-production-rollout.md).
- Migration `scoring.0001_initial` chỉ thêm bảng và quyền. Bật `SCORING_ENABLED` và cấp quyền cho từng tài khoản thử.
- Việc chấm điểm tranh khóa với CT chỉ ở bước `commit`. Giữ `batch_size <= 1000` và `max_concurrency <= 8` đúng schema scenario.
