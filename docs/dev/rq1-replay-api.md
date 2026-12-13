# Replay Console trên Docker local

## Chuẩn bị

1. Áp dụng migration `experiments.0002_replaysession` bằng `docker compose exec control-plane python manage.py migrate`. Chạy API, Celery worker và Beat cùng phiên bản, bật `CT_ENABLED=true` và các watcher Drift, Training, Deployment.
2. Dùng Project demo riêng. Theo [CT Core](control-plane-ct-core.md), provision B4 với `--mode replay`, đúng Champion, Pilot lock, baseline, episode, seed, quota, deadline có múi giờ và cặp snapshot/recipe đã xác minh. Chế độ chỉ quan sát thiếu bước quyết định B4 nên không đủ điều kiện.
3. Theo [hướng dẫn chuẩn bị bundle và Evaluator](rq1-replay-input.md), cấu hình `RQ1_REPLAY_CATALOG` trên API và worker. Chỉ cho phép UUID của Project demo và bundle công khai đã niêm phong. Thiếu danh mục thì không có bundle để tạo phiên. Không đưa đường dẫn, token hay dữ liệu riêng vào Web.
4. Sau migration, quản trị viên cấp `experiments.control_replay` riêng cho chủ Project demo đã được duyệt. Form tài khoản trong Django Admin hiện không có trường chọn nhóm. Trong `docker compose exec control-plane python manage.py shell`, thay UUID mẫu bằng UUID Project demo và kiểm tra đúng chủ sở hữu trước khi cấp quyền.

```python
from django.contrib.auth.models import Permission
from apps.catalog.models import ModelProject

project = ModelProject.objects.get(public_id="<demo-project-uuid>", is_active=True, deletion_state="active")
permission = Permission.objects.get(content_type__app_label="experiments", codename="control_replay")
project.owner.user_permissions.add(permission)
```

Kiểm tra lại bằng phiên đăng nhập mới. Để thu hồi quyền đã cấp trực tiếp, dùng `project.owner.user_permissions.remove(permission)`. Quyền xem benchmark độc lập. Quyền điều khiển không cho phép truy cập Project của người khác.

## HTTP

Dùng JWT của chủ Project. Mọi đường dẫn dưới `/api/experiments/replays/`. Mỗi POST cần `Idempotency-Key` khác nhau cho từng lệnh trong Project, dài từ 1 đến 120 ký tự. Khi mất phản hồi, gửi lại đúng key và payload để nhận bản trả lời ban đầu rồi GET để lấy tiến độ hiện tại. GET chỉ đọc.

| Method | Đường dẫn tương đối | Kết quả |
| --- | --- | --- |
| GET | gốc | `{bundles: Bundle[], sessions: Session[]}` |
| POST | gốc | `201` và Session ở trạng thái `ready` |
| GET | `{id}/` | Session |
| POST | `{id}/{action}/` | Session sau khi nhận lệnh |

Bundle gồm `id` (chuỗi opaque), `project_id`, `project_name`, `episode_key`, `model`, `scenario`, `variant`, `seed`, `checksum`, `total_windows`, `policy_version`, `source_kind` và `issues`. Chỉ chọn bundle có `issues=[]`. Gửi JSON tạo phiên từ đúng một Bundle, với `bundle_id` lấy từ `id` và `expected_version` lấy từ `policy_version`.

```json
{
  "project_id": "00000000-0000-4000-8000-000000000001",
  "bundle_id": "demo-01",
  "episode_key": "episode-01",
  "checksum": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "expected_version": 1,
  "mode": "step"
}
```

Session giữ các trường lựa chọn của Bundle, đổi `id` của Bundle thành `bundle_id`, bỏ `issues` và thêm `id` của phiên, `mode`, `state`, `version`, `cursor`, `allowed_actions`, `wait_reason`, `error`, `deadline_at`, `window_id`, `run_id`. Năm trường cuối có thể là null. Các ID bản ghi là UUID công khai. Seed, tổng số cửa sổ, phiên bản và cursor là số. Deadline dùng ISO 8601 UTC. Mở CT trong đúng Project với `episode_key`, tab tương ứng và ID cửa sổ hoặc run.

Mỗi action chỉ nhận `{"expected_version": 1}` với giá trị lấy từ `Session.version` mới nhất. Web dùng `allowed_actions` để bật nút và tải lại sau xung đột.

- `step` dùng `advance` từ `ready` hoặc `paused` cho đúng một cửa sổ. Phiên chuyển sang `running` ngay cả khi đang chờ telemetry.
- `continuous` dùng `start` từ `ready`, `resume` từ `paused`. Cũng có thể `advance` một lần khi đang tạm dừng.
- `pause` ngừng cấp cửa sổ mới. Phiên ở `pausing` trong khi CT xử lý cửa sổ hiện tại rồi chuyển sang `paused`. Deadline thực vẫn chạy.
- `stop` chuyển sang `stopping`, hủy reservation chưa mở qua CT và giữ nguyên phí đã ghi. CT tiếp tục đối soát quyết định, pipeline đã khởi chạy và dọn dẹp trước khi phiên thành `stopped`. Stop không hoàn tác cutover.
- `completed`, `stopped` và `failed` là trạng thái cuối. Project chỉ có một phiên chưa kết thúc. Nếu đổi policy hoặc Champion, cần kiểm tra baseline và tạo phiên phù hợp trước khi cấp tiếp dữ liệu.

Lỗi `400` cho dữ liệu hoặc key không hợp lệ, `401` khi thiếu xác thực, `403` khi thiếu quyền, `404` cho tài nguyên không tìm thấy hoặc ngoài phạm vi. `409` khi phiên bản cũ, sai trạng thái, điều kiện thay đổi, đang có phiên khác hoặc dùng lại key cho lệnh khác.

## Đối soát và khôi phục

Lệnh được ghi cùng receipt trong transaction khóa Project. Sau commit, worker đăng ký cửa sổ cùng ánh xạ tới phiên. Beat quét tối đa 50 phiên chưa kết thúc mỗi 10 giây, ưu tiên phiên lâu nhất chưa kiểm tra. Khi khởi động lại, worker đọc lại trạng thái đã lưu. Nếu worker mất khi đang gửi feedback, lần nhận việc kế tiếp có thể phải chờ tối đa 120 giây cho quyền gửi hết hạn.

`cursor` đếm cửa sổ đã xử lý xong. B4 có thể giữ trạng thái `sealed` sau khi đặt `verification.terminal`. Worker còn chờ các request của phiên kể cả ở cửa sổ trước, run và công việc dọn dẹp CT. Xem `wait_reason`, `deadline_at` và lịch sử CT để phân biệt thiếu telemetry, chờ feedback, Evaluator tạm ngừng và pipeline đang chạy. Khi lỗi tạm thời, giữ nguyên phiên để Beat thử lại. Nếu CT không tiến triển, kiểm tra Beat, worker và watcher trước khi ra lệnh mới.

Khi phiên đã đăng ký cửa sổ đầu tiên, hãy mở lại chính phiên đó để xem tiến độ. Để chạy lại sau khi phiên kết thúc, dùng khóa episode mới và ngân sách riêng trong [CT Configuration](rq1-ct-configuration.md), rồi cập nhật catalog Replay tương ứng. Gửi lại cùng lệnh tạo phiên với cùng khóa idempotency vẫn trả về biên nhận ban đầu.

Phiên hoàn thành chỉ xác nhận đã xử lý hết các cửa sổ. Đo phục hồi chất lượng cần prediction mới của Champion sau cập nhật.
