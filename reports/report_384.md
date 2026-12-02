# Session Report

## 1. Task Info
- Task Number: 384
- Task Title: Dedicated Project Management in Agent Runner Hub
- Task Title (KR): Agent Runner Hub 전용 프로젝트 관리
- Summary: Connect a reusable Project Management window to the installed Runner's structured protocol through a Hub-owned background process.
- Summary (KR): Hub가 소유하는 백그라운드 프로세스를 통해 프로젝트 관리 창을 설치된 Runner의 구조화된 프로토콜에 연결한다.

## 2. Work Plan
- Trace the installed Runner resolver, shutdown owner, secondary-window routing and Runner management protocol.
- Build a dedicated native process boundary for JSON Lines requests, ordered events, failure evidence and shutdown.
- Add a localized Project menu and reusable window for Project ordering, dynamic Settings and retained operations.
- Exercise focused transport, UI and Windows native cases with isolated mutation targets.

## 3. Work Summary
- Added the localized Project menu and a reusable, non-modal Windows Tauri window. The window hides on close and keeps its Project selection, Settings views and operation observations in memory.
- Added an application-owned `ProjectManagementProcess` that resolves the installed Runner, uses explicit Python arguments and three redirected pipes, and starts inside a Windows Job. It admits requests after the exact Runner ready record, correlates responses and activity, and drains stderr separately.
- Added owner-qualified Project search and ordering, typed Settings controls, Review, Apply, Discard and retained operation observation. Reconnection reads exact retained operations without replaying requests. The typed event subscription is available to the main Hub.
- Followed the AgentRunnerHub Project policy index and its Runner information retrieval policy. The window reuses loaded Projects and confines repeated observations to exact active operations and interactions.

## 4. Validation Evidence
- The production frontend build and seven focused Playwright checks passed. The checks covered both languages, both themes, menu keyboard navigation, responsive layout and raw forwarding of incomplete `/st`.
- Five focused Windows Rust checks passed. They covered the installed Runner handshake and owner-qualified Projects, reversed response order, incremental events, stderr isolation, startup errors, unexpected process exit and the shutdown of an exact captured child. Four existing resolver and Windows Job regressions passed.
- The installed Runner Tauri probe enumerated 12 entries at the verified management Workspace root and recorded normal Hub Exit. The Windows native menu presentation case passed.
- The disposable Windows Tauri case passed. It verified search, authoritative ordering, typed Company input, Review, Discard, and accepted Apply. The main workspace accepted input while Project Management was visible. The operation stayed admitted when the management window closed and settled while the window was hidden. Reopening restored the same window, selected Project, another Project's Add-ons draft and the retained operation. The tray close path preserved the process. Explicit Exit ended the exact Runner process recorded by the operation ledger.
- The locale aggregate reported the same unused `panel.runnerManagement` and `sidebar.workspace` keys on incoming and current source. The separately selected installation setup fixture expected a close-requested event listener on Windows, where the existing main lifecycle uses the tray path. Its assertion failed.
- The implementation uses Windows Job containment. macOS Project Management is unsupported in this change.

## 5. User Verification Message
- In the Windows Hub, open Project → Project Management. Choose Workspace or a registered Project, then close and reopen the window to return to the same Settings view. Hub language and theme changes also reach the management window.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"384","task_workload_id":"5336febfd8174e12b2ad90ce9c69c972"}
<!-- TASK_END_RUNTIME_METADATA_END -->
