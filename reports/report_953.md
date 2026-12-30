# Task Report

## Task Info
- Task Number: 953
- Task Title: Native Runner interruption delivery and recovery in Hub
- Task Title (KR): 네이티브 Hub의 Runner 중단 알림 및 복구 검증
- Summary: Fixed the Hub fixture and verified two distinct interruptions, two popups and two playbacks through finalization with one Worker and one publication.
- Summary (KR): Hub 테스트를 수정하고 중단 두 건의 팝업과 재생을 각각 한 번씩 확인했다. Worker 재실행이나 중복 게시 없이 완료됐다.

## Purpose
- Complete the outstanding end-to-end notification and Activity acceptance from Hub Task 949.
- Establish whether a real supported Runner interruption reaches the native Hub, produces the expected Activity, popup and configured sound, and remains correct through continuation, recurrence and completion.
- Identify and correct confirmed Hub or Hub-owned integration-fixture defects encountered within this scope.

## Work
Reviewed Hub 949 at `21f623f391269735d8d323ba041d74699cdbc33c`, its report and current Work, Activity, notification queue, audio, popup and activation owners. Checked the Workspace AgentRunnerHub PROJECT_POLICY_INDEX and applied runner_information_retrieval_policy.md. The existing hub_preferences, runner_terminals and native_automation descriptions still apply. Fixture-only changes keep the same test entry and require no feature specification change. No production changes, preference changes, Runner edits or live ir-197 access.

The previous test combined two different initiation contracts. RunnerBrief stages input and invokes typed Run. In Runner lifecycle.py observe_issue, a matching LocalRunApi.issue_state owns that receipt and prevents a new terminal Work start digest. WorkEvidence.issue_state needs that digest to create a fresh terminal Work. The former test waited for both that Work and a typed Run receipt. The diagnostic run reached revision 19 without Work. This is a Hub fixture error. No Hub delivery or Runner lifecycle defect was established.

In tests/native/webdriver/issue-sidebar-lifecycle.mjs and issue-sidebar-bootstrap.py, reused native installation, authentication, Brief staging, real IssueRun lifecycle and scripted App Server. After the stage receipt and command readiness, Runner.dispatch_user_input runs /run on the disposable session with the Runner test Git probe cache. No sidebar Discussion reply or held turn is needed. The isolated repository, local bare remote, role peer, retained presentation and inherited Local Control handles provide the production boundaries that a standalone WorkEvidence test lacks.

Only the first two calls to _validate_worker_result return FIXTURE_RESULT_VALIDATION_FAILED. Both use a completed Worker. Subsequent validation runs normally. Bounded signals let Hub observe actual resumed validation before the result returns. The Hub composer sends both /resume commands. Compared the three validation inputs, received Work identity, rendered Activity, popup IDs and audio starts. Checked final Runner state and local publication against Git. The separate notification-sounds.mjs probe waits for clicked-card settlement before switching tabs.

기존 검사는 Run 영수증으로 시작하고 별도 Work를 기다렸다. 격리된 Runner에 Brief를 전달한 뒤 일반 /run으로 시작해 실제 중단부터 두 번의 재개와 게시까지 확인했다. 제품 코드는 변경하지 않았다.

## Validation

**Stall diagnosis.** Task 949 retained `Expected a fresh suspended Work after validation` (15cf2839 at OPEN_WORK_GROUP and 35e29549 earlier) and `Validation stopped advancing: {"sidebar":"running","revision":7}` (12738137, ce91f8c21). Its history reported turn/completed with a prepared Interpreter. The old disposable worktree and matching raw checkpoints were unavailable. A terminal notification alone cannot identify the accepted parent invocation.

With diagnostic stack samples before teardown (41a21a4b, c6a78552), revision 7 had an accepted investigation-selection subturn for `a7594414407a4bf5b15058414b00ef29`. Runner was reopening frozen Git inputs through investigation_request and context_documents. At revision 10 the parent checkpoint showed written=true, terminal_accepted, turn/completed completed (`fixture-turn-18212-3`) while the invocation still read prepared. _finalize_role_invocation was checking source authority via IssueSource.from_descriptor. Completion and authority release followed by revision 14, then Planner preparation at 19. The last proven old transition was peer terminal emission. The first absent durable evidence was parent completion and release before the next action. The Discussion-only hold removes fixture-turn-release, and teardown can recreate it. The Brief freeze took a different path and progressed without manual release.

CPU reached 100%, and a local Git rev-parse took 2.12 s. Repeated Git work demonstrably delayed preparation and settlement. The exact 949 delay remains uncertain. No proof of deadlock, invalid Agent output or a Runner-only blocker. Stopped the obsolete diagnostic session at Planner preparation. Its retained backend reported TIMEOUT during shutdown and the old wait ended with failed sidebar at revision 19. The outer native owner recorded exit 0 unforced.

In 1c2b54a9, the first real interruption passed but the fixture paused before local validation began and expected a running group too early. Runner issue_run_activity.py requires active local work or role execution. Synchronizing inside validation showed pending then running without extending the deadline. npm ci, TypeScript/Vite, native build and ordinary Cargo check passed. The initial Chromium batch hit the 120 s suite budget after 5 passes during compilation. Focused rerun 5edca289 passed 8/8 including Runner Activity, parallel groups, restoration, historical suppression, independent settings and typed Run deduplication.

949의 당시 정체 원인은 확정할 수 없다. 새 실행에서 Git 검증 도중 턴 완료와 호출 정산 사이에 지연이 관찰됐으며, 이후 정산과 다음 단계 진행을 확인했다.
**Window checks, separate from integrated delivery.** Native notification-sounds passed. In 1c2b54a9, issue-interruption-events observed the original tab again after adding another. Window restoration can finish before useWorkNotificationPopups awaits activate_hub and selects the origin. The fixture now waits for the clicked card to dismiss or expose its outcome. In desktop-work-toast-clicks, clipboard and restoration succeeded and activation was confirmed, failing the nonactivating fixture's foreground guard. Retained that guard. Rerun 65050571 passed both cases. Renderer clicks restored minimized and tray-hidden windows and selected the original Runner from another tab. The dedicated renderer activation call returned `SetForegroundWindow returned 0 (a different window still foreground)`. These synthetic events carry no reliable OS foreground entitlement.

The focusable Windows probe 69708c29 used a controlled interruption on another isolated mounted session for activation only. The initial 180 s desktop handoff and settlement timed out, leaving the owned profile and process. This probe remains failed. After desktop coordination resumed, reverified the exact process, creation time, executable, loopback listener and popup. The same button was still present with no registered click. The main window was minimized during setup but visible and unminimized again before input. Computer Use acquired the popup HWND 216272466. One native click at client (192, 930) registered isTrusted=true, userActivation.isActive=true and detail=1. The card disappeared, selection changed from Single Entry to `408547c6-c6f1-4e42-a43a-dd50fb05915a`, and GetForegroundWindow returned main HWND 497750766. This establishes foreground transfer from the acquired popup. It does not establish a physical click from an unrelated foreground app or restoration by that same click. No focus restrictions changed. Desktop settlement confirmed all four cleanup flags. The normal Exit handoff retired PID 12000 and listener 13277. Policy rejected removal of the remaining temporary staging directory `D:\Codex\agent-workspace\Temp\hub-native-Ef5TBg`.

렌더러 클릭으로 최소화와 트레이 숨김 복원 및 원래 탭 선택을 확인했다. 별도의 Windows 네이티브 입력에서 실제 사용자 활성화, 원래 탭 선택과 Hub 전경 전환을 확인했다. 이 클릭 직전에는 이미 창이 복원돼 있었다. 초기 자동화 시간 초과와 임시 폴더 삭제 차단을 별도로 기록했다.

**The original ir-197 notification and Activity acceptance is complete on Windows** using an isolated equivalent interruption. Windows Tauri/WebView2 case `issue-validation-notifications` passed in 2363.45 s. Evidence under `temp/native-probe/6a99e026-0d45-4f94-9e3e-f3d43ccc9dc8/issue-validation-notifications/evidence.json`. Runner `e52137304099f124c62d2508acb4f269e3b577d5`, tab `265343c9-7aef-4113-a46e-60ae4325dabf`, PTY 1 generation 2, session `48e078860b1980574297f995794b1046`. Work `terminal:1`, issue `ir-1`, start event 1, WG-1 generation 1. Counts are cumulative interruption deliveries. Each visible card was checked in the native popup WebView with heading, originating tab, ID and positive geometry.

| Stage | Revision / Work event | Incident | Hub and Activity | Popups | Plays |
|---|---|---|---|---:|---:|
| Authenticated | idle | — | Verified idle marker | 0 | 0 |
| /run | 6 / 2 then 7 / 3 | 0 | Discussion running 01:49, Work pending at 7 | 0 | 0 |
| Interpreter and Planner released | 29 / 26 | 0 | Running, opening group | 0 | 0 |
| Worker result rejected | 45 / 43 | 43 | Suspended, Work interrupted 14:05, both clocks stopped | 1 | 1 |
| Repeat observation | 45 / 43 | 43 | Same card 1, same Work | 1 | 1 |
| /resume | 45 / 44 | 0 | Active, group pending then both clocks running 14:12 | 1 | 1 |
| Same result rejected again | 45 / 45 | 45 | Suspended, Work interrupted 14:35, both stopped | 2 | 2 |
| Repeat observation | 45 / 45 | 45 | Same card 2, same Work | 2 | 2 |
| /resume and normal validation | 45 / 46 | 0 | Active, both running 14:45 | 2 | 2 |
| Review and publication | 63, 86–87 | — | Revision review completed, first publication attempt and receipt | 2 | 2 |
| Succeeded | owner 111 / event 112, durable 112 | 0 | Idle, no Activity panel, one separate Work Completed card | 2 | 2 |

Both incidents identified reserved EXECUTE_WORKER `9132c6be3dfa4fd590e9dc7b6e58e8ae` and Worker `b090828e4f4a42f39a4ba22465d56126`. Group revision 18, same handoff and result digest `9ef0be8652c65cdad64b4f22389e77d081a4f8492ec0f21f3499a43b2642eede`. One Worker execution. Finalized with issue_run_finalized and one first-parent commit `a4fcac1e92025aa51bef5e3eda1f61b336f4d0c5` matching the publication receipt. Native teardown exited 0 unforced.

Both Work Interrupted cards displayed Runner 1. Configured `36505577-smooth-simple-notification-274738.mp3` played to the unmodified WebView destination. Both decoded buffers had nonzero samples, running contexts and ended events. Duration 1.097125 s each. Elapsed 1.101333 and 1.098667 s respectively, output clock 1.048542 and 32.677245 s. Physical speaker audibility, macOS and Linux were unverified.

Windows에서 ir-197과 동등한 알림 및 Activity 인수 검증을 완료했다. 중단 43과 45마다 팝업과 설정음이 한 번씩 전달됐고 재관찰로 중복되지 않았다. 재개 후 타이머가 다시 움직였고 완료 후 패널이 사라졌다.
