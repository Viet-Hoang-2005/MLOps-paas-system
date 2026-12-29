# Lộ trình triển khai Display Name cho tài nguyên MLOps PaaS

**Trạng thái — Kế hoạch triển khai.** Các ô chưa đánh dấu là công việc cần thực hiện hoặc xác minh. Bắt đầu với Training để kiểm chứng cách đặt tên, đổi tên và chọn tài nguyên trước khi áp dụng cho các feature còn lại.

**Mục tiêu.** Người dùng có thể đặt tên trùng nhau, tìm tài nguyên theo tên hoặc ID và đổi tên ngay tại bảng. Hệ thống giữ UUID đầy đủ làm định danh xuyên suốt vòng đời tài nguyên.

Đọc cùng [thiết kế UI/UX](./web-ui-ux-design.md) và [kiến trúc CT & Replay](./ct-replay-self-service-architecture.md). Số đợt dưới đây chỉ áp dụng cho Display Name.

## 1. Quy ước chung

| Nội dung | Quy ước |
| --- | --- |
| Tên hiển thị | `display_name`, tối đa 128 ký tự sau khi bỏ khoảng trắng hai đầu |
| Ký tự | Cho phép Unicode, tiếng Việt, dấu câu và khoảng trắng bên trong. Từ chối ký tự điều khiển và xuống dòng |
| Trùng tên | Cho phép kể cả cùng loại tài nguyên, Project và tenant. Không tạo unique constraint cho Display Name |
| Tạo mới | Tên tùy chọn. Backend sinh tên mặc định dạng `<prefix>-<8 ký tự hex đầu của UUID>` |
| Đổi tên | Cho phép khi đang chạy hoặc đã kết thúc nếu có quyền sửa metadata. Khóa thao tác khi tài nguyên đang bị xóa |
| Khôi phục | Gửi `display_name: null` để dùng lại tên mặc định |
| Table | Hai cột riêng **Name** và **ID**. ID dùng `ResourceId`, hiển thị 8 ký tự đầu và sao chép UUID đầy đủ |
| Select | **Tên · 8 ký tự đầu của UUID** cho cả danh sách và giá trị đang chọn. Ví dụ `BAF-MLP GPU Epoch 50 · b1c932ae` |
| Tìm kiếm | Tên hiệu lực, UUID đầy đủ hoặc tiền tố UUID. Sắp xếp tên có khóa phụ ổn định là UUID |
| Định danh | URL, quan hệ, giá trị Select, React key, query key và mutation đều sử dụng UUID đầy đủ |

### Phạm vi 14 loại tài nguyên

| Đợt | Tài nguyên | Model | Tên mặc định minh họa | Tên người dùng minh họa |
| --- | --- | --- | --- | --- |
| 2 | Training Workspace | `TrainingWorkspace` | `workspace-a12bc345` | BAF Training Workspace |
| 2 | Training Job | `TrainingJob` | `training-b1c932ae` | BAF-MLP GPU Epoch 50 |
| 3 | Build Image | `Build` | `build-c71a830f` | PyTorch CPU Image |
| 3 | Deployment | `Deployment` | `deploy-d71e930f` | Production Candidate |
| 4 | Drift Monitor | `DriftMonitor` | `monitor-e71a230f` | Daily Data Drift |
| 4 | Drift Run | `DriftRun` | `drift-f71a630f` | December Drift Check |
| 5 | CT Training Recipe | `TrainingRecipe` | `recipe-a731830f` | BAF Retraining Recipe |
| 5 | CT Policy Revision | `ConfigRevision` | `config-b731830f` | B4 Conservative Policy |
| 6 | CT Dataset | `Dataset` | `dataset-13ac820f` | BAF Variant III |
| 6 | Baseline | `BaselineRun` | `baseline-31ca820f` | Champion v1 Baseline |
| 6 | CT Maintenance | `MaintenanceRun` | `maintenance-42ca820f` | Retraining after Drift |
| 7 | Replay Scenario | `ReplayScenario` | `scenario-51ca820f` | Sudden Drift S1 |
| 7 | Replay Session | `ReplaySession` | `replay-61ca820f` | BAF B4 Replay |
| 7 | Replay Matrix | `ReplayMatrix` | `matrix-71ca820f` | B0–B4 Comparison |

Tám tài nguyên ở đợt 2–5 là phạm vi chính. Sáu tài nguyên ở đợt 6–7 mở rộng cùng quy ước cho CT và Replay.

### Giữ nguyên các quy ước chuyên biệt

- Model Project giữ `name` và constraint `project_owner_active_name_unique`. Model Version giữ số phiên bản như `v1`, `v2`. API Key và Benchmark Report giữ tên hiện có.
- Training Output được nhận diện qua Job nguồn. Artifact, Workspace File và biến môi trường giữ tên kỹ thuật hiện có.
- Endpoint, Prediction Record, Evidence Window và Evaluation Gate giữ định danh cùng thông tin nghiệp vụ thích hợp như khoảng thời gian, Candidate và kết quả.
- Giữ nguyên lịch sử thông báo, audit log, báo cáo đã xuất và dữ liệu khóa phục vụ RQ1/RQ2.

## 2. Trải nghiệm người dùng

### 2.1. Table và chỉnh sửa trực tiếp

```text
Training Jobs                                          [+ Run training]

[ Search by name or ID... ]                       [ Status ▾ ] [ Filter ]

Name                       ↕   ID           Compute   Status       Actions
──────────────────────────────────────────────────────────────────────────
BAF-MLP GPU Epoch 50     ✎     b1c932ae ⧉   GPU T4    Running         ⋮
BAF-MLP GPU Epoch 50     ✎     738c41ba ⧉   GPU T4    Succeeded       ⋮
Diabetes Baseline        ✎     82ab3671 ⧉   CPU       Succeeded       ⋮
training-93b13a51        ✎     93b13a51 ⧉   CPU       Failed          ⋮

Khi sửa ô Name
[ BAF-MLP GPU Epoch 100   ] [✓] [✕] [↺]
```

- Đặt Name và ID sau checkbox nếu bảng hỗ trợ chọn nhiều dòng. Giữ cả hai cột kể cả khi tên mặc định chứa ID rút gọn.
- Tên liên kết đến trang chi tiết nếu có. Pencil bên cạnh tên mở trình sửa và đưa focus vào input. Pencil, Save, Cancel, Reset và Copy không kích hoạt điều hướng của dòng.
- Enter hoặc ✓ để lưu. Escape hoặc ✕ để hủy. ↺ khôi phục tên mặc định. Không tự lưu khi mất focus. Chỉ hiện Reset khi có tên tùy chỉnh.
- Khi lưu, khóa thao tác lặp và hiển thị tiến trình. Thành công thì cập nhật cache, thông báo và trả focus. Khi lỗi, giữ bản nháp cùng thông báo ngay cạnh input. Nếu bản ghi đã bị xóa, đóng trình sửa và làm mới danh sách.
- Giữ bản nháp theo UUID trong lúc polling hoặc đổi thứ tự bảng (không đồng bộ lại prop `name` vào state bản nháp khi `isEditing === true`). Trên màn hình hẹp, dùng popover neo tại Pencil để tránh thay đổi chiều rộng cột.
- Ẩn Pencil nếu thiếu quyền. Tên dài có ellipsis và xem được đầy đủ khi hover hoặc focus. Các nút có nhãn hỗ trợ trình đọc màn hình, dùng được bằng bàn phím và cảm ứng.

### 2.2. Select

```text
Training Job
┌─────────────────────────────────────────────────┐
│ BAF-MLP GPU Epoch 50 · b1c932ae               ▾ │
├─────────────────────────────────────────────────┤
│ Search by name or ID...                         │
│ ✓ BAF-MLP GPU Epoch 50 · b1c932ae               │
│   BAF-MLP GPU Epoch 50 · 738c41ba               │
│   training-93b13a51 · 93b13a51                  │
└─────────────────────────────────────────────────┘
```

Giữ hậu tố ID khi cắt tên dài. Có thể bổ sung dòng phụ cho trạng thái, ngày tạo, compute hoặc revision. Nếu trùng cả tên và 8 ký tự đầu, người dùng phải xem được UUID đầy đủ trước khi chọn. Khi đổi tên, cập nhật nhãn và giữ nguyên lựa chọn theo UUID.

### 2.3. Form tạo và trang chi tiết

```text
Run training
  General information
  Name (optional)   [ BAF-MLP GPU Epoch 50              ]
  Leave blank to generate a name automatically.
  Workspace         [ BAF Training Workspace · a12bc345 ▾ ]
  Compute           [ CPU ] [ GPU ]
                                    [ Cancel ] [ Run training ]

← Training Job
BAF-MLP GPU Epoch 50 ✎                              ● Running
Job ID       b1c932ae ⧉
Workspace    BAF Training Workspace · a12bc345
```

Đặt Name đầu nhóm thông tin cơ bản của form đã có. Giữ tạo nhanh một bước cho Create Workspace, Re-build, Re-deploy hoặc Run nếu luồng hiện tại tạo ngay; với các lượt chạy nền (`BaselineRun`, `MaintenanceRun`, `DriftRun`) chỉ cần tên mặc định lúc tạo và cho đổi tên tại bảng hoặc trang chi tiết. Cho phép đổi tên tại bảng hoặc tiêu đề trang chi tiết. Hộp thoại xác nhận thao tác quan trọng hiển thị cả tên và ID để tránh chọn nhầm.

## 3. Hợp đồng Control Plane

### 3.1. Lưu trữ và migration

- Đề xuất thêm `display_name = models.CharField(max_length=128, blank=True, default="")` cho các model cần lưu tên riêng. Chuỗi rỗng biểu thị dùng tên mặc định. Tên hiệu lực là tên tùy chỉnh hoặc `f"{prefix}-{public_id.hex[:8]}"`.
- Tạo migration mới theo từng đợt trong `training`, `deployment`, `drift`, `catalog`, `ct`, `ctconfig` và `experiments`. Giữ migration cũ và dữ liệu hiện hữu. Bản ghi chưa từng có tên được hưởng mặc định ngay khi đọc.
- Kiểm tra `document.title` của Recipe, Revision, Dataset, `manifest` của ReplayScenario và `ReplayMatrix.title` (`max_length=160`) trước khi chuyển dữ liệu. Ưu tiên dùng tên cũ hợp lệ làm tên ban đầu. Giữ nguyên bản gốc nếu thuộc hợp đồng nội dung. Kiểm kê tên vượt 128 ký tự và báo rõ cách xử lý trước migration, tránh cắt mất dữ liệu. Chỉ có một nguồn tên hiển thị sau chuyển đổi, Reset không khôi phục lại title cũ.
- Đặt validator, helper sinh tên và biểu thức ORM dùng chung tại `services/control-plane/src/common/display_names.py` nếu phù hợp cấu trúc khi triển khai. Từng app sở hữu truy vấn, phân quyền và mutation.
- Áp dụng tìm kiếm và sắp xếp trên tên hiệu lực trước phân trang. Đo query count và hiệu năng PostgreSQL trước khi thêm index, đồng thời kiểm thử trực tiếp biểu thức ORM trên PostgreSQL (không chỉ SQLite) do khác biệt định dạng `Cast(UUID, CharField)`. Không tải toàn bộ danh sách về Web để lọc một trang.

### 3.2. API đề xuất

Giữ nguyên các trường hiện hữu. Các ví dụ chỉ minh họa phần liên quan đến tên. Chốt đường dẫn thực tế trong đợt 0.

| Thao tác | Hợp đồng |
| --- | --- |
| Tạo | Nhận thêm `display_name` tùy chọn. Thiếu trường, `null` hoặc để trống khi tạo thì dùng tên mặc định |
| Đọc | List, detail, option và kết quả mutation trả tên hiệu lực `display_name` cùng `is_default_name` |
| Đổi tên | Ưu tiên `PATCH` detail nếu hỗ trợ metadata. Với command hoặc document có vòng đời riêng, dùng `PATCH .../{id}/metadata/` |
| Khôi phục | Gửi `{"display_name": null}`. Chuỗi rỗng hoặc chỉ có khoảng trắng khi sửa trả 400. PATCH trường khác không làm mất tên |
| Tham chiếu | Giữ UUID liên quan, bổ sung tên tương ứng cho màn hình cần hiển thị. Dùng join hoặc batch để tránh N+1 |

Ví dụ cập nhật thành công một Job có tên trùng với Job khác

```json
{
  "id": "b1c932ae-8635-4d87-a93f-7b840ebf424e",
  "display_name": "BAF-MLP GPU Epoch 50",
  "is_default_name": false,
  "workspace_id": "a12bc345-8635-4d87-a93f-7b840ebf424e",
  "workspace_display_name": "BAF Training Workspace",
  "status": "running"
}
```

Sau khi Reset, cùng UUID trả `display_name: "training-b1c932ae"` và `is_default_name: true`. Xác định trạng thái mặc định từ dữ liệu lưu, kể cả khi người dùng tự đặt tên trùng chuỗi mặc định.

| HTTP | Kết quả đổi tên |
| --- | --- |
| 200 | Lưu thành công, kể cả trùng tên |
| 400 | Dữ liệu không hợp lệ |
| 401 / 403 | Chưa đăng nhập hoặc thiếu quyền theo chính sách endpoint |
| 404 | Tài nguyên không tồn tại hoặc ngoài tenant |
| 409 | Đang xóa hoặc có xung đột cập nhật nghiệp vụ |

### 3.3. Quyền, đồng thời và vòng đời

- Lọc theo tenant, Project và quyền quản lý tài nguyên ở Backend. Quyền predict Public hoặc xem báo cáo không cấp quyền đổi tên. Danh sách gợi ý tìm kiếm phải áp dụng cùng phạm vi quyền.
- Chỉ ghi trường metadata được phép. Kiểm tra điều kiện đang xóa cùng thao tác ghi trong transaction ngắn hoặc truy vấn cập nhật có điều kiện. Rà cả worker ghi toàn bản ghi cũ để tránh ghi đè tên vừa lưu.
- Giữ nguyên timestamp dùng cho timeout, retry, retention, revision và autosave. Không đưa tên vào checksum, khóa idempotency hay điều kiện deduplication nội dung.
- Giữ nguyên UUID, URI S3/MinIO, Harbor tag, tên Docker, Argo Workflow, Kubernetes Deployment, Service, callback, endpoint predict và MLflow Run ID. Đổi tên không kích hoạt workload.

## 4. Kiến trúc Web

| Vị trí | Trách nhiệm |
| --- | --- |
| [ResourceId.tsx](../../web/src/shared/components/data-display/ResourceId.tsx) | Tái sử dụng hiển thị và sao chép ID. Truyền UUID đầy đủ vào `value` |
| `web/src/shared/components/data-display/EditableResourceName.tsx` | Hiển thị tên, Pencil, input, Save, Cancel, Reset, pending, lỗi và điều khiển bàn phím |
| `web/src/shared/lib/resourceName.ts` | Helper định dạng `formatResourceLabel(name, id)`. Dùng chung quy tắc rút gọn UUID với ResourceId, bảo toàn cách hiển thị SHA-256 |
| `web/src/shared/types/resource.ts` | Dùng chung `NamedResource` và `RenameResourcePayload` nếu DTO tương thích |
| `web/src/features/<feature>/` | API, DTO, mutation hook, quyền, query keys, cập nhật cache và tích hợp màn hình |

```tsx
<EditableResourceName
  name={job.display_name}
  isDefaultName={job.is_default_name}
  editable={canRename}
  isPending={renameJob.isPending}
  onSave={(displayName) => renameJob.mutateAsync({ id: job.id, displayName })}
/>
<ResourceId value={job.id} />
```

```ts
const options = jobs.map((job) => ({
  value: job.id,
  label: formatResourceLabel(job.display_name, job.id),
}))
```

Sau khi mutation thành công, cập nhật cache theo UUID từ response và làm mới các danh sách, trang chi tiết, bộ chọn và tham chiếu có liên quan. Ví dụ đổi tên Training Job phải cập nhật cả Job History, Assign Training Job và CT Recipe Selector. Xử lý response polling cũ đến muộn. Khi tên tác động đến lọc hoặc sắp xếp, lấy lại trang có liên quan.

Tái sử dụng query key factory và Select hiện có. Giữ `shared/` độc lập với `features/` và `app/`. Tránh import page chéo feature, phụ thuộc hai chiều, inline query key và invalidate toàn bộ cache. Bổ sung i18n Anh/Việt cho toàn bộ hành vi.

## 5. Lộ trình và tiêu chí nghiệm thu

Triển khai theo lát cắt từ migration, API, Web đến kiểm thử trong từng đợt. Hoàn thành mẫu Training trước khi nhân rộng. Đợt 8 tổng hợp bằng chứng hồi quy cho cả 14 loại.

### Đợt 0 — Kiểm kê và khóa hợp đồng · P0

Chi tiết khóa hợp đồng 14 tài nguyên xem tại [display-name-inventory.md](./display-name-inventory.md).

- [x] Lập bảng cho 14 model gồm nguồn tên cũ, trường kỹ thuật, quyền, trạng thái xóa, đường tạo thủ công và tự động.
- [x] Liệt kê endpoint create, list, detail, selector và DTO tham chiếu. Chốt PATCH detail hay metadata cho từng loại.
- [x] Lập danh sách Table, Select, breadcrumb, dialog, query keys và các caller ngoài Web.
- [x] Kiểm tra timestamp, checksum, khóa đồng thời, tên cũ quá dài và khả năng đọc dữ liệu sau migration.

**Đạt khi** mỗi loại có app chịu trách nhiệm, endpoint cụ thể, các màn hình dùng tên và danh sách bất biến cần kiểm thử.

### Đợt 1 — Thành phần dùng chung · P0

- [x] Viết helper, validator, serializer và biểu thức tìm kiếm, sắp xếp trên tên hiệu lực.
- [x] Tạo EditableResourceName, helper định dạng Select và kiểu dùng chung. Tái sử dụng ResourceId.
- [x] Bổ sung i18n, test giới hạn tên, bàn phím, lỗi, pending, Reset, tooltip và polling.
- [x] Chạy kiểm tra ranh giới kiến trúc Web.

**Đạt khi** component có thể dùng độc lập với từng feature và Backend, Web cùng tuân thủ quy ước tại mục 1.

### Đợt 2 — Training Workspace và Training Job · P0

Nguồn chính gồm [Workspace](../../services/control-plane/src/apps/training/workspace/models.py), [Job](../../services/control-plane/src/apps/training/jobs/models.py) và [TrainingModelPage](../../web/src/features/training/pages/TrainingModelPage.tsx).

- [x] Thêm migration, API và tên Workspace trong DTO Job. Kiểm thử tìm kiếm, phân trang và quyền tenant.
- [x] Cập nhật Workspace Table, Editor, Job Table, Run Training Dialog, Job Detail, History và Assign Training Job.
- [x] Cập nhật Select của CT Automation, cache và điều hướng qua UUID.
- [x] Kiểm tra đổi tên khi Editor autosave và Job đang chạy. Giữ revision, input revision, snapshot, Secrets, Output, quota, reservation và liên kết MLflow.

**Đạt khi** hai Job trùng tên có thể được chọn chính xác qua ID, đổi tên khi chạy và tiếp tục sử dụng Output. Đổi tên Workspace từ tab khác không gây xung đột lưu file.

### Đợt 3 — Build Image và Deployment · P0

Nguồn chính là [deployment/models.py](../../services/control-plane/src/apps/deployment/models.py) và các feature `deployments`, `versions`, `overview`.

- [x] Thêm migration và API cho Build, Deployment. Bao phủ tạo thủ công, Re-build, Re-deploy và CT tự tạo.
- [x] Cập nhật Build History, Console, Register Model, Deployment History, Run Deployment và trang chi tiết.
- [x] Hiển thị tên Deployment đang phục vụ trên Overview và tên Build, Training Job nguồn trên Version Detail khi có liên kết.
- [x] Đối chiếu image URI, runtime name, callback, Champion, số lần restart và endpoint trước, sau đổi tên.

**Đạt khi** đổi tên Build đang chạy hoặc Deployment đang phục vụ không tạo workflow mới và predict tiếp tục hoạt động.

### Đợt 4 — Drift Monitoring · P0

Nguồn chính gồm [drift/models.py](../../services/control-plane/src/apps/drift/models.py) và [DriftMonitoringPage](../../web/src/features/monitoring/pages/DriftMonitoringPage.tsx).

- [x] Thêm migration và API cho Monitor, Run. Giữ `DriftMonitor.name` dành cho loại Monitor và constraint hiện hữu.
- [x] Cập nhật Create Monitor, Monitor Table, Detail, Run Drift, Run History và Report. Giữ cột Monitor type riêng.
- [x] Kiểm tra Run do scheduler tạo, lịch chạy tiếp theo, Reference Data và cleanup.

**Đạt khi** đổi tên Monitor không thay đổi loại, lịch chạy hoặc dữ liệu tham chiếu. Run thủ công và định kỳ đều có tên.

### Đợt 5 — Training Recipe và CT Config Revision · P0

Nguồn chính gồm [Recipe](../../services/control-plane/src/apps/ct/recipes.py), [ConfigRevision](../../services/control-plane/src/apps/ctconfig/models.py) và [Revisions](../../web/src/features/ct/components/revisions/Revisions.tsx).

- [x] Thêm migration và khởi tạo tên từ title hợp lệ. Tách mutation metadata khỏi lưu document, validate và publish.
- [x] Cập nhật Recipe Table, Recipe Selector, Create Revision, Revision Table, Automation và Live CT Banner. Giữ cột Revision, State riêng.
- [x] Khi đăng ký lại cùng Recipe theo Project và checksum, trả tài nguyên hiện có và giữ tên đã đặt.
- [x] Kiểm tra đổi tên Draft, Validated, Published và Superseded. Giữ document, checksum, revision, optimistic lock, Pilot lock, baseline binding, thời điểm publish và nội dung export.

**Đạt khi** đổi tên Recipe hoặc Published Revision không yêu cầu validate, publish, tính lại baseline hay khởi động lại Live CT.

### Đợt 6 — Dataset, Baseline và Maintenance Run · P1

- [x] Thêm migration và API trong [catalog](../../services/control-plane/src/apps/catalog/models.py), [ctconfig](../../services/control-plane/src/apps/ctconfig/models.py) và [ct](../../services/control-plane/src/apps/ct/models/maintenance.py).
- [x] Cập nhật Upload Dataset, Dataset List và Selector. Giữ File name riêng với Name.
- [x] Cập nhật Baseline History, Baseline Selector, Maintenance Runs và các Job liên quan tại Candidate Detail.
- [x] Kiểm tra snapshot digest, file gốc, binding, trạng thái pipeline và tên mặc định của các lượt chạy tự động.

**Đạt khi** chọn đúng Dataset và Baseline trùng tên, truy ngược được các Job của một Maintenance Run và giữ nguyên dữ liệu đã khóa.

### Đợt 7 — Replay và Experiments · P1

Nguồn chính là [experiments/models.py](../../services/control-plane/src/apps/experiments/models.py) và các feature `ct`, `experiments`.

- [x] Thêm migration và API Scenario, Session, Matrix. Chuyển tên Matrix hiện có theo quy tắc tại mục 3.
- [x] Cập nhật Scenario Form, Selector, Create Session, Replay History, Console, Report, Compare Runs và Matrix Workspace.
- [x] Cập nhật tham chiếu Session và Matrix trong Experiments. Giữ quyền xem và quyền sửa độc lập.
- [x] Kiểm tra đổi tên khi Replay chạy hoặc tạm dừng. Đối chiếu cursor, state, seed, tham số, matrix cells và kết quả RQ1/RQ2. Khi đăng ký lại cùng `ReplayScenario` theo `(project, checksum)`, trả tài nguyên hiện có và giữ tên đã đặt.

**Đạt khi** chọn và so sánh đúng các lượt trùng tên, tiếp tục phiên đang dừng và tái lập kết quả với cấu hình gốc.

### Đợt 8 — Hồi quy và phát hành · P0

- [ ] Rà tất cả vị trí còn hiển thị UUID của 14 loại, gồm Table, Select, Detail, Breadcrumb, Dialog và thông báo mới.
- [ ] Chạy ma trận ở mục 6 cho các feature tương ứng. Kiểm tra hai tenant, nhiều tab, polling, tên dài, Anh/Việt, sáng/tối và màn hình hẹp.
- [ ] Kiểm tra PostgreSQL trống và PostgreSQL có dữ liệu cũ, query count, tương thích Web cũ và worker chạy đồng thời.
- [ ] Ghi bằng chứng Docker local, kiểm tra tĩnh K3s và nghiệm thu Production riêng theo mục 7.
- [ ] Cập nhật README và tài liệu skill Backend, Frontend, CT & Replay theo contract đã triển khai.

**Đạt khi** có bằng chứng cho từng nhóm tài nguyên và môi trường, nêu rõ việc chưa kiểm chứng trước khi đánh dấu hoàn thành.

## 6. Ma trận kiểm thử

| ID | Thao tác | Kết quả mong đợi |
| --- | --- | --- |
| DN-01 | Tạo không nhập tên | Đúng prefix và 8 ký tự UUID |
| DN-02 | Tạo hai tài nguyên trùng tên cùng Project | Cả hai thành công với UUID khác nhau |
| DN-03 | Nhập tiếng Việt và khoảng trắng hai đầu | Trim đúng, giữ dấu và khoảng trắng bên trong |
| DN-04 | Nhập 128 và 129 ký tự | Chấp nhận 128, từ chối 129 |
| DN-05 | Sửa thành chuỗi trắng, xuống dòng hoặc ký tự điều khiển | Trả 400, giữ tên cũ |
| DN-06 | Reset bằng null | Trả tên mặc định và cờ true |
| DN-07 | Đổi tên khi Running | Execution tiếp tục |
| DN-08 | Đổi tên sau khi kết thúc | Lưu tên và giữ trạng thái |
| DN-09 | Đổi tên trong lúc xóa | Từ chối an toàn, không phục hồi tài nguyên |
| DN-10 | Tenant khác tìm, đọc hoặc sửa | Không lộ tài nguyên, không cho sửa |
| DN-11 | Tìm bằng tên trùng | Trả đúng tất cả kết quả được phép |
| DN-12 | Tìm bằng UUID đầy đủ và tiền tố | Khớp đúng trong phạm vi quyền |
| DN-13 | Tìm tên mặc định | Tìm được cả bản ghi cũ |
| DN-14 | Copy ID ở bảng | Clipboard nhận UUID đầy đủ |
| DN-15 | Chọn hai tài nguyên trùng tên | Nhãn có ID rút gọn, payload gửi đúng UUID đầy đủ |
| DN-16 | Đổi tên tài nguyên đang được chọn | Nhãn đổi, giá trị giữ nguyên |
| DN-17 | Polling khi nhập hoặc ngay sau lưu | Giữ bản nháp và tên vừa lưu |
| DN-18 | API lưu lỗi | Giữ bản nháp, hiện lỗi, cho thử lại |
| DN-19 | Đổi tên Workspace | Revision và input revision giữ nguyên |
| DN-20 | Đổi tên Deployment đang phục vụ | Không restart Pod, endpoint không đổi |
| DN-21 | Đổi tên Drift Monitor | Lịch chạy và loại Monitor giữ nguyên |
| DN-22 | Đổi tên rồi import lại cùng Recipe | Checksum, UUID và tên đã sửa giữ nguyên |
| DN-23 | Đổi tên Published Revision | Policy, lock và baseline giữ nguyên |
| DN-24 | Đổi tên Replay Session | Cursor, state và kết quả giữ nguyên |
| DN-25 | Migration dữ liệu cũ | Đủ tên hiệu lực, bảo toàn title gốc |
| DN-26 | Worker cập nhật trạng thái đồng thời với rename | Cả tên và trạng thái đều được lưu |
| DN-27 | Tên chứa HTML | Hiển thị dạng văn bản an toàn |
| DN-28 | Tên dài trên màn hình nhỏ | Bố cục ổn định, vẫn đọc được ID |
| DN-29 | Phân trang và sắp xếp khi trùng tên | Thứ tự ổn định, không lặp hoặc mất dòng |
| DN-30 | CT tạo Training, Build và Deployment | Mỗi tài nguyên có tên mặc định đúng loại |

## 7. Kiểm chứng và rollout

### Docker local và PostgreSQL

1. Chạy test tập trung theo app, kiểm tra migration bằng `manage.py makemigrations --check --dry-run` và `manage.py migrate --plan`. Áp dụng migration trên hai DB thử riêng, một DB trống và một DB có dữ liệu từ phiên bản trước.
2. Chạy hồi quy PostgreSQL cho các app liên quan, gồm tranh chấp giữa rename, cập nhật trạng thái và cleanup. Kiểm tra số truy vấn với danh sách có nhiều tham chiếu.
3. Từ `web/`, chạy `pnpm exec vitest run <test-path>` cho phần đã sửa, sau đó `pnpm lint`, `pnpm test:quality` và `pnpm build`.
4. Dùng hai tài khoản thử và hai tab để nghiệm thu xuyên suốt từ Workspace tới Deployment, Monitoring, CT và Replay. Ghi nhận UUID, tên trước/sau và trạng thái nghiệp vụ.

### K3s Production

1. Render overlay và kiểm tra thứ tự migration, API, Celery và Web. Phạm vi dự kiến chỉ cần phát hành Control Plane và Web. Không dự kiến thay đổi runner, Model Server, Terraform, Ansible hoặc Argo Workflow Template.
2. Phát hành theo thứ tự migration bổ sung → Control Plane API và Celery → kiểm tra API bằng Web cũ → Web mới. Kiểm tra tất cả replica trước khi mở giao diện mới.
3. Trên Project thử, kiểm tra tạo tên mặc định, đổi tên, Reset, chọn hai tài nguyên trùng tên, quyền tenant và predict sau khi đổi tên Deployment. Ghi kết quả thực tế riêng với kết quả render.
4. Nếu cần rollback, đưa Web về phiên bản tương thích trước. Giữ cột và dữ liệu tên đã ghi, kiểm tra tương thích worker trước khi hạ Backend. Không reset PostgreSQL, S3/MinIO hoặc Harbor.

### Biên bản nghiệm thu

| Môi trường | Phiên bản / commit | Đợt và ca DN | Kết quả | Bằng chứng hoặc việc còn lại |
| --- | --- | --- | --- | --- |
| PostgreSQL trống và nâng cấp | — | — | Chưa chạy | — |
| Web và Docker local | — | — | Chưa chạy | — |
| K3s kiểm tra tĩnh | — | — | Chưa chạy | — |
| K3s Production | — | — | Chưa chạy | — |
