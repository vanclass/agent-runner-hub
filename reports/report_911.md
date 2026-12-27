# Task Report

## Task Info
- Task Number: 911
- Task Title: Text-only Activity status and Windows frame timing
- Task Title (KR): 활동 상태 텍스트 표시 및 Windows 프레임 측정
- Summary: Removed Activity status icons and animation. Native renderer and GPU process CPU fell close to the disabled baseline. The retained tab comparison found no actionable stall cause.
- Summary (KR): 활동 상태 아이콘과 애니메이션을 제거했다. 렌더러와 GPU 프로세스의 CPU 사용량은 애니메이션을 끈 기준치에 근접했다. 탭 전환 측정에서 추가로 수정할 지연 원인은 확인되지 않았다.

## Purpose
- Keep the Hub lightweight and responsive while clearly distinguishing normal execution, user-controlled states, unexpected interruptions and execution failures.

## Work
- AgentRunnerHub Product root `.`, web-app-ui at `62139a77c5e9`. The design registry returned no domains or applicable concepts. The requested WG1 labels and existing Hub themes govern the selected workspace, collapsed summary, tooltip and expanded tree. No other Product appeared in the registration. Checked AgentRunnerHub PROJECT_POLICY_INDEX. No retrieval or request change triggered its retrieval policy.
- [ExecutionActivity](../src/hub/ExecutionActivity.tsx) renders the [shared text projection](../src/hub/executionText.ts) directly from the selected committed sample. No second status store, inference from free-form detail, or correlation with an asynchronous tab observation. Work events can carry interruption IDs and termination actions but do not bind an initiating actor to each Activity record. Disclosure, ordering, ordinals, identity and details retain their owners. No Runner, security, image or protocol change.
- Removed StatusIcon, its SVG paths, classifier, React hooks, intersection observer, panel animation attribute, keyframes and spin styles. Only role outlines, connectors and disclosure arrows remain. Right-aligned status and a separate primary-text tabular time column reserve space through the hour change. Duration alone observes clipping. The existing shared second clock respects running samples, collapse, unmount, document visibility and Windows zero size.
- Updated the existing [Structured Activity specification](../docs/implementation_specs/runner_terminals.md#structured-activity). The root index still resolves the panel, tree and [workspace tests](../tests/e2e/execution-activity.spec.mjs). RunnerSession and RunnerTabAppearance retain separate aggregate states, including blue running, yellow attention, orange suspension/recovery and red failure. Tab colors are not a per-row verdict.
- 활동 표시는 구조화된 각 행의 상태와 정산 정보만 사용한다. 오른쪽 아이콘과 회전 처리를 제거하고 역할 아이콘, 계층, 펼침 상태와 공용 경과 시간 시계는 유지했다. 하위 실패는 상위 결과를 바꾸지 않는다.

### Status interpretation

Runner sources under `src/runner` include `presentation/{operation_activity,working_status,issue_run,issue_run_activity,subagents,structured_activity}.py`, `session/direct_run_lifecycle.py`, `subagent_run/session.py` and `auto_resume/presentation.py`. Codex and Claude share the Hub projection. The native bridge checks shape and accepts string statuses. The table includes compatibility values beyond the usual live emissions.

| Category | Structured condition | Korean / English |
|---|---|---|
| Green | running, verified_live, resumed, continued during execution / completed | 실행 중 / Running, 완료 / Completed |
| Blue | starting, preparing, sending or writing, checking, settling | 시작 중 / Starting, 준비 중 / Preparing, 전송 중 / Sending, 확인 중 / Checking, 정리 중 / Settling |
| Blue | recovery or auto_resume running, verified_live or resuming / other resuming | 복구 중 / Recovering, 재개 중 / Resuming |
| Blue | waiting_result after delivery / Direct with result title | 결과 확인 중 / Checking result, 확인 중 / Checking |
| Blue | selected, checkpointed during desktop handoff | 선택됨 / Selected, 기록 저장됨 / Checkpoint saved |
| Gray | pending, waiting for work or a slot, waiting_for_retry for reset, resume_ready or ready | 대기 / Waiting, 재시도 대기 / Waiting to retry, 재개 준비 완료 / Ready to resume |
| Gray | admitted, requested, eligible, claimed, released | 승인됨 / Admitted, 요청됨 / Requested, 진행 가능 / Eligible, 확보됨 / Claimed, 해제됨 / Released |
| Yellow | waiting_for_input including Issue discussion, approval and clarification / paused / interrupt_pending or stopping control | 응답 대기 / Awaiting response, 일시 정지 / Paused, 중단 중 / Stopping |
| Yellow / gray | cancelled control / specialist revocation of unknown origin | 취소됨 / Cancelled |
| Orange | interrupted in Issue or work-group failure projection / blocked prerequisite, checkpoint or execution / unsettled containment or settlement | 작업 중단 / Work interrupted, 진행 차단 / Blocked, 결과 미확정 / Unsettled |
| Orange | unverified execution, terminated with uncertain cleanup, authorization_required, expired | 상태 미확인 / Status unverified, 정리 미확인 / Cleanup unverified, 승인 필요 / Authorization required, 만료됨 / Expired |
| Red | failed from execution, validation, resume or rejected specialist result | 실패 / Failed |
| Gray | other interrupted, stopped, suspended, settled, retired, exited | 중단됨 / Interrupted, 정지됨 / Stopped, 실행 보류 / Suspended, 확정 / Settled, 종료됨 / Retired or Exited |

- Direct with an execution ID uses waiting_for_input for retained desktop reauthorization after consumed consent. It maps to orange 승인 필요 / Authorization required. Auto-resume stopping stays gray 중단 중 / Stopping because the supervisor also stops on independent exhaustion.
- Unknown strings use neutral 상태 미확인 / Status unverified. An unsettled settlement adds 결과 미확정 / Unsettled without duplicating it or cleanup uncertainty. It turns the state orange except explicit failure stays red and active settling stays blue. Settled alone never implies success. Retained ancestors keep frozen time without status.

## Validation
- `npm run build` passed after removing a stale StatusIcon import. Vite warned about chunk size. Focused Chromium execution-activity and structured-activity suites passed 28/28. The line filter omitted the mixed-page case, so a named rerun passed both the expanded visual fixture and the Markdown, image and scroll-anchor resize case. The settlement matrix rerun passed. After the native run, distinguished Direct reauthorization and auto-resume shutdown. The final build and four affected Chromium cases passed. Native timings apply to the earlier measured build. Neither later label branch was exercised by the timed workloads. Simulated transport covers Direct and Pure Direct, Task provider names, Issue, recovery, schema 1/2, nested roles, retained time, independent outcomes, visibility, clipping, tab return and one shared clock. The 101-row drag had no writes or resizes until release, then one measurement and one resize. Banner clamps preserved pagination and both Quick Settings gaps measured 6 px.
- [English light capture](../docs/evidence/activity-911/role-states.png) and [Korean dark capture](../docs/evidence/activity-911/role-states-ko.png) show synthetic states together, including retained Researcher, neutral and exceptional interruptions, control and failure. Six distinct computed colors in each theme. Minimum text contrast against the panel was 5.32 and 7.71 respectively. Timer position held from minutes through 10 hours. No status glyph, rotation rule or indicator observer remains. The two column tuning comments replace the obsolete rotation guidance. UTF-8, Korean comments, LF, unchanged surroundings, affected links and diff whitespace checked.
- `npm run test:i18n` failed. Replaying the same checker on HEAD inputs gave identical diagnostics for DesignSelection’s minigame placeholder, three unused project mode keys and five unused restart worker status keys. No Activity errors. These independent findings remain outside WG1.

### Native cost

Nonactivating Windows Tauri debug build `edee7d46d5c6`, bundled Vite, test-only loopback WebDriver, ordinary library check passed. WebView2 159 at 1000 × 702 CSS px, 125%, 16 logical CPUs. Fresh disposable installations from Runner `2b6179bf6`, Python 3.12 and prompt_toolkit 3.0.53. Real Hub, ConPTY, local control, composer and Activity stream. Scripted Direct App Server held at first notification with one selected tab. Verified one then two live executions before and after, zero panel animations, elapsed 00:03 to 00:19 in each. No installed sessions or external models used.

| Live / build | Renderer CPU % | GPU process CPU % | Hub CPU % | GPU engine points |
|---|---:|---:|---:|---:|
| 1 / 904 animated | 0.990 | 1.123 | 0.063 | 5.29 |
| 1 / 904 disabled | 0.028 | 0.028 | 0.049 | 0.06 |
| 1 / 911 text | 0.042 | 0.021 | 0.042 | 0.067 |
| 2 / 904 animated | 1.339 | 1.381 | 0.084 | 5.83 |
| 2 / 904 disabled | 0.028 | 0.014 | 0.195 | 0.06 |
| 2 / 911 text | 0.021 | 0.035 | 0.112 | 0.077 |

- [904](report_904.md) final means divided by 16 for CPU. New means use two 7 s windows per load after 850 ms settling, user + kernel time / wall / 16 × 100. Checked HWND and process identities. GPU points average 1 s Windows PDH engine sums for the WebView GPU PID only, excluding DWM and board power. Combined renderer and GPU CPU fell about 2.05 and 2.66 host percentage points versus animated and stayed close to disabled. Separate builds, newer Runner, scripted peer and shared-host variance preclude assigning small differences, particularly Hub CPU, to the UI.
- Separate 4.1 s native quiet probes counted React root changes at frame boundaries. Direct advanced four seconds with four observed commits and 10.4 ms max gap. Retained Markdown had zero commits and 12 ms max gap. Both had zero terminal writes, resizes, geometry measurements, mixed projections or page snapshots. Win32 IsIconic changed 1 → 0. Elapsed held at 00:19 through minimization and returned at 00:23.

### Retained tab measurements

The same native environment used the Runner page fixture with controlled presentation and Work evidence through real PTYs. Each tab held seven pages, including an interruption, 180 long lines per page and a uniquely marked final Markdown answer with tables and a 9,189-character body. First alternated two tabs, then repeated the sequence among twelve and swept the rest. Added two warm image tabs with three 512 × 320, 401,156-byte PNGs each. These were fixture histories, without a live selection in the rotation. No cache changes. Both native cases passed, with no activation, forced termination or profile leakage.

| Selection | n | Text median | Image median | Paint median / p95 / max | Max frame gap | Long tasks |
|---|---:|---:|---:|---:|---:|---|
| Two retained | 24 | 38.7 | — | 41.5 / 55.3 / 56.6 | 53.0 | 50, 51 |
| Twelve retained, same pair | 24 | 39.4 | — | 41.8 / 55.5 / 55.8 | 51.3 | None |
| Other ten and return | 11 | 42.4 | — | 48.5 / 55.4 / 55.4 | 51.8 | 51 |
| Warm image pair | 4 | 49.9 | 49.9 | 56.3 / 62.3 / 62.3 | 58.3 | 56, 55 |

- Milliseconds, nearest rank. DOM row click through the first frame with the correct active tab, mounted xterm, unique text and table, then a second consecutive correct frame for paint opportunity. Image cases also require three loaded figures. This excludes physical input and scanout. Click calls ≤0.4 ms. No switch exceeded 100 ms. Task 904 mixed live and image histories, with small and matched p95 of 61.1 and 2586.7 ms, warm matched p95 of 57.9 ms. Here all warm figures were ready on the first correct text frame. Cold transfer latency was not remeasured. The earlier eviction-associated seconds remain separate from the observed frame gaps.
- In the 24 small / 24 larger matched selections, measuredGeometry ran 24 / 24 times, consuming 2.3 / 2.9 ms total. Snapshot reuse was 26/29 and 27/30, including surrounding fixture transitions. Capturing the visible tail and projecting content took under 9 ms total per sequence. The parked pair recorded zero Markdown reads, then two on return after adding ten tabs. The sweep took 11 reads in about 0.1 ms. The sweep also included five resizes and 45 writes. Quiet sampling isolates those from elapsed updates.
- RunnerLogViewport gates inactive subscriptions. PageCells checks the visible tail before reusing frozen rows, PageContent validates receipt and placement then reuses immutable blocks and parsed Markdown, and RunnerWorkspace memoizes serialized immutable records. Selection still mounts or reattaches terminal content, restores scroll and measures layout on the main thread. No duplicate full reconstruction, unnecessary validation or actionable cause of isolated stalls established. Preserved ordered writes, attachment checks, current bounds and security checks. No speculative scheduling or cache changes.
- 네이티브 단일·이중 실행에서 렌더러와 GPU 프로세스의 CPU 합계는 전체 호스트의 약 0.06%였다. 이미지 없는 전환의 p95는 약 55 ms였다. 일부 긴 프레임의 원인은 확정하지 못했다.

## Findings
- Runner limitation — Activity v1/v2 has no general actor or interruption reason. Task pause also covers retained authority without live execution. An explicit control label describes the state, not who initiated it. Specialist cancellation can follow parent revocation. Direct desktop cancellation can return as interrupted, and automatic retry shutdown can have multiple causes. The synthetic cancellation example verifies the control rendering only. Exact user attribution across all such cases remains unverified. The typed Issue failure path supports exceptional interruption. Standalone operation text, elapsed state and global coverage reasons cannot reliably resolve missing causes.
- Runner 제약 — 중단 주체가 항상 전달되지는 않는다. 상위 실행 종료에 따른 취소와 사용자 취소를 모든 경우에 구분할 수 없다. 추가 구분은 Runner 계약 논의가 필요하다.
