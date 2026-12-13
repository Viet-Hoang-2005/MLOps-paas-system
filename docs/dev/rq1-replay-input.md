# Dữ liệu cho Replay Console trên Docker

Luồng này chỉ dùng cho **Project demo riêng, private**, không nhận traffic khách hàng. Mỗi episode CT dùng một budget mới. Chủ Project cần quyền `experiments.control_replay`. Không có `RQ1_REPLAY_CATALOG` thì danh sách bundle trống. Chỉ quản trị viên được ghi catalog và thư mục nguồn.

## Chuẩn bị một ca Diabetes Pilot S0

Chạy PowerShell từ gốc repo trong môi trường Python 3.12 dùng để [chuẩn bị Pilot](../../replay/README.md). Dùng thư mục demo mới. Đặt `$projectId` bằng UUID công khai của Project demo, `$pilot`, `$champion` và `$snapshot` bằng các thư mục đúng Pilot lock. Project phải đang Deploy thành công chính Version có checksum artifact `source`, `calibration`, `label_mapping`, `input_schema` trùng lock. BAF cần thêm `transformer`. Dùng nguyên byte artifact, kể cả xuống dòng của schema.

Người giữ dữ liệu chạy phần sau trên máy tin cậy. Chỉ chép năm partition mà CT cần cho automation. Không mount cả snapshot, thư mục Pilot hay dữ liệu nhãn Replay vào API hoặc worker.

```powershell
$ErrorActionPreference = 'Stop'
$demo = 'data/rq1-demo'
$public = "$demo/public"
$prep = "$demo/provision"
if (Test-Path $demo) { throw 'Use a fresh demo directory' }
$projectId = ([guid]$projectId).ToString()
python -m replay.rq1 prepare diabetes-logreg pilot $public "$demo/restricted" --pilot $pilot --champion $champion --scenario S0 --seed 1701
if ($LASTEXITCODE) { throw 'Check the Pilot and Champion inputs' }
$index = Get-Content -Raw "$public/index-diabetes-logreg-pilot-S0-1701.json" | ConvertFrom-Json
$entry = $index.episodes[0]
if ($entry.status -ne 'READY') { throw 'Episode unavailable' }
$env:RQ1_EPISODE = $entry.episode
Copy-Item replay/rq1-design-v1.json,replay/pilot-config.lock.json -Destination $public
Copy-Item "$champion/feature_schema.json" -Destination "$public/diabetes-logreg/"
$catalog = @{ $projectId = @{ 'pilot-s0-1701' = @{ episode = $entry.episode; checksum = $entry.manifest_sha256 } } }
$catalog | ConvertTo-Json -Depth 6 | Set-Content -Encoding ascii "$public/catalog.json"

python -m replay.ct_baseline $pilot $champion "$prep/baseline"
if ($LASTEXITCODE) { throw 'Baseline export failed' }
New-Item -ItemType Directory "$prep/snapshot","$prep/recipe" | Out-Null
foreach ($file in 'manifest.json','initial_train.csv','validation.csv','calibration.csv','reference.csv','historical_holdout.csv') {
    Copy-Item "$snapshot/$file" -Destination "$prep/snapshot/"
}
foreach ($file in 'train.py','config.json','requirements.txt') {
    Copy-Item "models/diabetes-logreg/training/$file" -Destination "$prep/recipe/"
}
Copy-Item "$champion/feature_schema.json" -Destination "$prep/recipe/"
```

Catalog ánh xạ UUID Project → khóa episode CT → cặp `episode`, `checksum` từ index đã duyệt. Khóa CT dài tối đa 160 ký tự ASCII gồm chữ, số, dấu chấm, gạch dưới và gạch ngang. `episode` là định danh đã niêm phong của RQ1. `checksum` là `manifest_sha256` trong index. Giữ catalog và các file nguồn bất biến trong suốt phiên.

## Chạy demo

Dùng môi trường Docker local đã cấu hình theo [CT Core](control-plane-ct-core.md), có API, worker và Beat cùng phiên bản. Tạo khóa riêng cho kết nối tới Evaluator trong phiên PowerShell hiện tại. Giữ nguyên khóa khi khởi động lại một phần stack. Không in cấu hình Compose đã nội suy hoặc bật debug HTTP.

```powershell
$env:CT_ENABLED = 'true'
$env:RQ1_REPLAY_EVALUATOR_KEY = python -c "import secrets; print(secrets.token_hex(32))"
$compose = @('-f','docker-compose.yml','-f','docker-compose.rq1-replay.yml')
docker compose @compose config --quiet
docker compose @compose --profile ct build control-plane evaluation-gate
docker compose @compose up -d control-plane celery-worker celery-beat rq1-evaluator
$deadline = [DateTimeOffset]::UtcNow.AddHours(6).ToString('o')
docker compose @compose exec control-plane python manage.py configure_ct provision `
  --project $projectId --model diabetes-logreg --mode replay `
  --lock /rq1/public/pilot-config.lock.json --baseline /rq1/provision/baseline/manifest.json `
  --automation-snapshot /rq1/provision/snapshot --automation-recipe /rq1/provision/recipe `
  --episode pilot-s0-1701 --seed 1701 --deadline $deadline --window-seconds 900 `
  --verify 896 --train 220 --gate 330
```

Đợi API hoàn tất migration trước khi provision. Có thể dùng CT Configuration với cùng thông số và tài nguyên được duyệt nếu đã cấu hình `CT_CONFIGURATION_CATALOG`. Catalog này độc lập với `RQ1_REPLAY_CATALOG`. Quota trên áp dụng cho Diabetes Pilot S0, bảy cửa sổ. Với episode khác, tính bằng `replay.rq1.contracts.quota_for` với membership của chính episode, không ablation. S5 giảm quota. Để phục vụ nhiều episode, lặp cặp đối số `--bundle` trong service Evaluator cho từng cặp thư mục tương ứng.

Mở Replay Console bằng tài khoản chủ Project đã được cấp quyền. Kiểm tra nguồn `pilot`, seed 1701 và `issues=[]`. Tạo phiên `step`, bấm Advance rồi theo dõi Evidence Window ở kỳ `pilot-s0-1701`. Nếu danh sách trống, kiểm tra UUID, quyền đọc file của container, schema và checksum từ index. Nếu có cảnh báo, kiểm tra Champion, policy B4, watcher, quota và hạn kỳ. Khi đổi Champion, dừng cấp prediction đã chấm bằng Champion trước. Cần một bundle tương thích và kỳ mới để chạy tiếp.

## Biên dữ liệu và retry

- API và worker chỉ đọc bundle công khai từ mount cục bộ. Tối đa 32 mục mỗi Project, 1 MiB mỗi JSON, 128 MiB mỗi CSV, 128 cửa sổ, mỗi bản ghi CSV nằm trên một dòng dưới 64 KiB. Chỉ nhận scope `pilot` hoặc `benchmark`. Lệnh offline dùng `fixture` chỉ kiểm tra mô phỏng.
- Worker kiểm tra checksum và thứ tự mẫu, tạo UUID ổn định từ Project, bundle và khóa mẫu, rồi ghi prediction lịch sử và gọi `register_replay` trong cùng transaction. Không phát traffic thật. Tạo lại một kỳ với dữ liệu khác cần khóa kỳ mới.
- Evaluator chạy riêng trên mạng nội bộ, không publish cổng. Chỉ tiến trình này đọc bundle nhãn Replay. Worker ký yêu cầu bằng HMAC, chỉ gửi item đã reserve đúng pool và hạn. Evaluator giữ quyền theo request trong RAM, gọi API feedback nội bộ bằng Bearer và khóa idempotency theo item. Mất phản hồi thì worker đọc lại reservation. Mất quyền sau restart thì Evaluator yêu cầu cấp lại khi có item đến hạn.
- Đồng hồ feedback bắt đầu ở tick cuối cửa sổ tại lúc CT seal. Một cửa sổ đầy tương ứng `window_seconds` giây thực, tối đa đến tick cuối episode. `available_at=-1` hoặc `no-feedback` không mở nhãn. CT quyết định hết hạn, giải phóng và ghi phí. Pause không đóng băng deadline. Kết quả chạy demo không đo phục hồi sau cutover.
