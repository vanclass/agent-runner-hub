# Task Report

## Task Info
- Task Number: 932
- Task Title: Isolate rejected Hub log requests
- Task Title (KR): 허브 로그 요청 거부 시 후속 기록 보호
- Summary: Fixed validation mismatches and continued ordered capture after individual rejections. The December incident's rejected payload was unavailable.
- Summary (KR): 검증 불일치를 수정하고 개별 요청이 거부되어도 순서대로 기록하도록 변경했습니다. 12월 장애 당시 거부된 요청 원문은 확인할 수 없었습니다.

## Purpose
- Preserve reliable Hub event history so that a single invalid logging request cannot interrupt recording of subsequent Runner activity or mislead users about the condition of local storage.

## Work
- The December 28 local events.jsonl ends with a committed WORK_POPUP_BROWSER_INVOKED at 14:28:19 KST. Its 137-character target and dispatched send outcome persisted. No rejected request or field is stored in that history. The following reproductions establish independent defects.
- Windows activation → useWorkNotificationPopups → desktopNotifications → HubLog.record → hub_log forwarded parenthesized foreground state in actual. The old ASCII list rejected it. Native validation now accepts those observations. Menu errors use the Win32 number instead of localized exception text. Archive, project navigation, watcher and external configuration failures use safe status or codes. Project nextAction points to management instead of copying free-form guidance.
- Audited system, settings, control, typed delivery, task, recovery, project, workload and notification paths. HubLogCapture preserves Unicode identifiers, owner-prefixed targets and complete projected diagnostic chains. Rust checks character counts separately from owner prefixes and composite evidence. The main-window command rejects malformed shapes and identifies invalid fields before storage mutation. Retention stays at 1 through u32::MAX days.
- Under component_state_ownership_rules.md, HubLog keeps the single FIFO because restore, append and prune mutate shared ordered history. Previously every exception faulted it permanently. Definite rejection now releases one slot without confirmation or replay. HubLog.rejection holds the latest safe operation and code for future banner integration. Blocking issues take priority in HubLog.issue. Unknown append outcomes retain pending events.
- AgentRunnerHub root, revision bf47afbe9d96058d3c6610462efba4ac103f13a4, web-app-ui. No design domains registered. Workspace mounts HubLogView in Single Entry for confirmed history and en/ko alerts. Capture continues across views. No other Product consumer identified. No shared banner, layout, Runner configuration or instruction changes.
- Checked AgentRunnerHub/PROJECT_POLICY_INDEX.md. No Runner retrieval path changed. Updated existing docs/implementation_specs/hub_logs.md via IMPLEMENTATION_SPEC_INDEX.md for the queue and rejection contract. The existing route to src/hub/HubLog.ts, HubLogCapture.ts, HubLogView.tsx, src-tauri/src/hub_log.rs and focused tests remains valid.
- 윈도우 활성화 결과의 괄호, 다국어 식별자와 복합 진단 처리 문제를 수정했습니다. 거부가 확정된 항목만 대기열에서 제거하고 저장 여부가 불확실하면 기록을 중지합니다. 단일 입력 화면에서는 저장소 오류와 요청 거부를 구분합니다.

## Validation
- Before correction, native tests rejected the real SetForegroundWindow foreground-condition format, a Windows OS error, localized guidance, non-ASCII identifiers, a prefixed 256-character project and a 257-character code chain. The latter inputs were controlled boundary probes. The old adapter also omitted identifiers and sliced composed codes before submission. Chromium reproduced a stalled queue with only FIRST saved and three entries pending.
- Nine Windows Rust tests passed in src-tauri/src/hub_log/tests.rs. They covered mixed concurrent recovery and workload appends, valid-invalid-valid, reopening, sequence order, invalid retention and age pruning, activation and Chrome shapes, damaged-file salvage, read failure and unchanged valid bytes on write/prune failure.
- All 18 Chromium checks in tests/e2e/hub-log.spec.mjs and hub-log-presentation.spec.mjs passed, including repeat rejections, FIFO drain, deduplication, privacy, confirmed rows, preference restoration, English/Korean alerts and a blocked unknown write without replay. Six selected notification and completion URL cases and tests/hub-log-completion.test.mjs passed. TypeScript/Vite and ordinary native checks passed.
- npm run test:i18n failed. The same checker on original and current inputs returned the identical 20 unrelated DesignSelection, Godot, project and restart findings. Neither new translation introduced a finding. Corrected an invalid Cargo filter and shell quoting before rerunning focused checks. An initial evidence read at the probe root returned path not found. The case-specific hub-log/evidence.json held the result.
- 수정 전에는 윈도우 활성화 진단이 거부되고 대기 항목 3개가 남는 현상을 재현했습니다. 수정 후 네이티브 저장소 테스트 9건, 로그 화면 테스트 18건과 알림 관련 테스트 6건이 통과했습니다. 전체 번역 검사에서는 기존 범위 밖 오류 20건이 동일하게 확인됐습니다.
- Windows background Tauri/WebView2 probe tests/native/webdriver/hub-log.mjs passed in isolated storage (b9e3d6f4-d440-4123-be70-8c4e0ff2fc50). A real Runner connected off-view. Production capture adapters projected synthetic session, control, delivery, settings, task, recovery and project facts. The invocation diagnostic supplied the Chrome evidence. The mounted service sent these through native IPC with two invalid codes and cleanup interleaved. Rejected entries were absent from pending and disk. The alert and subsequent runner-restarted row rendered. After process restart all 469 prior records remained, with 470 total, no duplicate sequences and seven-day retention. Teardown released resources.
- Earlier probe runs timed out with bridge interception, failed a zero-gap assertion due to the alert, then timed out at a generic wait. Used the mounted service, checked the normal gap and alert height separately and applied the suite startup deadline. No production Chrome submission, actual OS failure or live user-profile mutation was needed. A lookup of src-tauri/src/desktop_notifications/menu.rs returned OS error 3. The declared module path resolved to src-tauri/src/desktop_notification_menu.rs.
- 격리된 윈도우 허브에서 두 요청을 거부한 뒤에도 단일 입력 화면에 새 기록이 표시됐습니다. 재시작 후 기존 469건이 모두 유지됐으며 전체 470건의 순번 중복이 없고 보관 기간은 7일이었습니다.

## Findings
- The original rejection remains unattributed. The old history only records successful writes. A recurrence can now be diagnosed from the operation and field in HubLog.rejection without retaining private payloads.
- 당시 거부된 요청은 남아 있지 않아 정확한 원인을 특정할 수 없습니다. 재발 시 원문을 저장하지 않고 요청 작업과 거부 필드를 확인할 수 있습니다.
