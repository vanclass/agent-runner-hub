# Task Report

## Task Info
- Task Number: 977
- Task Title: Keep TaskRun logs through paginated history retrieval
- Task Title (KR): 작업 기록을 여러 번에 나눠 읽어도 TaskRun 로그 유지
- Summary: Fixed a blocked history continuation and preserved longer output when retrieval fails. The Task 7635 replay now reaches completion.
- Summary (KR): 기록을 이어 읽지 못하던 문제를 수정하고 조회 실패 시 더 긴 기존 출력을 유지했습니다. 작업 7635 재현에서 완료까지 확인했습니다.

## Purpose
Completed TaskRun logs can stop in the middle of a command and display an incomplete-history warning despite successful work completion.
Runner-side investigation established that the reported cutoff coincides with the first paginated response boundary. Restore reliable live and completed log presentation without sacrificing existing history features.

## Work
- Task 925 (961b43d4) already replaced live output with retrieved history and cached usable prefixes. Task 950 (7cf39daa) added retained image inventory on page publication. Completion can schedule that inventory and start history in the same turn. When inventory held the channel at the first receipt, RunnerWork rejected the continuation locally before native submission. No second history reader was needed. The archive has no original Hub timing trace.
- RunnerControl now supplies its existing availability signal to RunnerWork. A blocked continuation waits within the existing timeout and rechecks identity before admission. Each cursor depends on the preceding response. Native request validation, response order, transport limits and Runner remain unchanged.
- RunnerPages owns reconciliation. It retains longer output from the same occurrence, comparing visible text without styling or whitespace, and otherwise keeps a usable prefix. Failed reads show an unverified warning and allow a fresh selection or connection to reconcile. Incomplete source coverage stays distinct. No polling or source concatenation.
- Applied the AgentRunnerHub PROJECT_POLICY_INDEX.md retrieval policy (runner_information_retrieval_policy.md). Updated the existing Work pages section of docs/implementation_specs/runner_terminals.md. Its IMPLEMENTATION_SPEC_INDEX.md route and links to runnerWork.ts, runnerPageHistory.ts, RunnerPages.ts and the page-history and work-pages tests remain valid.
- The Task 100 video described a separate presentation failure. Follow temporarily selected the live terminal through liveOnly. Sealing stored the completed cells, but returning to the page preferred the old history. RunnerPages now reassesses an incomplete transcript after parsed writes and at sealing. It releases a superseded transcript and its image bindings while keeping the page identity, capture and diagnostic.
- 작업 100 영상처럼 실시간 화면에서만 보이던 완료 행이 페이지 전환 후에도 남도록 했습니다. 터미널 출력 처리 후와 페이지 저장 시 불완전한 기록보다 나은 캡처가 있는지 확인합니다.
- Traced live output separately from the native stream through runnerPty.ts, the OSC parser, capture and mixed-page updates. PTY acknowledgements follow parsed writes. The observed live reader continued beyond both command cuts. No independent acquisition or presentation stall was confirmed, so the live parser was left unchanged.
- 작업 925의 기록 교체 시점에 작업 950의 이미지 목록 조회가 겹치면 Hub가 다음 요청을 보내지 못했습니다. 이제 조회 가능 신호를 기다리고 같은 작업인지 다시 확인합니다. 실패하면 더 긴 출력을 경고와 함께 유지하고 다시 선택할 때 재조회합니다.

## Validation
- Read the supplied ZIP without modifying it. Runner WorkHistory projected the journal as 84 records and 670 fragments (289 / 301 / 80), coverage observed. PID 60068 at sequence 51 split 7 spans / 23 characters then 20 / 142. Sequence 117 split 5 / 20 then 3 / 13. Only the last parts closed the records.
- Replayed those replies through RunnerControl and RunnerWork with fixture IPC and a delayed retained inventory. The pre-fix reader stopped at 9,175 characters exactly after the first seven spans. The fixed reader sent both returned cursors with the unchanged selector. All 12,954 normalized characters matched the ordered visible records, including command body, subsequent output, one revision and completion. The ZIP did not run on the desktop host.
- Chromium reproduced the inventory failure before the fix and passed after it. 17 focused checks passed for history, retained output and warnings, successful reselection, source gaps, reconnection, scroll, resume, Markdown, images and notifications. The refined retained-inventory test also passed. Six live checks passed separately for split OSC/Unicode, mixed updates, scrolling, replay coverage and background output. TypeScript and git diff --check passed.
- In Chromium, a delayed PTY fixture reproduced the PID 79134 prefix on pages 1 and 2 with Task 100 success (12m 51s) visible only during follow. It now shows completion before follow, during follow and on page 2 with history reads disabled after the initial failure. Also passed a single write containing both the final rows and the next opening, retaining the genuine coverage warning. All 10 directly affected page checks passed after this change.
- 7635 기록을 세 응답으로 재현했습니다. 수정 전에는 첫 응답에서 끊겼고 수정 후에는 명령 본문부터 게시 정보와 완료까지 중복 없이 일치했습니다. Chromium에서 실패 시 출력 유지, 경고, 재조회 및 실시간 출력 검사를 통과했습니다.
- The initial Windows runner-page-history probe timed out waiting for Pure Direct completed history before reaching TaskRun. The focused runner-task-history case uses the same nonactivating fixture. Its first live assertion counted 594 intact tokens. Comparing across physical row breaks then confirmed all 670 tokens in order before settlement. This shorter synthetic command filled only two responses, failing the three-response fixture assertion. Increased the synthetic command to 800 spans without changing transport limits.
- The isolated Windows runner-task-history probe passed, including a repeat on the final implementation. Before terminal status, the active viewer showed all 800 segments, later Markdown, revision and completion. The completed viewer and historical page after restart preserved the order. The producer observed 352 / 352 / 113 items for both reads with two continuations each. See docs/implementation_specs/native_automation.md and tests/native/webdriver/page-history.mjs.
- Windows 격리 검사에서 작업 중 화면, 완료 기록, 재시작 후 이전 페이지 모두 명령과 게시 정보 및 완료를 표시했습니다. 별도의 실시간 수신 중단은 재현되지 않았습니다. 작업 100 재현에서도 제출 전후와 두 번째 페이지에서 완료를 확인했습니다.

## Findings
- The earlier Pure Direct timeout remains unexplained. The focused TaskRun probe does not verify that mode. No Runner contract change was needed. The original incident's exact scheduling and an independent live stall remain unverified.
- 앞선 통합 검사에서 Pure Direct 완료 기록 대기가 시간 초과되었습니다. 원인은 확인되지 않았으며 TaskRun 전용 검사는 해당 모드를 검증하지 않습니다.
