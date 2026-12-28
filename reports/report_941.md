# Task Report

## Task Info
- Task Number: 941
- Task Title: Keep terminal history visible after workload recovery
- Task Title (KR): 작업 복구 후 터미널 기록 유지
- Summary: Hub retained all 100 diagnostic lines after IssueRun recovery in the Windows probe. Recovery warnings now distinguish displayed output with uncertain provenance.
- Summary (KR): Windows 검증에서 IssueRun 복구 후 진단 100줄이 모두 유지되었습니다. 출력은 표시됐지만 출처를 확인할 수 없는 경우를 별도로 안내합니다.

## Purpose
- Users can see historical terminal output during recovery, then lose it when recovery completes, preventing inspection of the recovered work and its preceding diagnostics.

## Work
- ir-197 retained earlier diagnostics and recovery guidance in terminal_history.txt. Its presentation_journal.jsonl recorded completion at 1540 and 1544, user action at 1558 and whole_run_complete=false at 1561. These files do not establish the original Hub receipt, visible rows or exact event order. I inspected them read-only.
- RunnerWorkloadAction validates the adoption result and records replay separately. RunnerPages previously protected only assigned Tasks, so an Issue capture could be disposed during adoption. Automatic recovery also dropped captures on early unverified receipts. With no live page to seal, the next work_start erased both screen and scrollback. A late matching boundary could join first and avoid that loss. The reproduction required no duplicate ranges.
- RunnerRecovery owns the receipt reference and history status. RunnerPages retains the request with its capture and joins matching authenticated Task or Issue selectors across both timings. Ordered PTY replay evidence can preserve a failed prefix or seal unclaimed output separately. Replay warnings do not invalidate verified live placements. Existing duplicate-range checks, rotation, Direct turn selection and execution controls remain in place.
- Updated English and Korean feedback for displayed but uncorrelated history. Applied AgentRunnerHub PROJECT_POLICY_INDEX.md and runner_information_retrieval_policy.md. Reused existing observations without new requests.
- ir-197 기록은 읽기 전용으로 확인했습니다. Hub가 복구 응답이나 첫 작업 경계에서 캡처를 잃으면 화면과 스크롤 기록이 함께 지워졌습니다. 이제 일치하는 작업만 연결하고 출처가 불확실한 기록은 경고와 함께 보존합니다.

## Validation
- Before the fix, the Chromium Issue fixture lost all 42 styled history lines at the first live cut after an unverified receipt. The isolated Windows workload-issue-recovery probe also reproduced the symptom on a disposable paused Issue. Runner reported displayed / terminal_history / uncorrelated and the mounted buffer held 0 of 100 diagnostics, with recovery and pending-action guidance left visible (native-probe 2a002a59-3954-4c4e-b6cb-8426fb53d1cd).
- After repair, the same Windows adoption path retained 100 ordered diagnostics exactly once in a 24-row terminal (bb6a0fba-904b-4ac8-96d5-d9d485681971). The final Tauri build and probe passed (500ed1fd-beec-43a0-b96f-3b5a0a84bdf9), including scrolling to displayed WebView rows 000 and 099 and back to the issue ID. No work submission or running execution was observed. Native observation began after adoption because the manager window held the probe during recovery. Pre-completion content and ANSI styling were checked in renderer fixtures.
- 49 focused Chromium checks passed in work-pages, runner-auto-recovery and workload-placement. Covered both receipt orders, warnings, failed prefixes, missing history, four automatic contexts, cancellation, independent work, continuation, steering, repeated starts, deduplication and styled page return. An initial batch timed out during compilation. A restart test stopped at the fourth tab's confirmation and a diagnostic rerun overlapped renderer reload. The fixture now confirms the existing dialog. Stable reruns passed. TypeScript and git diff --check passed.
- 수정 전 Windows에서 진단 100줄이 모두 사라졌습니다. 수정 후 100줄이 순서대로 한 번씩 남았고 WebView에서 첫 줄과 마지막 줄까지 스크롤했습니다. 복구 전후 비교와 색상 검증은 렌더러에서 수행했고 집중 테스트 49개가 통과했습니다.

## Findings
- The original ir-197 receipt remains unknown. The reproduced Windows receipt correctly distinguished delivery from correlation. No Runner delivery failure was established. Separately, Runner LOCAL_CONTROL.md describes immediate occurrence rotation and distinct A/B/A pages, while Hub already consults authenticated selectors for continuation and can reuse a prior selector. That broader contract difference remains for the owners to align. No Runner protocol or general rotation change was made.
- ir-197 당시 응답은 확인할 수 없습니다. Runner의 발생 단위 페이지 규약과 Hub의 기존 선택자 기반 페이지 재사용 차이는 별도 조율이 필요합니다.
