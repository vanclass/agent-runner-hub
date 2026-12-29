# Task Report

## Task Info
- Task Number: 949
- Task Title: Deliver each active Runner interruption once
- Task Title (KR): Runner 중단 건별 중복 없는 알림 전달
- Summary: Fixed missing parallel notifications and verified visible Windows cards and configured playback with controlled Work. The full native run stalled before Worker validation.
- Summary (KR): 병렬 중단 알림 누락을 수정하고 제어된 Work로 Windows 카드 표시와 설정한 소리 재생을 확인했다. 실제 통합 실행은 Worker 검증 전에 진행이 멈췄다.

## Purpose
- Resolve missing desktop notification popups and notification sounds when Runner workloads require user intervention or encounter actionable interruptions.
- Ensure reliable notification delivery across supported Run Modes, concurrent workloads, parallel IssueRun groups and recovery transitions.
- Complete integrated verification of Runner execution state, Hub status, structured Activity, desktop notifications and configured sound playback.

## Work
Runner reports 7539 and 7552 and Hub report 947 document the historical failure. In ir-197 B3-D generation 9, Task 7518, Worker c883520f6784403a8d25a7fa79419dd4 completed while EXECUTE_WORKER deca5abf6f884771b9c28b561bd18130 remained reserved. Verification failed in 312 ms with ISSUE_RUN_REGISTERED_AGENT_COMMON_POLICY_INVALID at issue_run_registered_agent / resolve_registered_agent_definition (D:/Codex/agent-workspace/docs/design/DKL-Design-Principles.md). Task 7539 decoupled acceptance from live policy lookup. Before 7552 the equivalent stop still projected active/pending Work, leaving neither channel an eligible incident. 7552 supplied interrupted Work and scoped IDs. No historical channel trace or settings establish a separate native failure. No live ir-197 access or Runner source edits.

The Hub already handled single positive post-start IDs. It dropped other current stops in one snapshot and shared one popup replacement key across groups. HubWorkNotifications now orders distinct IDs against the prior incident boundary, including the root, and assigns independent group slots. Recurrence replaces its own slot. Success replaces the latest and retires siblings. RunnerWork reuses its PTY/generation/observation checkpoint for unresolved interrupted rows and reconciles a matching newer inventory against earlier event, start and Work identity. No interpolation across gaps, additional retrieval, polling or Activity dependency.

Checked Workspace AgentRunnerHub PROJECT_POLICY_INDEX and applied runner_information_retrieval_policy.md. The notification checkpoint remains the delivery owner. Ordered admission preserves queue revisions while event audio sources run independently. No new settings, native transport, sound selection, display or completion integration changes. Updated hub_preferences.md and extended the existing browser and isolated native fixtures.

Hub에서 동일 관측에 포함된 중단을 개별 처리하고 그룹별 팝업을 분리했다. 알림은 Activity 표시와 독립적이다. 실제 Worker 검증 실패부터 재개 및 완료까지 이어지는 단일 네이티브 실행은 확인하지 못했다.

### Notification inventory

All rows use the authenticated tab and Runner. Work changes and correlated status, observation and inventory results merge by session, generation, observation_id and event_id. Work Interrupted requires a confirmed start and a new positive interruption_event_id after started_event_id for current interrupted Work. History, zero, stale evidence, unknown outcomes, automatic waits and termination operations do not create such incidents. Confirmed terminal failure, abnormal exit during pending execution and legacy interruption evidence retain separate rules. Foreground, selection and visibility do not gate Work.

| Run Mode | Authority and identity | Category and exceptions |
| --- | --- | --- |
| Direct Run | Direct Turn Work and browser authentication request ID | Work Completed on success, Work Interrupted on stop, User Request for authentication |
| Pure Direct Run | Same Turn and request authorities | Same categories, no request for ordinary idle |
| Task Run | Task Work ID, preparation observation, Finalize or Settlement operation ID | Work Completed at publication or successful operation. Work Interrupted for start-confirmed pause, explicit preparation failure before start, failed or retained operation. Pending merge and repair stay silent |
| Issue Run | Issue Work and typed lifecycle receipt share Issue ID. Stops use observation and incident, requirements use issue, kind, group, key and version | Work Completed on success, Work Interrupted for confirmed stops independently of input, User Request for discussion, clarification, approval, human or technical requirements. Answer delivery is separate |
| Subagent Run | Bound Run and invocation | Completed or interrupted invocation, User Request for matching output correction. Reusable session readiness is silent |
| Design Run | Advisor invocation Work | Work Completed on success, Work Interrupted on confirmed stop |
| Art Run | Specialist invocation Work | Work Interrupted on stop. Success limited to design_advisor, avoiding completion per Artist or Surveyor retry |
| Language Run | Language Advisor invocation | Work Interrupted on confirmed stop. No Work Completed for discussion success |

Session attention also triggers User Request for applicable setup, confirmation, foreground response and explicit recovery. Processing selectors and covered scoped requests suppress redundant attention. Nested agents use their owning Work. No event is inferred from a child finishing, a diagnostic or an Activity frame.

## Validation
### Before and after

- Before the Hub change, Chromium 5aad0dbf-dc37-4605-ae98-5c193d0edc56 received IDs 3 and 2 at event 4, start 1. Expected two cards and two sound requests, received one of each after 10000 ms. This measured queue and dispatch only. Neither historical native popup display nor historical audio output was captured.
- After the change the same test counted two cards and two interrupt.wav requests. Repeating event 4, clearing the newer stop, resuming at 6 and delivering stale data added none. Recurrence 8 replaced the group card and brought sound requests to three. Subscription 2 reconciled event 11 with surviving 8, new 9 and 10 and historical zero. Four slots and five sounds remained. Completion 12 left one completion card and six sounds total. Two tabs with identical Task identity each received incident 2 and the first received 6 again after Resume.
- Browser 29cd4709-5323-42da-8a1d-cb82a908ce21 used isolated Runner WorkEvidence, retained Activity and PresentationAPI with controlled IPC. Worker completed, EXECUTE_WORKER reserved, B3-D generation 9. terminal:1 started at 1. The visible Work Interrupted card for Runner 1 and interrupted Activity agreed at ID 4. Subscription replacement and running WG7 added no delivery. Resume cleared to zero. Background recurrence 6 produced card 2 on the same tab. Activity retired. Captures show Work interrupted beside running WG7 and both running after Resume.
- Browser sound used 36505577-smooth-simple-notification-274738.mp3 through the real player with fixture file transport. Both nonzero buffers reached ended in a running context, duration 1.097125 s and elapsed 1.10133 and 1.09867 s.

### Windows

- Probe 4bbba3b4-c398-4065-8717-2a5be426c7b8 started an isolated Runner from Hub and used controlled Work on its mounted session with input not required. Enabled popups and selected 36505577-system-notification-alert-toast-warn-274740.mp3 in Settings. Native WebView visibility, card bounds, tab name Runner 1, heading Work Interrupted and event identities verified. One card at 2, unchanged at 3, a replacement after Resume at 5 while minimized, two together for 8 and 9 while in tray. At event 10 only 8 remained interrupted and no new delivery occurred. The earlier hidden-window run c0ab9c17-95d5-4bab-bdb7-c1afd4059ff5 also passed.
- Four event sources in addition to the preview reached ended through the unmodified audio destination. All had nonzero signal and running contexts. Duration 1.56733 s, elapsed 1.57067, 1.568, 1.568 and 1.568 s. Output clock readings 3.27905, 5.428495 and 9.628452 s (last two concurrent). Concurrent delivery can sound simultaneous. Physical speaker audibility was not measured.
- Popup clicks through the owned renderer restored the main window and selected the first tab from another Runner. Separate desktop-work-toast-clicks verified clipboard, minimize and restore. Windows returned SetForegroundWindow returned 0 (a different window still foreground). Foreground focus was not established.

### Regression checks

- TypeScript/Vite, Windows native build and ordinary check passed. Managed Rust work_tests passed 25/25. Seven isolated Runner tests passed, covering authenticated Work and Activity, restored zero and mixed state, correction exhaustion, account exhaustion, actual clarification and answer with pause or freeze failure, start and incident ordering and specialist recovery. Runner 4e397f26e8ccc6bb75d48702433c3fc68df07d03 and later b5704a29749cfa27ffbba33e328a27445ce6150a have unchanged Local Control and candidate verification between them. No changes to Runner or Task 947 presentation ownership.
- Chromium focused checks 4/4. The larger batch hit global timeout 120 s after 19 passes. With a longer suite budget, 183/184 passed. The only failure was page.goto: Timeout 15000ms exceeded at /?desktop-notifications before Close was exercised. A serial rerun including that case, shared card mount, completion integration and extended producer case passed 8/8. The producer case passed again with captures. Coverage included Work discovery, eight modes, interaction, Activity, settings and completion. Default popups off and Silent, independent channel switches, missing selections, custom settings, throwing popup and rejecting playback were controlled checks.
- While a Hub executable was running, a concurrent probe build failed to remove local/native-probe/target/x86_64-pc-windows-msvc/debug/web-app-native.exe with 액세스가 거부되었습니다. (os error 5). A separate task-local Cargo target succeeded without changing permissions.
- Native 15cf2839-49f9-4833-ac82-40418245d0f0 reached OPEN_WORK_GROUP before the ten-minute wait expired. With a longer phase budget 35e29549-fd2f-4925-907b-1360a2a65544 stopped earlier. Both reported Expected a fresh suspended Work after validation. The latter suite passed desktop-notification-replacement and notification-sounds separately.
- The final isolated run 12738137-299d-405e-b876-c09f3262fcbc used ce91f8c21ac05444dd12f593a0b61f9a358d25d4 with the same Local Control contract and no concurrent test builds. It reported `Validation stopped advancing: {"sidebar":"running","revision":7}` after ten minutes without progress. No injected Worker failure was reached.
- Windows에서 제어된 중단 네 건의 실제 카드 표시와 오디오 재생 종료를 확인했다. 전체 실행은 해석 단계에서 멈춰 Worker 재개 후 최종 완료와 실제 스피커 출력은 미확인이다. macOS와 Linux 호스트도 사용할 수 없었다.

## Findings

The retained native fixture recorded Interpreter turn/completed with completed status while the invocation remained prepared in discussing on the last two attempts. Cause unresolved. Investigate the handoff from Interpreter return to committed state in the isolated issue-sidebar bootstrap before rerunning issue-validation-notifications. The regular native path through validation failure, two resumes, completion and retirement remains unverified. Browser retirement, controlled native activation, authenticated input tests and prior Runner 7552 lifecycle evidence cover separate boundaries. No live workload diagnosis follows from the fixture stall. Native macOS and Linux were unavailable. Windows activation used renderer clicks in a nonactivating fixture, without physical foreground input.

격리 실행의 Interpreter 턴 완료와 저장 상태 반영 사이를 추가 조사해야 한다.
