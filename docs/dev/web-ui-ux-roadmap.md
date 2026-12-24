# MLLife — Lộ trình triển khai UI/UX Website MLOps PaaS

**Trạng thái kế hoạch.** Các ô là công việc cần xác minh hoặc triển khai. Tính năng có sẵn được giữ và kiểm thử hồi quy. Xem [định hướng, wireframe và lưu đồ](./web-ui-ux-design.md) theo số màn hình ở bảng dưới.

## Phân kỳ và phụ thuộc

| Đợt | Phạm vi | Màn hình | Điều kiện đầu ra |
| --- | --- | --- | --- |
| 0 | Sửa sai lệch nghiệp vụ | 03–08 | Đúng tài nguyên, không gợi ý sai thao tác |
| 1 | Điều hướng, trạng thái và component | Toàn Web | Layout, URL, quyền và xử lý lỗi thống nhất |
| 2 | Projects, Overview, Model Versions | 01–03, 05 | Tạo, sửa, test và so sánh đúng Version |
| 3 | Deployments và Training | 04, 06 | Truy vết được từ input đến endpoint |
| 4 | Monitoring, Live CT và Replay | 07–08 | Phân biệt rõ bằng chứng, quyết định và công bố |
| 5 | Experiments và RQ1/RQ2 | 09 | So sánh tái lập được và tách quyền vận hành |
| 6 | Account và Administration | 10–13 | Truy cập đúng quyền và liên kết đúng tài nguyên |
| 7 | Hồi quy và phát hành | Toàn Web | Có bằng chứng Docker và K3s riêng |

```mermaid
flowchart LR
    A[0 Sửa lỗi] --> B[1 Nền tảng]
    B --> C[2 Model lifecycle]
    C --> D[3 Execution]
    D --> E[4 Monitoring và CT]
    E --> F[5 Experiments]
    B --> G[6 Account và Admin]
    D --> H[Chốt link đến từng lần chạy]
    E --> H
    H --> G
    F --> I[7 Nghiệm thu]
    G --> I
```

Có thể làm Profile, API Keys và khung Admin ngay sau Đợt 1. Phần Notifications cần đợi định danh đích của Đợt 3–4. Dùng các route Build và Deploy hiện tại làm cầu nối giữa Đợt 2 và 3. Không bắt buộc đổi tên package, URL API hay schema DB chỉ để đổi nhãn UI.

## Nguyên tắc giao việc

- Mỗi thay đổi gồm trang gọi, hook, DTO, quyền, cache, i18n và test cần thiết cho một hành vi hoàn chỉnh. Xem [kiến trúc Web](../../web/README.md) và [router](../../web/src/app/router/AppRouter.tsx).
- Giữ logic nghiệp vụ trong feature. Shared chỉ nhận dữ liệu và callback, không import app hoặc features. Không import page chéo feature, không thêm query key inline, không dùng API module để import UI.
- Trước khi thêm endpoint, đối chiếu Network, query hiện có và serializer. Backend trả trạng thái nghiệp vụ, quyền hiệu lực và nguyên nhân chặn. Web quyết định bố cục và giải thích. Kiểm tra lại quyền tại API kể cả khi nút đã ẩn.
- Nếu cần đổi DB thì tạo migration mới. Phát hành API tương thích trước FE. Không phát sinh thay đổi ngầm về billing, quota, quyền, điều kiện deploy hoặc cutover.
- Tách hạng mục cần API ra khỏi phần trình bày có thể giao trước. Không dùng số giả trong bản phát hành. Chỉ đánh dấu hoàn tất phần nâng cao khi có dữ liệu và kiểm thử tương ứng.

### Danh sách hợp đồng cần rà từ đầu

| Hạng mục | Nguồn cần kiểm tra | Nếu thiếu |
| --- | --- | --- |
| Health và KPI | Project, deployment, telemetry theo time range | Giữ health có timestamp, ẩn KPI chưa có nguồn |
| Lịch sử deploy | useDeployments, useDeployment, build_id, version_id | Lọc đúng Project, bổ sung phân trang server khi cần |
| Timeline | Execution events có ID, phase, timestamp và reason | Giữ status và logs, không dựng các bước con giả |
| Training Jobs | Danh sách theo tenant, workspace, project và trạng thái | Giữ lịch sử từng Workspace, không gọi N+1 |
| Version lineage | Liên kết Job, Build, Version, Deployment | Hiển thị phần xác minh được và lý do thiếu liên kết |
| Quality và Replay | Readiness, capability, revision, episode, session, run | Hiện điều kiện thiếu theo từng hành động |
| Notifications | Type và ID đích trong metadata | Về danh sách cùng phạm vi nếu thiếu ID |
| Account và Admin | Prefix, quyền, quota, lần dùng cuối, audit | Giữ chức năng hiện hành, ghi riêng phần thiếu API |

## Đợt 0 — Sửa lỗi trước khi đổi bố cục

**0.1 · Versions và Monitoring**

- [ ] Tại [MonitoringVersionPage](../../web/src/features/versions/pages/MonitoringVersionPage.tsx), bỏ fallback lấy Monitor duy nhất của Project. Lọc toàn bộ Monitor đúng Version, hỗ trợ chọn khi có nhiều kết quả.
- [ ] Thay URL project-scoped kết thúc bằng `monitoring/new` đang bị hiểu thành ID bằng builder cho `/dashboard/monitoring/new?projectId=…`. Đối chiếu [form](../../web/src/features/monitoring/hooks/useDriftMonitorForm.ts) với Version đang chạy. Nếu Version đổi trong lúc mở form, dừng lưu và yêu cầu xem lại.
- [ ] Loại Run lỗi, đang chạy và thiếu kết luận khỏi mẫu số drift. Nêu rõ phạm vi thời gian hoặc trang dữ liệu.

**0.2 · Ngữ cảnh và hành động**

- [ ] Đồng bộ [TrainingModelPage](../../web/src/features/training/pages/TrainingModelPage.tsx) với Project trên URL, hỗ trợ bỏ lọc bằng thao tác rõ ràng.
- [ ] Dùng chung quy tắc của [ProjectServingAction](../../web/src/features/overview/components/ProjectServingAction.tsx) và vùng trống Overview. Có Build hợp lệ thì mở Run Deployment, chưa có thì mở Build đúng Project.
- [ ] Tại [CtWorkspace](../../web/src/features/ct/components/CtWorkspace.tsx), tính readiness theo Version và quyền. Đồng bộ StepLine, Next, Back, tab trực tiếp và điểm vào khi chưa cấu hình. Không ép record_only qua bước recipe.

**Nghiệm thu 0**

| Dữ liệu thử | Kết quả bắt buộc |
| --- | --- |
| v1 có hai Monitor, v2 không có | v1 hiện đủ hai, v2 rỗng. Lặp lại với chỉ một Monitor trên v1 |
| 1 drift, 1 không drift, 1 lỗi, 1 đang chạy | 50% trên 2 Run hợp lệ. Toàn lỗi thì hiện chưa đủ dữ liệu |
| Project A có Build, B chưa có | Hai nút cùng Project đưa đến cùng đích. Không tự POST deploy |
| Có Dataset cũ nhưng Champion mới thiếu schema | Setup không báo đạt. Chỉ chặn bước cần schema |
| Người dùng chỉ có một phần quyền CT | Không hiện bước vô quyền, mở URL trực tiếp vẫn kiểm tra quyền |

## Đợt 1 — Khung điều hướng và quy chuẩn

- [ ] **1.1** Lập bảng route hiện hành từ [paths.ts](../../web/src/app/router/paths.ts), AppRouter, sidebar, breadcrumb, email hoặc notification có liên kết. Bổ sung builder dùng chung và test mã hóa ID.
- [ ] **1.2** Tách menu Workspace, Model Project, Account và Administration. Dùng Project selector chung, loại selector trùng khi trang đã vào layout mới. Giữ đường dẫn cũ bằng redirect có kiểm tra.
- [ ] **1.3** Dùng URL cho tab chi tiết, page, filter và ID. Reset page khi lọc. Giữ query hợp lệ khi redirect, tránh vòng lặp. Đổi Project đưa về danh sách tương ứng, bỏ ID con cũ.
- [ ] **1.4** Kiểm kê PageHeader, PageTabs, Table, StepLine, TerminalViewer, Placeholder, Callout và ConfirmDialog. Mở rộng trước khi thêm component. Tách Breadcrumb, ResourceHeader, FilterBar, ExecutionTimeline khi có nơi dùng chung.
- [ ] **1.5** Tạo mẫu cho loading, stale, denied, empty, filtered empty, failed, pending và cleanup. Chuẩn hóa focus, icon label, responsive, theme, locale, ngày giờ và hiển thị ID.

| Điểm vào | Hành vi đích |
| --- | --- |
| /dashboard/overview hoặc /dashboard/ct | Chọn Project hợp lệ rồi chuyển URL có ID, giữ tab hợp lệ |
| /dashboard/projects/:modelId/versions | Đổi đường dẫn và nhãn sang Model Versions |
| /dashboard/projects/:modelId/training | Mở Training có bộ lọc Project nhìn thấy được |
| /dashboard/projects/:modelId/edit | Giữ link tới form Preview trong Editing |
| /dashboard/deployment/run/:projectId/:buildId | Giữ deploymentId khi xem attempt, xác thực quan hệ |
| /dashboard/training/workspaces/:workspaceId/job/:jobId | Snapshot chỉ đọc, refresh vẫn giữ đúng Job |

**Nghiệm thu 1.** Mở link trực tiếp, refresh, Back/Forward, đổi A → B khi request A còn chờ, đăng nhập tài khoản khác ở tab thứ hai. Không rò dữ liệu A, không replay mutation sai tenant. Rời form bẩn có cảnh báo.

## Đợt 2 — Projects, Overview và Model Versions

- [ ] **2.1** Projects có lọc status/framework/access, thống kê đúng phạm vi, phân biệt chưa tạo và tìm không thấy. Chọn Upload hoặc Training.
- [ ] **2.2** Tách form thành thông tin → artifact → cấu hình → review. Kiểm tra từng file, tiến độ upload, lỗi và retry từng mục khi có thể. Dùng lại form Preview ở Editing.
- [ ] **2.3** Đưa General, Access, Danger Zone vào Editing. Giữ shortcut từ Overview. Hiển thị ảnh hưởng xóa và trạng thái cleanup sau khi đóng dialog.
- [ ] **2.4** Tách Summary, Endpoints, Prediction Test, Metrics và Logs. Link đúng snapshot Version. Kiểm tra request mẫu theo schema, route Champion và route cố định.
- [ ] **2.5** Đưa nội dung chi tiết model về Model Versions. Giữ compare, artifact bổ sung theo quyền, lineage, Monitor và lịch sử deploy. Chỉ hiện chênh lệch có ý nghĩa khi cùng thước đo.

**Nghiệm thu 2.** Upload RAW và Package, thử Transformer thiếu schema, chỉnh Preview sau khi deploy v1 và xác nhận endpoint vẫn dùng v1. Batch có 10 dòng, 2 lỗi, 2 thành công thiếu nhãn và 5 đúng trên 6 dòng hợp lệ phải hiện Failed 2, Successful 8, Accuracy 83,33%. Thử cả lô không nhãn và CSV thiếu cột.

## Đợt 3 — Build, Deployment và Training

- [ ] **3.1** Tách bảng Builds và Deployments. Dùng đúng dữ liệu attempt thay vì suy ra từ Build gần nhất. Phân biệt image đã dọn, Build failed và Register failed.
- [ ] **3.2** Console Build giữ nguồn Preview hoặc Training Job, hiển thị snapshot và lỗi từng bước. Register là thao tác riêng. Deploy từ Version đi qua Build đủ điều kiện.
- [ ] **3.3** Dùng cùng điều kiện Stop/Deploy tại Overview và Console. Khi xác nhận, kiểm tra Deployment đích còn active. Sau chuyển trạng thái làm mới Project, Version, lịch sử, endpoint và metrics liên quan.
- [ ] **3.4** Dùng chung thành phần timeline và log với adapter riêng từng feature. Xử lý log trùng khi polling, ANSI, TERMINAL_PROGRESS, cập nhật chậm và trạng thái mất kết nối. Theo dõi theo ID, ngừng polling phù hợp khi terminal.
- [ ] **3.5** Training phân biệt Workspace chỉnh sửa với Job snapshot. Giữ autosave, upload, trạng thái khóa, lịch sử và secrets. Run đợi lưu và mở Job Preparing Input sau khi nhận ID.
- [ ] **3.6** Outputs kiểm tra model còn khả dụng. Assign vào Project mới hoặc có sẵn, chọn file rõ ràng, giữ Preview cũ và xử lý xung đột revision. Link đến Build với nguồn Job chính xác.

**Nghiệm thu 3.** Kiểm thử một Build có hai lần deploy, lần đầu lỗi và lần sau thành công. Xem lần cũ không dừng nhầm lần mới. Thử Stop, Deploy lại, refresh lúc pending, đóng tab khi Job chạy, lưu lỗi trước Run, output bị dọn và hai tab cùng Assign. Docker xác minh terminal cục bộ. K3s xác minh cold start, khoảng trống telemetry và log executor khi có môi trường.

## Đợt 4 — Monitoring và Continuous Training

- [ ] **4.1** Monitoring có Overview, Monitors và Run history. Tạo Monitor bằng Reference sẵn có hoặc upload. Report hiển thị cỡ mẫu, thời gian, kết luận, feature và bằng chứng trước phần chi tiết.
- [ ] **4.2** Đưa CT về Overview, Configuration, Live Operations, Replay, History. Ánh xạ tab cũ, episode_key, id, status, subview và page sang điều hướng mới. Giữ link đến research configuration theo quyền.
- [ ] **4.3** Chọn Live/Replay, kiểm tra readiness, mapping, split, revision, baseline, budget và recipe theo mục đích. Review tác động trước khi publish hoặc kích hoạt.
- [ ] **4.4** Trace từ Evidence Window đến yêu cầu nhãn, Inbox, quyết định và Maintenance Run. Hiện lý do Hold, gate criteria, phiên bản nguồn/đích và quyền xử lý Candidate.
- [ ] **4.5** Tách trạng thái Gate, phê duyệt, chuẩn bị baseline, verifying_cutover, applied, rolled_back và lỗi rollback. Khi Champion đã đổi, buộc tải lại trước khi quyết định.
- [ ] **4.6** Replay hiển thị snapshot ghim, hai đồng hồ, tiến độ và lệnh hợp lệ. Dùng trạng thái phản hồi và polling cho pausing/stopping. Cảnh báo pipeline còn hoạt động. Liên kết Report và Compare theo session ID.

Áp dụng [hợp đồng self-service](./ct-replay-self-service-architecture.md). Các ca sau cần test UI bằng fixture trước khi chạy tích hợp.

| Ca | Điều kiện đạt |
| --- | --- |
| Drift nhưng chưa có nhãn | Không suy diễn model giảm chất lượng hay tự phát lệnh train từ UI |
| Live hết slot hoặc thiếu bằng chứng | Hold có lý do, không tạo Job trùng |
| Gate FAIL hoặc Stop at Candidate | Champion giữ nguyên, hiển thị hai lý do khác nhau |
| Manual approval | Chờ thao tác hợp lệ, từ chối hoặc stale approval không chuyển traffic |
| Automatic Live | Theo dõi baseline và probe. Chỉ báo thành công khi applied |
| Probe lỗi | Hiện kết quả rollback, báo cần can thiệp nếu chưa xác minh phục hồi |
| Replay record_only | Không bắt buộc recipe, không khởi chạy Candidate |
| Replay candidate_only | Hiện quyền và tác động compute, không cung cấp Automatic Live |
| Step, Auto, Pause, Resume, Stop | Tách phiên thử dừng với phiên hoàn tất. Refresh khôi phục trạng thái server |

## Đợt 5 — Experiments và nghiên cứu

- [ ] **5.1** Chuyển điểm vào Compare và Matrix về Experiments, tái sử dụng hook/component theo chiều phụ thuộc cho phép. Tránh hai form sửa cùng một phiên Replay.
- [ ] **5.2** Runs có Project, nguồn, revision, seed, trạng thái và report. Compare đánh dấu biến khác nhau và ô thiếu dữ liệu, ghi rõ số cửa sổ hợp lệ.
- [ ] **5.3** Matrix hiển thị tổ hợp thực tế sau validation, số lượt và khả năng phát sinh compute. Xác nhận trước khi gửi. Mỗi ô có link đến log hoặc report.
- [ ] **5.4** Benchmarks RQ1 giữ protocol, baseline, recovery và bằng chứng. Resilience RQ2 giữ target, expected/observed, thời gian và cleanup. Tách đọc báo cáo khỏi quyền chạy operator.
- [ ] **5.5** Đối chiếu [quy trình benchmark](./rq1-rq2-benchmark-guide.md) bằng báo cáo có sẵn và fixture lỗi. Export phải giữ metadata tái lập và loại bỏ bí mật.

**Nghiệm thu 5.** Ma trận hợp lệ 2 policy × 2 scenario × 3 seed có 12 ô nếu không bị loại tổ hợp. Thử một ô incomplete, một ô failed, một ô đo được 0. Trình bày riêng ba kết quả. Tài khoản chỉ đọc mở và refresh báo cáo không phát lệnh chạy.

## Đợt 6 — Tài khoản và quản trị

- [ ] **6.1** API Keys thêm prefix, review phạm vi, copy một lần, xác nhận Regenerate và Delete. Xử lý Project không còn tồn tại. Để Last used, Expiration và Rotation thành phần mở rộng khi API hỗ trợ.
- [ ] **6.2** Notifications dùng chung bộ định tuyến giữa dropdown và trang đầy đủ. Tra cứu ID theo type, giữ filter, trạng thái đọc và đường về khi tài nguyên đã xóa.
- [ ] **6.3** Settings chia Profile, Security, Preferences, Usage & Plan và Danger Zone. Đồng bộ theme/locale với Header. Giữ luồng OTP, cập nhật phiên và xác nhận xóa.
- [ ] **6.4** Admin giữ Accounts, Plans, Retention, Audit. Service Plan hiển thị riêng quyền Live CT, Replay và Candidate. Access Mode điều khiển quyền predict. Hiện diff phạm vi trước khi thay quyền. Bổ sung thống kê toàn hệ thống khi có endpoint tổng hợp được phân quyền.
- [ ] **6.5** Kiểm tra thu hồi quyền giữa phiên, thay tài khoản, tải lại trang và truy cập URL trực tiếp. Dọn cache có dữ liệu bị thu hồi.

**Nghiệm thu 6.** Tài khoản A không xem được tài nguyên B bằng link trực tiếp. Key giới hạn Project không tự mở rộng sau khi Project mất. Không tìm thấy secret trong URL, log hay cache lưu bền. Sau sửa quyền có thể tra dấu vết Audit nếu backend đã ghi. Thử Retention bằng fixture, không purge tài khoản thật để thử UI.

## Đợt 7 — Hồi quy, phát hành và bàn giao

### Cổng kiểm tra từng thay đổi

Chạy từ `web/`. Chọn đường dẫn test liên quan trước, sau đó chạy các lệnh phù hợp với phạm vi. Xem [package.json](../../web/package.json).

```sh
pnpm test:run src/features/overview
pnpm lint
pnpm test:quality
pnpm build
```

Trước phát hành toàn bộ, chạy `pnpm test:run` và `pnpm test:e2e` với cấu hình test cô lập. Ghi rõ suite nào mock API, suite nào dùng backend thật. Nếu đổi API, bổ sung test serializer, phân quyền, trạng thái và PostgreSQL theo module. Không xem test giao diện giả lập là bằng chứng vận hành K3s.

### Ma trận nghiệm thu

| Kịch bản | Môi trường | Bằng chứng |
| --- | --- | --- |
| Điều hướng, keyboard, focus, modal, theme, EN/VI | Trình duyệt desktop, tablet, mobile | Ảnh và trace không chứa secret, bảng và log cuộn đúng vùng |
| Project → Build → Register → Deploy → Test → Stop | Docker, sau đó K3s | ID liên kết, response, runtime health và lần dừng |
| Workspace → Job → Assign → Build | Docker, sau đó K3s | Snapshot, nguồn Build và Preview giữ nguyên |
| Monitoring → Report → CT | Fixture và tích hợp | Version, số mẫu, cửa sổ, lý do quyết định |
| Live, Replay, Matrix và báo cáo | Fixture, Docker, K3s theo phạm vi duyệt | Session, revision, run, kết quả, trạng thái cleanup |
| A/B, admin và người chỉ đọc | Hai tài khoản thử độc lập | Kiểm tra API và UI khi mất quyền, không lộ dữ liệu |
| Mất mạng, refresh, Back, hai tab, retry | Trình duyệt với phản hồi chậm và lỗi | Không gửi trùng, không chuyển nhầm tenant, khôi phục đúng ngữ cảnh |

### Phát hành

- [ ] Chạy bộ mẫu trong [hướng dẫn kiểm chứng](./self-service-verification-models.md). Ưu tiên Diabetes cho smoke CPU, BAF cho Transformer và model thứ ba cho tính tổng quát.
- [ ] Ghi commit, phiên bản API, image digest, tài khoản thử đã ẩn danh, môi trường và giờ UTC. Đánh dấu riêng Passed, Failed, Blocked hoặc Chưa chạy cho từng ca.
- [ ] Với Production, theo [quy trình vận hành](./self-service-production-operations.md). Kiểm tra ngân sách còn lại và khung giờ trước khi tạo workload. Dùng Project private thử nghiệm, một Job nặng tại một thời điểm. Không chạy fault injection hay cutover trên Project người dùng.
- [ ] Xác minh GitOps, image thực tế và asset Web đang phục vụ. Kiểm tra reload, link cũ, health, Console và các quyền theo tài khoản. Dọn tài nguyên thử sau khi lưu bằng chứng.
- [ ] Nếu gửi nhầm đích, rò dữ liệu, sai trạng thái Champion hoặc phát lệnh trùng, dừng rollout. Khôi phục digest Web tương thích qua GitOps, xác minh lại API và các Job còn chạy. Rollback giao diện không hoàn tác thay đổi mô hình.
- [ ] Cập nhật hướng dẫn Web, ảnh minh họa và quy tắc agent khi các quyết định được triển khai. Ghi rõ phần phụ thuộc API chưa được giao.

**Mẫu ghi nhận một ca kiểm thử**

| Đợt / ca | Commit / digest | Môi trường | Quyền và dữ liệu thử | Mong đợi | Thực tế | Bằng chứng | Cleanup | Kết luận |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0.1 / v2 chưa có Monitor | — | — | v1 có một Monitor | v2 hiển thị rỗng | — | — | — | Chưa chạy |

Hoàn tất khi các luồng chính có thể thực hiện từ Web theo đúng quyền, các ca lỗi có đường phục hồi và báo cáo nghiệm thu ghi rõ phần nào đã được xác nhận trên từng môi trường.
