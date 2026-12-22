# MLLife — Định hướng tái cấu trúc UI/UX Website MLOps PaaS

**Trạng thái đề xuất** · [Lộ trình triển khai và nghiệm thu](./web-ui-ux-roadmap.md)

Mục tiêu là để người dùng luôn biết mình đang thao tác trên tài nguyên nào, trạng thái thực tế ra sao, bước tiếp theo là gì và thao tác đó có ảnh hưởng đến traffic hoặc chi phí hay không. Giữ kiến trúc Feature-driven, giao diện sáng/tối và bộ component đang dùng.

Các hình dưới đây là wireframe đề xuất. Tên, thời gian và số liệu đều là ví dụ. Nhãn giao diện minh họa bằng tiếng Anh, sản phẩm phải có cả tiếng Việt. Dấu `[ ]` biểu diễn nút, `*` bên cạnh dữ liệu biểu diễn phần cần xác minh hoặc bổ sung API. Lưu đồ mô tả cả nhánh thất bại và đường quay lại. Các thay đổi về quyền, compute và tự động hóa phải tuân theo hợp đồng backend hiện hành.

## Bản đồ thao tác

| Người dùng muốn | Điểm bắt đầu | Đích đến |
| --- | --- | --- |
| Phục vụ model có sẵn | Projects → Upload → Preview | Build → Register → Deploy → Test |
| Tự huấn luyện | Training → Workspace → Job | Outputs → Assign → Build từ Job |
| Cập nhật model | Project Settings → Preview | Build mới → Version mới → Compare → Deploy |
| Điều tra dự đoán lỗi | Overview → Endpoints → Prediction Test | Logs → Deployment → Version → Artifact nguồn |
| Xử lý cảnh báo | Notifications → Drift Report | Xem phân phối và bằng chứng chất lượng trong CT |
| Tự động bảo trì | CT → Live → Policy và baseline | Maintenance Run → Gate → Quyết định → Xác minh |
| Thử chính sách | CT → Replay | Report → Experiments → Compare / Matrix |
| Quản lý quyền | Settings → Usage & Plan | Admin được cấp quyền → Accounts → Audit |

## Điều hướng và khung trang

```text
┌─────────────────┬────────────────────────────────────────────────────┐
│ MLLife          │ Search projects                    EN  Theme  Bell │
├─────────────────┼────────────────────────────────────────────────────┤
│ WORKSPACE       │ Projects / Diabetes / Deployments / Build 12       │
│ Model Projects  │ Build 12                          [View version]  │
│ Training        │ Preview · sklearn · Registered as v3               │
│ Experiments     ├────────────────────────────────────────────────────┤
│                 │ Status        Started       Duration       Source  │
│ MODEL PROJECT   │ Ready         10:30         2m 15s         Preview │
│ [Diabetes v]    ├────────────────────────────────────────────────────┤
│ Overview        │ Summary   Logs   Artifacts   Configuration         │
│ Deployments     │                                                    │
│ Model Versions  │  Image ready → Registration completed → Deploy v3  │
│ Monitoring      │                                                    │
│ Continuous      │  [Open deployment console]                         │
│ Training        │                                                    │
│ Project Settings│                                                    │
│ ACCOUNT         │                                                    │
│ Notifications   │                                                    │
│ API Keys        │                                                    │
│ Settings        │                                                    │
│ ADMINISTRATION  │                                                    │
│ Admin Console   │                                                    │
└─────────────────┴────────────────────────────────────────────────────┘
```

- **Workspace** là nhóm điều hướng toàn tài khoản. Training Workspace vẫn là một tài nguyên riêng. Các liên kết từ Project sang Training hoặc Experiments mang bộ lọc Project hiển thị rõ và có thể bỏ.
- **Model Project** dùng chung bộ chọn. Thiếu Project thì hiện lời mời tạo hoặc chọn. URL chi tiết đã có ID luôn thắng lựa chọn gần nhất. ID hết quyền hay sai quan hệ phải dừng ở thông báo phù hợp, không tự mở Project khác.
- **Account** quản lý từng tài khoản. **Administration** chỉ xuất hiện theo quyền. Menu thu gọn thành rail trên tablet và drawer trên điện thoại. Trên màn hình hẹp giữ tên Project và thao tác chính, chuyển thông tin phụ vào chi tiết hàng.
- **Trang danh sách** có tìm kiếm, bộ lọc, bảng và phân trang. **Trang chi tiết** có tên, ID sao chép được, trạng thái, tab và hành động chính. **Trang thực thi** ưu tiên tiến độ, lỗi, log và kết quả. **Báo cáo** đưa kết luận, cỡ mẫu và giới hạn dữ liệu lên trước biểu đồ.
- **Biểu mẫu** chia nhóm theo quyết định. Đánh dấu trường bắt buộc, kiểm tra tại trường, giữ dữ liệu sau lỗi, đưa focus đến lỗi đầu tiên. Cảnh báo khi rời bản nháp chưa lưu. Nút Back của trình duyệt khôi phục bộ lọc và trang danh sách.

## Quy tắc xuyên tính năng

| Tình huống | Cách thể hiện và xử lý |
| --- | --- |
| Chưa tải xong / đang làm mới | Skeleton lần đầu. Khi cập nhật nền, giữ dữ liệu cũ kèm giờ cập nhật và cảnh báo nếu refresh lỗi |
| Chưa có / bộ lọc rỗng / thiếu quyền | Lần lượt hiện tạo mới, xóa bộ lọc hoặc thông báo quyền. Chỉ cung cấp CTA hợp lệ |
| Queued / Running / Stopping / Deleting | Hiển thị tác vụ đang chờ, thời gian, nút xem tiến độ. Khóa gửi trùng. Đóng trang không hủy tác vụ |
| HTTP 202 hoặc mất phản hồi | Theo dõi tài nguyên theo ID. Nếu chưa rõ kết quả, tải lại trạng thái trước khi cho gửi lại |
| Succeeded / Healthy / Unknown | Tách kết quả lần chạy khỏi health hiện tại. Thiếu telemetry hiển thị `—` và lý do |
| Failed / cleanup lỗi | Nêu bước lỗi, thời điểm, hành động khắc phục. Retry chỉ xuất hiện nếu API cho phép |
| Xung đột phiên bản / đổi Champion | Giữ nội dung chưa lưu khi an toàn, tải lại trạng thái đích và yêu cầu xem xét lại trước khi ghi |
| Stop / Delete / Cutover / Rotate key | Hiện tên, ID đích, hệ quả, khả năng khôi phục và nút xác nhận cụ thể. Đưa Delete vào Danger Zone hoặc menu phụ |
| Đổi Project / tài khoản | Bỏ ID con không tương thích, hủy theo dõi cũ, cô lập cache. Không gửi lại thao tác cũ bằng phiên mới |

Dùng [design token hiện hành](../../web/src/app/styles/tokens.css), tone semantic kèm chữ hoặc biểu tượng. Bảng hỗ trợ bàn phím, biểu đồ có tóm tắt văn bản. Giữ focus sau khi đóng dialog, nút icon có tên truy cập, tooltip có thể mở bằng bàn phím. Log hỗ trợ tạm dừng cuộn, sao chép nội dung đã chuẩn hóa và che dữ liệu nhạy cảm. Dùng giờ địa phương có múi giờ, cho xem UTC khi đối chiếu log. ID rút gọn kèm sao chép toàn bộ. Dung lượng dùng KiB/MiB/GiB.

## Thiết kế theo tính năng

### 01 — Projects

Tìm model cần xử lý hoặc bắt đầu từ model có sẵn hay một Workspace mới. [Mã nguồn liên quan](../../web/src/features/projects/pages/ModelProjectPage.tsx).

```text
┌──────────────────────────────────────────────────────────────────────────┐
│ Model Projects                                           [+ New project] │
│ Total 12       Running 7       Needs attention 2       Stopped 3         │
├──────────────────────────────────────────────────────────────────────────┤
│ [Search]    [Status]    [Framework]    [Access]          [Clear filters] │
│ Name             Framework    Access     Serving    Health     Updated   │
│ Diabetes         sklearn      Private    v3         Healthy    2m ago    │
│ BAF              PyTorch      Private    v1         Unknown    1h ago    │
├──────────────────────────────────────────────────────────────────────────┤
│ New project     [Upload existing model]   [Train a new model]             │
└──────────────────────────────────────────────────────────────────────────┘
```

```mermaid
flowchart TD
    A[New project] --> B{Nguồn model}
    B -->|Có model| C[Thông tin và quyền truy cập]
    C --> D[Raw Model hoặc MLflow Package]
    D --> E[Schema, Transformer, dependencies và dữ liệu]
    E --> F{Kiểm tra hợp lệ}
    F -->|Lỗi| D
    F -->|Đạt| G[Tạo Preview]
    G --> H[Overview hoặc Build image]
    B -->|Huấn luyện| I[Training Workspace rồi Assign]
```

- Giữ tìm theo tên, mô tả, framework. Phân biệt Version mới nhất và Version đang chạy. Ghi rõ phạm vi thống kê nếu API phân trang. Thiếu health thì ẩn KPI phụ hoặc hiển thị chưa có dữ liệu.
- Với model upload, kiểm tra định dạng và dung lượng từng file. Khi chọn Transformer, giải thích yêu cầu schema đầu vào thô. Thu gọn metrics, params, insights và feature importance. Review hiển thị file nào đã tải xong, lỗi nào cần sửa.
- Chỉ tạo Project sau khi xác nhận. Chọn Training mở Workspace, tránh tạo Project rỗng trước khi Assign.

### 02 — Project Settings

Màn hình bổ sung thuộc Projects, tái sử dụng form chỉnh Preview và thao tác metadata hiện có. [Mã nguồn liên quan](../../web/src/features/projects/pages/NewModelProjectPage.tsx).

```text
┌──────────────────────────────────────────────────────────────────────────┐
│ Diabetes / Project Settings                                              │
│ General    Model Preview    Access    Danger Zone                        │
├──────────────────────────────────────────────────────────────────────────┤
│ Serving v3                               Preview · Saved changes         │
│ Model          model.joblib                          [Replace]           │
│ Transformer    preprocessor.skops                    [Replace]           │
│ Input schema   input_schema.json                     [Review]            │
│ Requirements   requirements.txt                      [Edit]              │
├──────────────────────────────────────────────────────────────────────────┤
│ Changes apply to the next build.              [Save preview]             │
└──────────────────────────────────────────────────────────────────────────┘
```

```mermaid
flowchart TD
    A[Project Settings] --> B{Mục đích}
    B -->|Thông tin hoặc Access| C[Xem phạm vi rồi lưu]
    B -->|Preview| D[Chỉnh artifact và kiểm tra]
    D --> E[Lưu Preview]
    E --> F[Build mới nếu người dùng chọn]
    B -->|Xóa| G[Liệt kê tác động và xác nhận]
    G --> H{Cleanup}
    H -->|Chưa xong| I[Theo dõi hoặc xử lý lỗi]
    H -->|Hoàn tất| J[Danh sách Project]
```

- General giữ tên và mô tả. Access giải thích ảnh hưởng khi đổi Public/Private. Mỗi tab chỉ lưu nhóm trường mình quản lý.
- Hiện song song Preview và Champion. Lưu Preview không làm đổi snapshot đã đăng ký. Khi thay file, chỉ báo đã lưu sau khi API xác nhận.
- Danger Zone trình bày tài nguyên sẽ dọn, lịch sử Training được giữ theo hợp đồng và ràng buộc hiện tại. Tránh hứa xóa vĩnh viễn mọi phiên bản object S3.

### 03 — Overview

Xem model đang phục vụ, thử request và tìm nguyên nhân bất thường. [Mã nguồn liên quan](../../web/src/features/overview/pages/ProjectOverviewPage.tsx).

```text
┌──────────────────────────────────────────────────────────────────────────┐
│ Diabetes  Private  Champion v3                 [Test prediction] [Stop]  │
│ Health Healthy     Requests* 12540    P95* 24ms    Errors* 0.12%         │
├──────────────────────────────────────────────────────────────────────────┤
│ Summary    Endpoints    Prediction Test    Metrics    Logs               │
│ [Champion] [Fixed v3]                       [Single JSON] [Batch CSV]    │
│ smoke.csv    100 rows    90 labeled          [Validate] [Run]            │
│ Processed 100    Successful 95    Failed 5    Accuracy 80/86 (93.02%)    │
├──────────────────────────────────────────────────────────────────────────┤
│ [Show errors]   [Download results]                  [View deployment]    │
└──────────────────────────────────────────────────────────────────────────┘
```

```mermaid
flowchart TD
    A[Overview] --> B{Đang phục vụ}
    B -->|Chưa| C{Có Build đủ điều kiện}
    C -->|Có| D[Mở Run Deployment]
    C -->|Không| E[Build từ nguồn thuộc Project]
    B -->|Có| F[Chọn Champion hoặc Version cố định]
    F --> G[Kiểm tra JSON hoặc header CSV]
    G --> H{Hợp lệ}
    H -->|Chưa| G
    H -->|Có| I[Predict và tổng hợp từng dòng]
    I --> J[Xuất kết quả hoặc điều tra lỗi]
```

- Summary hiển thị Deployment, thời điểm health check, tài nguyên, tóm tắt Monitoring và CT. Link đến Version cho mã nguồn, thuộc tính và Reference. Metrics có khoảng thời gian và đơn vị. Chỉ dùng số liệu có nguồn.
- Endpoints giải thích Champion có thể đổi sau cutover. Cho copy URL, ví dụ cURL/Python, input và output theo schema. Dùng placeholder cho credential. Test ghi rõ đích trước khi chạy, tránh âm thầm đổi Version giữa lô.
- Accuracy = số đúng / số dự đoán thành công có nhãn hợp lệ. Ví dụ 90 dòng có nhãn, 4 trong đó lỗi, 80 đúng trên 86. Failed vẫn tính cả 5 request lỗi. Mẫu số 0 hiển thị “Chưa có nhãn hợp lệ”. Phân biệt dòng CSV sai trước khi gửi với lỗi HTTP.
- Dùng chung quyết định hành động giữa header và vùng trống. Stop xác nhận Deployment đang chạy. Deploy tại Overview chỉ mở Console.

### 04 — Deployments

Theo dõi từng lần triển khai độc lập với lần tạo image và bước đăng ký. [Mã nguồn liên quan](../../web/src/features/deployments/pages/DeploymentPage.tsx).

```text
┌──────────────────────────────────────────────────────────────────────────┐
│ Deployments                              [Build image] [Deploy version]  │
│ Active    v3    Healthy    Started 10:00              [Logs] [Stop]      │
├──────────────────────────────────────────────────────────────────────────┤
│ Deployments    Builds                                                    │
│ Attempt   Version    Build    Status       Started    Action             │
│ D-17      v3         B-12     Running      10:00      [Details]          │
│ D-16      v3         B-12     Failed       09:45      [Logs]             │
├──────────────────────────────────────────────────────────────────────────┤
│ B-12      Preview    Image ready    Registered v3    [Run deployment]    │
└──────────────────────────────────────────────────────────────────────────┘
```

```mermaid
flowchart TD
    A[Preview hoặc Output đã gán] --> B[Build image]
    B -->|Failed| C[Logs và Rebuild]
    B -->|Ready| D[Register rõ ràng]
    D --> E[Version đã đăng ký]
    E --> F[Chọn đúng Build và mở Console]
    F --> G[Deploy]
    G --> H{Kết quả}
    H -->|Lỗi hoặc chưa rõ| I[Đối chiếu trạng thái và logs]
    H -->|Thành công| J[Kiểm tra health]
    J --> K[Stop và chờ xác nhận]
    K -->|Đã dừng| F
```

- Builds hiển thị nguồn, trạng thái đóng gói, trạng thái đăng ký và Version. Image đã dọn cần Rebuild. Registration lỗi cho xử lý tại bước đó nếu hợp đồng cho phép.
- Deployments hiển thị từng attempt, kể cả nhiều attempt cùng Build. Header tách Champion hiện tại khỏi Version đích. Không cho Stop nhầm từ lịch sử. Tiếp tục dùng [useRunDeployment](../../web/src/features/deployments/hooks/useRunDeployment.ts) để kiểm tra quan hệ và điều kiện.
- Console có Summary, Timeline, Logs, Configuration. Chỉ ghi “đang cấp node”, “pull image” hoặc “readiness” khi có sự kiện tương ứng. Khi thiếu dữ liệu, hiển thị chờ executor kèm lần cập nhật gần nhất. Không suy ra tiến độ từ thời gian.
- Stop giữ Version và image nếu hợp đồng cho phép triển khai lại. Trong lúc stopping hoặc unconfirmed không mở thêm lần chạy xung đột.

### 05 — Model Versions (Evolution)

Tra cứu nguồn gốc, so sánh và lựa chọn Version. Giữ tên module evolution trong mã. [Mã nguồn liên quan](../../web/src/features/evolution/pages/EvolutionPage.tsx).

```text
┌──────────────────────────────────────────────────────────────────────────┐
│ Model Versions                                      [Compare selected]   │
│ Select    Version    Role          Source          Metric       Created  │
│ [x]       v4         Candidate     CT Run 4        0.894        10m ago  │
│ [x]       v3         Champion      Job 8           0.882        Yesterday │
├──────────────────────────────────────────────────────────────────────────┤
│ v3    Summary  Artifacts  Metrics  Lineage  Monitoring  Deployments      │
│ Job 8  ->  Build 12  ->  v3  ->  D-17                      [Details]     │
└──────────────────────────────────────────────────────────────────────────┘
```

```mermaid
flowchart TD
    A[Versions] --> B[Chọn Version]
    B --> C[Artifacts và Lineage]
    B --> D[Chọn Version đối chiếu]
    D --> E{Cùng dữ liệu và định nghĩa metric}
    E -->|Có| F[Chênh lệch và chiều tốt hơn]
    E -->|Chưa rõ| G[Hiện số gốc và cảnh báo]
    B --> H{Đủ điều kiện deploy}
    H -->|Có| I[Run Deployment]
    H -->|Không| J[Giải thích ràng buộc]
```

- Hiển thị Champion, Candidate theo dữ liệu thật. Một Version được đăng ký chưa chắc đã được phục vụ. Không suy vai trò từ thứ tự tạo.
- Artifacts gom Model, Transformer, schema, labels, requirements, code và Reference. Phân biệt file cố định và file được bổ sung sau đăng ký. Hiện nguồn, ngày, kích thước nếu có, Preview và tải bản gốc theo quyền.
- Compare giữ Version trái/phải trên URL. Với accuracy từ 88,2% lên 89,4%, ghi +1,2 điểm phần trăm. Không kết luận tốt hơn nếu khác bộ đánh giá.
- Tab Monitoring lọc đúng version_id và liệt kê mọi Monitor khớp. Chỉ cho tạo nếu đây là Version đang phục vụ theo contract hiện tại. Khi xóa, hiển thị ràng buộc CT và hậu quả dọn image.

### 06 — Training

Soạn dữ liệu và mã trong Workspace, theo dõi Job bằng snapshot riêng, rồi gán output. [Mã nguồn liên quan](../../web/src/features/training/pages/TrainingWorkspacePage.tsx).

```text
┌──────────────────────────────────────────────────────────────────────────┐
│ Training    Workspaces | Jobs*                         [+ New workspace] │
│ Diabetes / Workspace 3       Saved        [History] [Environment] [Run]  │
├──────────────────────────────────────────────────────────────────────────┤
│ Input tree        | train.py                   | Configuration           │
│  data/train.csv   |                            | sklearn   CPU 2         │
│  train.py         | model.fit(X, y)            | RAM 4 GiB               │
│  requirements.txt |                            | Timeout 1h              │
├──────────────────────────────────────────────────────────────────────────┤
│ Job 8 · Snapshot · Read only                             [Stop]          │
│ Summary    Logs    Metrics    Inputs    Outputs    Configuration         │
│ Preparing input > Queued > Running > Uploading > Completed               │
└──────────────────────────────────────────────────────────────────────────┘
```

```mermaid
flowchart TD
    A[Workspace] --> B[Lưu file và compute]
    B -->|Lỗi| A
    B -->|Đã lưu| C[Run với revision và run key]
    C --> D[Job snapshot và Preparing Input]
    D --> E{Kết quả}
    E -->|Failed hoặc Stopped| F[Xem lỗi và về Workspace]
    E -->|Completed| G[Kiểm tra model khả dụng]
    G --> H[Chọn Project mới hoặc có sẵn]
    H --> I[Map model, Transformer và metadata]
    I --> J[Assign rồi Build từ Job]
```

- Workspaces giữ UUID, số Job, trạng thái, thời gian và bộ lọc. Nút Run từ danh sách mở terminal cho người dùng xem cấu hình trước khi gửi. Jobs toàn tài khoản và tên thân thiện phụ thuộc API. Không cho xóa Workspace còn Job.
- Editor giữ thao tác file bằng menu và bàn phím, tiến độ upload, chỉ báo dung lượng, Saving/Saved/Failed. Environment và Secrets nằm ngoài cây file. Run phải chờ lưu tất cả. Tài nguyên bị khóa khi đang chạy hoặc cleanup.
- Job đã gửi là snapshot chỉ đọc. Hiện CPU, RAM, GPU, elapsed và mốc provisioning nếu có. Phân biệt đang đợi telemetry với sử dụng 0%. Đóng trang không dừng Job. Muốn chạy lại thì trở về Workspace và gửi Job mới.
- Chỉ bật Continue khi Job hoàn tất và model đã xác minh còn tồn tại. Chọn rõ file kể cả khi chỉ có một model, không tự đoán vai trò từ tên. Assign vào Project có sẵn giữ metadata và Preview. Khi output_revision xung đột, yêu cầu tải lại trước khi lưu.

### 07 — Monitoring

Theo dõi phân phối dữ liệu theo Version, từ cấu hình Monitor đến từng Drift Run. [Mã nguồn liên quan](../../web/src/features/monitoring/pages/DriftMonitoringPage.tsx).

```text
┌──────────────────────────────────────────────────────────────────────────┐
│ Monitoring / Diabetes                                   [+ New monitor]  │
│ Overview    Monitors    Run history                                      │
├──────────────────────────────────────────────────────────────────────────┤
│ Daily drift   v3   Reference R2    Last check 10:00        [Run now]     │
│ Run 21        Completed     Drift detected                  [Report]     │
│ 7 / 20 features affected     Reference 10000     Current 1240            │
├──────────────────────────────────────────────────────────────────────────┤
│ Feature           Test           Score     Threshold       Result        │
│ age               PSI            0.24      0.20            Drift         │
└──────────────────────────────────────────────────────────────────────────┘
```

```mermaid
flowchart TD
    A[Chọn Version đang chạy] --> B[Reference có sẵn hoặc upload]
    B --> C[Quy tắc và lịch nếu hỗ trợ]
    C --> D[Lưu Monitor]
    D --> E[Run]
    E --> F{Kết quả}
    F -->|Thiếu dữ liệu| G[Kiểm tra cửa sổ và traffic]
    F -->|Lỗi| H[Xem log]
    F -->|Đủ dữ liệu| I[Drift Report]
    I --> J[Chi tiết feature và đối chiếu CT]
```

- Tách trạng thái thực thi khỏi kết luận drift. Tỷ lệ = số Run phát hiện drift / số Run hoàn thành có kết luận hợp lệ trong phạm vi hiển thị. Mẫu số 0 hiện chưa đủ dữ liệu. Ghi rõ nếu thống kê chỉ trên một trang.
- Tại màn hình tạo, hiển thị Version đích, thời gian lấy mẫu, Reference và ngưỡng. Nếu Champion thay đổi trước khi lưu, yêu cầu xác nhận lại đích. Không tự dùng dữ liệu Version mới.
- Report dẫn đến biểu đồ so sánh phân phối, các feature bị ảnh hưởng và chi tiết phép đo. Drift không tự chứng minh accuracy giảm. Chỉ liên kết CT đúng Project, nêu rõ khi chưa có bằng chứng tương ứng.

### 08 — Continuous Training

Giúp người dùng phân biệt theo dõi thật, mô phỏng và quyền thay đổi Champion. Xem [hợp đồng CT](./ct-replay-self-service-architecture.md). [Mã nguồn liên quan](../../web/src/features/ct/pages/ContinuousTrainingPage.tsx).

```text
┌──────────────────────────────────────────────────────────────────────────┐
│ Continuous Training / Diabetes                  Live · Manual approval   │
│ Overview   Configuration   Live Operations   Replay   History            │
├──────────────────────────────────────────────────────────────────────────┤
│ Champion v3      Policy r4      Baseline Ready       Labels pending 45   │
│ Quality trend       Last decision Hold               [View evidence]     │
├──────────────────────────────────────────────────────────────────────────┤
│ Maintenance M7    Gate PASS     Candidate v4     Awaiting approval       │
│ [Compare v3 vs v4]                 [Reject] [Review cutover]             │
└──────────────────────────────────────────────────────────────────────────┘
```

```mermaid
flowchart TD
    A[Chọn Live hoặc Replay] --> B[Kiểm tra Version và quyền]
    B --> C[Chọn snapshot, policy và baseline]
    C --> D{Chế độ}
    D -->|Live| E[Feedback và Evidence Windows]
    E --> F{Policy}
    F -->|Keep hoặc Hold| E
    F -->|Retrain| G[Train, Build, Register và Stage]
    G --> H{Gate}
    H -->|FAIL| I[Giữ Champion và xem lý do]
    H -->|PASS| J{Chế độ công bố}
    J -->|Stop at Candidate| K[Giữ Candidate]
    J -->|Manual| L[Chờ quyết định]
    L -->|Từ chối| I
    L -->|Duyệt| M[Chuẩn bị baseline và kiểm tra đích]
    J -->|Automatic| M
    M --> N[Cutover và probe]
    N -->|Đạt| O[Applied và theo dõi Champion mới]
    N -->|Lỗi| P[Rollback và xác minh]
    D -->|Replay| Q[Console theo scenario và quyền của phiên]
```

**Configuration.** Chọn mục đích trước, sau đó kiểm tra readiness theo Version cụ thể. Từng dòng hiện điều kiện, trạng thái và đường sửa. Không suy Setup đạt vì đã có Dataset hoặc Policy. Checklist phản ánh quyền và chế độ. Tách Draft, Published và Active.

| Bước | Cần thấy trước khi tiếp tục |
| --- | --- |
| Dataset | Snapshot, vai trò, split, schema, số dòng và lỗi mapping |
| Policy | Cửa sổ, ngân sách nhãn, điều kiện Keep/Hold/Retrain, cooldown, baseline và ngưỡng nâng cao |
| Automation | Recipe, nguồn Job, compute, quyền chạy và cơ chế công bố nếu áp dụng |
| Review | Version, revision, thay đổi với bản cũ, khả năng phát sinh compute và ảnh hưởng traffic |

**Live Operations.** Giữ Evidence Windows, Label Requests, Inbox và Maintenance Runs. Giữ bộ lọc episode khi đi từ tổng quan đến bằng chứng, tách Inbox toàn Project. Với Hold hiển thị lý do và thời điểm xét lại nếu có. Gate PASS và Applied là hai mốc riêng. Khi rollback thất bại, hiển thị cảnh báo cần can thiệp và chặn thao tác xung đột.

**Replay Console.** Ghim Version, snapshot, revision và scenario. Hiện rõ record_only hoặc candidate_only. Chế độ chỉ ghi nhận không cần recipe hay quyền deploy. Nếu tạo Candidate, giải thích compute và ràng buộc phê duyệt của phiên. Không áp dụng Automatic của Live cho Replay.

```text
Replay / Session 17        Paused         Pinned v3 · r4 · Dataset S2
[Step] [Auto] [Pause] [Resume] [Stop]                 [View report]
Events 420/1000      Labels 360      Windows 4      Decisions 2
Event time 10:12     Feedback time 10:18
Quality trend        Decision timeline              [Window details]
```

```mermaid
flowchart LR
    A[Ready] --> B[Step hoặc Auto]
    B --> C[Đọc trạng thái phiên]
    C --> D[Pause rồi chờ Paused]
    D -->|Resume| C
    C --> E[Stop rồi chờ Stopped]
    C --> F[Completed hoặc Failed]
    E --> G[Xem kết quả khả dụng]
    F --> G
```

Chỉ bật lệnh hợp lệ cho trạng thái server trả về. Pause phiên không bảo đảm dừng pipeline đã phát sinh. History liên kết revision, baseline, phiên, quyết định, tiến độ công bố và kết quả rollback theo ID.

### 09 — Experiments

Đối chiếu nhiều lượt chạy và đọc kết quả nghiên cứu. CT vẫn sở hữu việc cấu hình một phiên Replay. [Mã nguồn liên quan](../../web/src/features/experiments/pages/ExperimentsPage.tsx).

```text
┌──────────────────────────────────────────────────────────────────────────┐
│ Experiments                                        [Create matrix]       │
│ Runs    Compare    Matrix    Benchmarks    Resilience                    │
├──────────────────────────────────────────────────────────────────────────┤
│ [Project] [Dataset] [Policy] [Seed] [Outcome]                            │
│ [x] Run 31    S2    r4    42     Completed    Recovery 3 windows         │
│ [x] Run 32    S2    r5    42     Incomplete   Recovery unavailable       │
├──────────────────────────────────────────────────────────────────────────┤
│ [Compare selected]                       [Open source replay]            │
└──────────────────────────────────────────────────────────────────────────┘
```

```mermaid
flowchart TD
    A[Experiments] --> B{Mục tiêu}
    B -->|So sánh| C[Chọn Run và đối chiếu đầu vào]
    C --> D[Bảng metric và bằng chứng]
    B -->|Matrix| E[Dataset, policies, scenarios và seeds]
    E --> F[Xem số lượt, quyền và ngân sách]
    F --> G[Chạy và xem từng ô]
    B -->|RQ1| H[Benchmark và protocol]
    B -->|RQ2| I[Resilience Report]
    I -->|Operator được phép| J[Review target, chạy, xác minh cleanup]
```

- Giữ link đến báo cáo cũ. Tái sử dụng Matrix và Compare hiện có trong CT. Khi tham số khác nhau, chỉ rõ biến đang so sánh. Không biến ô lỗi, thiếu cửa sổ hay chưa phục hồi thành giá trị 0.
- RQ1 hiển thị protocol, dataset, baseline, recovery, số lượt hợp lệ và bằng chứng. RQ2 hiển thị scenario, target, expected/observed, thời gian phục hồi và cleanup. Đối chiếu [hướng dẫn benchmark](./rq1-rq2-benchmark-guide.md).
- Quyền đọc báo cáo tách khỏi quyền khởi chạy. Mở lại URL báo cáo không phát lệnh chạy.

### 10 — API Keys

Tạo và quản lý khóa theo phạm vi Project, nhận biết ảnh hưởng trước khi thay khóa. [Mã nguồn liên quan](../../web/src/features/api-keys/pages/ApiKeyPage.tsx).

```text
┌──────────────────────────────────────────────────────────────────────────┐
│ API Keys                                                [+ Create key]   │
│ [Scope] [Search]                                                         │
│ Name       Prefix       Access          Created       Last used*         │
│ Backend    abc...       Diabetes        Dec 10        2m ago       [...] │
├──────────────────────────────────────────────────────────────────────────┤
│ Create key   Name  >  Allowed projects  >  Review  >  Copy once          │
│ Access       Selected projects (1)                     [Generate]        │
└──────────────────────────────────────────────────────────────────────────┘
```

```mermaid
flowchart TD
    A[Đặt tên] --> B[Chọn phạm vi và xem lại]
    B --> C[Generate và hiển thị một lần]
    C --> D[Sao chép rồi đóng]
    D --> E[Danh sách chỉ có prefix]
    E --> F{Thay đổi}
    F -->|Sửa| B1[Lưu phạm vi và metadata]
    F -->|Regenerate| G[Cảnh báo client bị ảnh hưởng]
    G --> C
    F -->|Xóa| H[Xác nhận và cập nhật danh sách]
```

- Phân biệt All models, danh sách cụ thể và không còn model hợp lệ. Không tự mở rộng quyền khi Project bị xóa. Cho copy ví dụ gọi API với biến môi trường.
- Không đưa secret vào URL, cache lâu dài, log hoặc toast. Regenerate phải nói rõ hệ quả với khóa cũ. Last used, expiration và rotation có thời gian chuyển tiếp cần hợp đồng riêng.

### 11 — Notifications

Từ một sự kiện mở đúng trang xử lý mà không phải tìm lại tài nguyên. [Mã nguồn liên quan](../../web/src/features/notifications/lib/notificationRoutes.ts).

```text
┌──────────────────────────────────────────────────────────────────────────┐
│ Notifications                                     [Mark all as read*]    │
│ All   Unread   Requires attention*             [Search] [Type]           │
├──────────────────────────────────────────────────────────────────────────┤
│ Today   Deployment failed      Diabetes / D-16    2m    [View logs]      │
│         Training completed     BAF / Job 8        1h    [Outputs]        │
│         Approval required*     Diabetes / M7      2h    [Review]         │
└──────────────────────────────────────────────────────────────────────────┘
```

```mermaid
flowchart TD
    A[Thông báo] --> B{Có ID đích}
    B -->|Có| C[Mở chi tiết và kiểm tra quyền]
    C -->|Được phép| D[Xem và quyết định tại trang đích]
    C -->|Đã xóa hoặc mất quyền| E[Thông báo và quay lại]
    B -->|Thiếu| F[Danh sách gần nhất đúng phạm vi]
```

- Dropdown và trang đầy đủ dùng cùng bộ phân giải. Giữ search, read status, type và phân trang. Phân biệt lỗi tải với hộp thư trống.
- Project → Overview, Build → Console, Deployment → attempt, Training → Job, Drift → Report, CT → Maintenance Run. Thiếu metadata thì về danh sách có bộ lọc an toàn. Không chọn bản ghi mới nhất thay thế.
- Đọc thông báo không đồng nghĩa xử lý xong yêu cầu. Không duyệt hay chạy lại trực tiếp từ link.

### 12 — Settings

Quản lý tài khoản cá nhân và xem quyền sử dụng nền tảng. [Mã nguồn liên quan](../../web/src/features/settings/pages/ProfileSettingPage.tsx).

```text
┌──────────────────────────────────────────────────────────────────────────┐
│ Account Settings                                                         │
│ Profile      Security      Preferences      Usage & Plan*      Danger Zone │
├──────────────────────────────────────────────────────────────────────────┤
│ Profile        Avatar   Display name   Email   Tenant ID [Copy]          │
│ Security       Password                                [Change password] │
│ Preferences    Language EN       Theme System                            │
├──────────────────────────────────────────────────────────────────────────┤
│ Danger Zone    Account deletion                        [Review impact]   │
└──────────────────────────────────────────────────────────────────────────┘
```

```mermaid
flowchart TD
    A[Settings] --> B{Nội dung}
    B -->|Profile| C[Kiểm tra và lưu]
    B -->|Security| D[Yêu cầu OTP]
    D --> E[Xác minh và đổi mật khẩu]
    E --> F[Cập nhật phiên hiện tại]
    B -->|Preferences| G[Đồng bộ Header]
    B -->|Xóa| H[Giải thích lưu giữ và xác nhận]
```

- Phản hồi lưu theo từng nhóm. OTP có trạng thái gửi, hết hạn, lỗi và gửi lại theo server. Không tuyên bố mọi access token bị vô hiệu tức thì.
- Preferences và Header dùng chung nguồn state. Usage & Plan chỉ hiển thị giới hạn, quyền và mức dùng có dữ liệu, phân biệt chưa biết với hết quota.
- Danger Zone phân biệt xóa tài khoản và xóa Project. Trình bày thời gian lưu giữ theo chính sách backend.

### 13 — Admin Console

Tra cứu tài khoản, quản trị quyền và theo dõi hoạt động có ảnh hưởng nhiều người dùng. [Mã nguồn liên quan](../../web/src/features/admin/pages/AdminPage.tsx).

```text
┌──────────────────────────────────────────────────────────────────────────┐
│ Admin Console                                                            │
│ Overview*   Accounts   Plans   Resource usage*   Retention   Audit       │
├──────────────────────────────────────────────────────────────────────────┤
│ [Email or tenant ID]     [Plan]     [Status]                             │
│ Tenant       Plan           Status       Effective access      Action    │
│ T-771...     Research       Active       Replay                [Review]  │
├──────────────────────────────────────────────────────────────────────────┤
│ Change plan     Current -> Proposed    [View changes] [Confirm]          │
└──────────────────────────────────────────────────────────────────────────┘
```

```mermaid
flowchart TD
    A[Kiểm tra quyền Admin] -->|Từ chối| B[Không hiển thị dữ liệu]
    A -->|Cho phép| C[Chọn tài khoản hoặc Plan]
    C --> D[Đối chiếu quyền trước và sau]
    D --> E[Xác nhận đúng phạm vi]
    E --> F[Tải lại quyền và xem Audit]
    A -->|Retention| G[Xem tiến độ và lý do lỗi]
    G --> H[Retry khi được phép rồi đối chiếu Audit]
```

- Giữ Accounts, Plans, Retention và Audit. Ưu tiên tìm theo email/Tenant ID. Khi sửa Plan dùng chung, ghi rõ phạm vi ảnh hưởng. Phân biệt quyền hiệu lực với quyền theo gói nếu API cung cấp.
- Overview và Resource Usage cần thống kê có phân quyền. Không tải dữ liệu từng tenant về trình duyệt để tự tổng hợp. Quyền quản trị tài khoản không mặc nhiên cho phép thực thi workload.
- Retention phân biệt đang chờ, đang dọn và thất bại. Audit hiển thị actor, thời gian, action, target và outcome đã loại bỏ dữ liệu nhạy cảm.

## Tham khảo thiết kế

- [AWS SageMaker Model Registry](https://docs.aws.amazon.com/sagemaker/latest/dg/model-registry-deploy.html) gợi ý cách trình bày Version được chọn khi deploy.
- [Vercel Build Logs](https://vercel.com/docs/deployments/logs) gợi ý cách điều tra lỗi theo từng lần Build.
- [Databricks MLflow Runs](https://docs.databricks.com/aws/en/mlflow/runs) gợi ý bảng đối chiếu tham số và metric.
- [Google Cloud Model Monitoring](https://docs.cloud.google.com/gemini-enterprise-agent-platform/machine-learning/model-monitoring/set-up-model-monitoring) gợi ý cách trình bày baseline và cửa sổ đánh giá. MLLife giữ quan hệ nhiều Monitor trên một Version.

Chuyển sang [lộ trình triển khai](./web-ui-ux-roadmap.md) để xem thứ tự thay đổi, điều kiện API và các ca nghiệm thu.
