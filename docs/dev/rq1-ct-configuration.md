# CT Configuration trên Docker local

Chủ Project mở `/dashboard/projects/<project-uuid>/ct?tab=configuration`. Tab này cấu hình **kỳ đang hoạt động** cho cả Project. Các liên kết đến Evidence Window và các kỳ cũ vẫn dùng được.

## Chuẩn bị catalog

1. Deploy Champion và chuẩn bị Pilot lock, bundle baseline và watcher theo [CT Core](control-plane-ct-core.md). Bật `CT_ENABLED=true` cho API, worker và Beat. Chỉ vận hành được thay đổi cờ này.
2. Đặt các tệp đã kiểm tra trong `data/ct/` (bỏ qua trong Git). Chỉ vận hành được ghi vào thư mục này. Dùng một Compose override cục bộ như sau rồi tạo lại container API với override.

```yaml
services:
  control-plane:
    environment:
      CT_CONFIGURATION_CATALOG: /ct/catalog.json
    volumes:
      - ./data/ct:/ct:ro
```

3. Tạo `data/ct/catalog.json` theo mẫu. Thay UUID Project, UUID ModelVersion đang phục vụ và checksum recipe bằng giá trị thật. Mỗi dòng trong danh sách là một tổ hợp vận hành đã phê duyệt cho đúng Project và Champion.

```json
{
  "11111111-1111-4111-8111-111111111111": [
    {
      "champion_id": "22222222-2222-4222-8222-222222222222",
      "model": "diabetes-logreg",
      "lock": "/ct/pilot-config.lock.json",
      "baseline": "/ct/baseline/manifest.json",
      "automation_snapshot": "/ct/snapshot",
      "automation_recipe": "/ct/training",
      "recipe_id": "<sha256>"
    }
  ]
}
```

Để chỉ quan sát, bỏ ba trường cuối. Để chạy B4, chuẩn bị cả snapshot, recipe, image Gate và watcher Training, Deployment. Sau khi duyệt mã và dependency, tính `recipe_id` bằng lệnh sau trong container API.

```sh
python -c 'import hashlib,json,pathlib; h=lambda b: hashlib.sha256(b).hexdigest(); files={n:h((pathlib.Path("/ct/training")/n).read_bytes()) for n in ("train.py","config.json","feature_schema.json","requirements.txt")}; print(h(json.dumps(files,sort_keys=True,separators=(",",":")).encode()))'
```

GET kiểm tra lại nội dung trên đĩa, gồm cả các partition khi có cấu hình B4. Giữ catalog nhỏ. Nếu thiếu catalog hoặc không có mục tương thích, có thể đọc cấu hình hiện tại. Nếu chỉ thiếu cặp tự động hóa hợp lệ, watcher B4 hoặc tài nguyên Docker, vẫn có thể bật quan sát. CPU profile lấy từ Training theo tài nguyên Docker hiện có. Admission và giới hạn của Training vẫn áp dụng khi chạy thật.

## Hợp đồng API

- `GET /api/projects/{project_id}/ct/configuration/` trả Champion, phiên bản policy (0 nếu chưa có), cấu hình hiện tại, các điều kiện còn thiếu, CPU profile và lựa chọn đã kiểm tra. ID của lock và bundle lấy từ SHA-256 của JSON chuẩn hóa. Snapshot dùng digest manifest theo Pilot. Recipe dùng digest đã duyệt. Trình duyệt chỉ nhận trường công khai.
- `PUT` cùng URL yêu cầu `Idempotency-Key`. Gửi `expected_version`, `champion_id`, `lock_id`, `bundle_id` từ GET cùng `mode` (live/replay), `episode`, `deadline` ISO 8601 có múi giờ, `seed`, `window_seconds`, `grace_seconds`, `verify`, `train`, `gate`. B4 cần thêm cả `snapshot_id`, `recipe_id` và `training_cpu_profile` của cùng lựa chọn. Backend kiểm tra lại checksum khi provision. Không gửi đường dẫn, mã, tham số Pilot hoặc nhãn.
- PUT trả `version` và `episode` của lần ghi. Nếu mất phản hồi, gửi lại đúng nội dung và khóa rồi đọc lại GET để biết trạng thái mới nhất. HTTP 409 khi đổi nội dung với khóa cũ, Champion hoặc phiên bản đã thay đổi, hoặc kỳ đã có cấu hình khác. Tải lại trước khi sửa. Dùng tên kỳ mới khi thay đổi cấu hình. Có thể nâng kỳ quan sát lên B4 nếu giữ nguyên thông số cũ. Bước này tạo phiên bản mới và giữ nguyên ledger, ngân sách, deadline.
- Lệnh `configure_ct` vẫn hoạt động độc lập với catalog. Việc cấu hình chế độ replay không tự đăng ký cửa sổ.
