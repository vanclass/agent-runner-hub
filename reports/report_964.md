# Task Report

## Task Info
- Task Number: 964
- Task Title: Reuse Hub discovery and preserve active concept selections
- Task Title (KR): Hub 목록 재사용 및 활성 콘셉트 선택 유지
- Summary: Design, Art and Language reuse applicable lists. Native web-app-ui reopening and reselection kept the original selection receipt. First requests remain slow.
- Summary (KR): 디자인, 아트, 언어에서 유효한 목록을 재사용합니다. 네이티브 Hub에서 web-app-ui를 다시 열고 재선택해도 기존 선택 결과가 유지됐습니다. 최초 요청 지연은 남아 있습니다.

## Purpose
- Opening the design selector and selecting an already active web-app-ui main concept can trigger expensive Runner processing again. Users need responsive repeated interactions without unnecessary validation delays or accidental changes to an existing discussion.

## Work
- Quick Settings reused the last completed list only until another command or selection epoch displaced it. It also sent every chosen row, even when a bare domain identified the active unregistered main. The existing Runner command still performs its own validation on every actual invocation.
- RunnerCommands now retains the correlated list attempt separately within each tab. Its existing admission queue and pending guard serialize requests. Authenticated session, connection generations, Provider, mode, Project, Product and Art stage or concept set delimit reuse. Same-selection registration and revision changes, publication evidence and rejected choices retire stale data. Only accepted, completed, successful lists supply rows. The shared restart and Product binding flows are unchanged.
- DesignSelection checks observed Product, concept, registration, operation and inheritance against listed choices. A repeat closes the popup. Change design operation submits the registered choice for Runner's decision. Creation, inheritance, Art combinations, different inspections, confirmation and cancellation retain their existing commands.
- Removed both refresh menu labels in English and Korean. Use `/subject --list` in the composer after unreported external changes. A failed list can be retried by reopening. RunnerLanguage shares validated lists by source Product within a connection and discussion checkpoint. Refresh state clears them. Document paging and explicit actions remain independent.
- Checked the AgentRunnerHub PROJECT_POLICY_INDEX.md and applied runner_information_retrieval_policy.md. Updated the existing docs/implementation_specs/runner_terminals.md through IMPLEMENTATION_SPEC_INDEX.md for list ownership and recovery, and tools/native-probe/README.md for the changed probe. Coverage lives in tests/e2e/{design-run,art-run,language-run,product-control}.spec.mjs and tests/native/webdriver/configuration.mjs.

## Validation
- Windows native `npm run test:native:probe -- --case design-selection --runner-root D:/Codex/agent-workspace --task-target AgentRunnerHub` passed before and after. The installed Runner supplied one unregistered web-app-ui. All values below are single elapsed samples in ms, including UI, automation and transport. Chromium used the mounted Hub with simulated transport. Counts are incremental Hub commands there, excluding the initial Product bind. The before regression failed as expected with both extra commands.

| Interaction | Requests before → after | Native before → after | Chromium before → after |
| --- | --- | --- | --- |
| First open | list 1 → 1 | 11410 → 9721 | 144 → 92 |
| Dismiss and reopen | 0 → 0 | 17 → 101 | 145 → 89 |
| Select web-app-ui | subject 1 → 1 | 13918 → 13932 | 117 → 89 |
| Reopen after selection | list 1 → 0 | 20335 → 32 | 129 → 93 |
| Reselect implicit main | subject 1 → 0 | 26184 → 135 | 120 → 83 |

- Native selection receipt IDs changed from 65 to 95 before the fix. Afterward list 47 survived dismissal and selection 63 survived reopening and reselection with identical design observation. Native snapshots exposed only the last receipt at repeat, so the intervening baseline list count comes from Chromium. The native sample had no discussion. The rendered regression retained an injected discussion ID. First list and selection receipts arrived at 9708 and 13612 ms after the gesture, leaving 13 and 320 ms to the corresponding UI checks. The interface does not isolate Runner CPU or internal validation time.
- 네이티브 검사에서 동일 항목을 다시 선택해도 새 명령이 전송되지 않았습니다. 선택 후 다시 열기는 20335ms에서 32ms로, 재선택은 26184ms에서 135ms로 줄었습니다. 단일 관측이며 Runner 내부 처리 시간은 분리할 수 없습니다.
- The native TypeScript/Vite build passed after fixing a nullable publication revision. Vite warned about large chunks. Focused Chromium batches passed 113 and 9 cases respectively, with overlapping coverage. These included rapid reopen, keyboard dismissal and focus, localized rows, explicit operation changes, stale rejection and retry, delayed Product responses, Provider and connection changes, mode entry, independent tabs and restart. The Language fixture verified offsets 0 and 1, source changes, explicit refresh and checkpoint replacement. Fixed initial test errors by using the actual Refresh state label and updating the Provider at the fixture's configuration owner.
- The initial combined integration batch reached its 120 s suite limit after nine passes. The remaining Product checks passed separately. Authenticated Product control with the Runner test fixture passed Art domain → main + minigame → operation list → inspect and Design list → minigame → +shop from main. The fixture supplies the modify answer. Native Advisor execution, live Language publication and real external file edits were not exercised. Git whitespace checks, localized JSON checks and changed documentation links passed.
- Chromium 집중 검사에서 요청 재사용, 실패 후 재시도, 이전 Product 응답 차단, 언어 목록 페이지와 체크포인트 구분, 재시작 및 탭 독립성을 확인했습니다. 실제 외부 파일 변경과 실서비스 등록은 검증하지 않았습니다.

## Findings
- The observed Hub contract exposes selected state and revisions but no comprehensive external catalog change notification. Changes outside that evidence can remain invisible until explicit listing or refresh. The remaining first-request latency needs separate Runner instrumentation to attribute it to individual validation steps.
