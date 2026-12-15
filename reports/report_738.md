# Session Report

## 1. Task Info
- Task Number: 738
- Task Title: Notify Hub users when a Runner task needs their action
- Task Title (KR): Runner 작업의 사용자 조치 대기 알림 연동
- Summary: Route explicit TaskRun prerequisites through existing Hub notifications and tab attention, suppressing duplicate interruptions.
- Summary (KR): Runner가 명시한 사용자 조치를 기존 Hub 팝업과 알림음, 탭에 표시하고 동일한 중단 알림의 중복을 방지한다.

## 2. Work Plan
- Trace authenticated observation ordering, session restoration, tab projection and notification dispatch.
- Use workload and reporting execution identity to prioritize an explicit wait while preserving independent lifecycle outcomes and preferences.
- Extend controlled fixtures for delivery, replay, resolution, restart, activation and existing notification behavior.

## 3. Work Summary
- The authenticated Local Control adapter in src-tauri/src/desktop_terminal/control.rs carries the five Task 6863 fields through the existing snapshot and ordered event paths. RunnerControl retains the last confirmed action through coverage gaps. RunnerSession and RunnerTabAppearance distinguish an actionable wait from suspension while preserving failure, recovery and settlement priority. RunnerStatusStack exposes the full original text and both IDs.
- HubWorkNotifications admits the workload and reporting execution pair per logical Runner tab. The existing hubAttachment notices checkpoint retains identities across renderer restoration. A new execution can alert again. Matching suspended Work yields to that action, using the shared control refresh when Work arrives first. No log parsing, additional polling, automatic commands or completion inference were added.
- useWorkNotificationPopups and DesktopNotificationStack use the existing desktop queue, activation and userRequest sound dispatcher. No new sound setting, revision copy, URL or unconditional continuation prompt was added. The tab exposes long text even after popup dismissal.
- Kept one read-only projection of the current observation and stored only notification identity in the deduplication owner. A separate persisted wait workflow would duplicate Runner lifecycle decisions and risk stale state on resolution.
- Updated existing docs/implementation_specs/hub_preferences.md and runner_terminals.md because notification admission and sidebar presentation changed. The routes in IMPLEMENTATION_SPEC_INDEX.md still lead to those owners and tests/e2e/work-notifications.spec.mjs.

## 4. Validation Evidence
- node tools/hub-native.mjs test --test-filter task_user_action_survives passed on Windows (1 test). The authenticated protocol fixture exercised a snapshot, an ordered observation event overtaking a stale baseline and an incomplete optional signal.
- npm run test:e2e with focused selections in tests/e2e/work-notifications.spec.mjs and notification-sounds.spec.mjs passed 19/19 in Chromium. Coverage includes the Korean card at 320 px, activation, configured sound selection, silent and popup-disabled preferences, simultaneous tabs, duplicate events, stale snapshots, coverage loss, checkpoint adoption, both delivery orders, supersession, running then publication, generic interruption, authentication, foreground interaction, cancellation, recovery, Finalize and Settle. The first detail click encountered the open test language menu. Closing it before interaction fixed the fixture and the rerun passed.
- npm run test:i18n passed 4 tests and 1,290 keys after moving two direct JSX labels into the catalogs. npm run build passed with a chunk-size warning. git diff --check passed.
- Supplementary observations were outside the controlled checks. Physical audio, OS window focus, a cold production restart and live suspended workloads were not exercised. Deduplication across restoration was verified within the existing Hub attachment checkpoint lifetime.

## 5. User Verification Message
- 예시 팝업
  - 사용자 조치 대기
  - **계정을 연결하세요**
  - 연결이 끊겼습니다 · 배포 확인
  - Runner 1 · Example · 작업 job-42
- Hub 활성화를 켜면 팝업을 클릭해 해당 Runner 탭으로 이동할 수 있습니다. 탭에서 조치 내용을 펼치면 대기 사유와 남은 작업, 전체 작업 및 실행 ID가 표시됩니다. 조치가 해소되어도 작업 완료는 별도의 완료 증거가 도착한 뒤에만 알립니다.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"738","task_workload_id":"c82c10bc200b477da52c0550a65ca965"}
<!-- TASK_END_RUNTIME_METADATA_END -->
