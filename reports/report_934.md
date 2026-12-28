# Task Report

## Task Info
- Task Number: 934
- Task Title: Reliable Single Entry allocation, configuration and instruction delivery
- Task Title (KR): Single Entry 탭 할당, 설정 적용 및 지시문 전달 안정화
- Summary: Reserve the destination on submission and deliver once after verifying the authenticated Runner and requested settings. Reconcile a confirmed stale rejection once.
- Summary (KR): 제출 시 대상 탭을 예약하고 인증된 Runner와 요청 설정을 확인한 뒤 한 번만 전달한다. 적용되지 않은 오래된 계획의 거절은 한 번만 재조정한다.

## Purpose
- Allow users to select execution settings and submit an instruction through Single Entry without initialization races, unnecessary Runner creation, incorrect configuration rejection, lost instructions or duplicate execution.

## Work
- Task 7461 in Runner (f2a10580a) removed incidental startup saves and catalog diagnostics from signed revision evidence. The original Task-to-Pure-Direct rejection is consistent with that stale-plan window. The exact historical state change remains unknown. The installed Python resolved session_config.py to that clean Workspace source. No Runner changes.
- In AgentRunnerHub at the repository root, Single Entry starts allocation on capture. RunnerAllocation allows a different mode only for unused, immediately configurable standbys. RunnerPool still owns installation, Provider, availability, reservation and replenishment. Visible reuse retains mode and affinity checks. RunnerSessions places the tab immediately. The Single Entry FIFO applies the existing focus rule when each assignment reaches the front, preserving intervening edits.
- Both composers now share authenticated readiness in runnerSubmission.ts. RunnerTabSubmission retains originating tab and follow-up rules. Single Entry retains its ticket, settings, attachments, role and completion URL. Assignment, checkpoint and preparation stay ordered because consent and delivery depend on the prior result. The existing Work, Brief, command, reference and recovery owners reconcile effects without replay.
- RunnerConfigService discards obsolete plans and readings on connection or Provider changes. Single Entry plans only relevant differences, keeping explicit tuning with Account changes. Only a completed empty stale or mismatch rejection permits one new observation and at most one new plan on the same owned destination. Pending settings, conflicts, consent, partial and uncertain effects cannot authorize delivery.
- Applied AgentRunnerHub/PROJECT_POLICY_INDEX.md and runner_information_retrieval_policy.md. Updated existing docs/implementation_specs/runner_terminals.md and runner_session_config.md via IMPLEMENTATION_SPEC_INDEX.md, with links to entry-assignment and entry-reconciliation tests. Reviewed standby, composer and configuration descriptions against source. The registered Product returned no design domains. Single Entry and Runner-tab Quick Settings and composers share delivery behavior with Brief, role and Product entry paths. No new choices or presentation assets.
- Hub에서 대기 탭의 모드 전환과 초기화 중 제출을 지원하고, 적용 효과가 없는 거절만 한 번 재조정한다. 기존 탭의 재사용 조건, 전송 순서와 초안 복구를 유지했다.

## Validation
- Chromium with simulated Runner transport, tests/e2e/entry-assignment.spec.mjs. Each cell passed the following assertions independently. Start in Task Run, finish in the row mode, apply once to the assigned session only, submit the captured text once across all sessions, observe admitted and started_event_id 3 on that destination.
- Promotion used prepared pty-1. Early held its configuration plan during submission. Ready submitted to an authenticated standby. Fresh used pty-2 after pty-1 became ineligible. Early held startup at connecting until reservation. Ready submitted after pool readiness with ordinary startup and dispatch after authentication. A fresh tab is created by submission, so it cannot be ready before that click. Both early variants changed the draft and mode before releasing the hold and checked for premature delivery.

| Effective mode | Promotion early | Promotion ready | Fresh early | Fresh ready |
| --- | --- | --- | --- | --- |
| Pure Direct Run | Pass | Pass | Pass | Pass |
| Direct Run | Pass | Pass | Pass | Pass |
| Task Run | Pass | Pass | Pass | Pass |
| Issue Run | Pass | Pass | Pass | Pass |
| Subagent Run | Pass | Pass | Pass | Pass |

- Pure Direct used first Codex account and Latest, Direct second account and concrete s2, both medium/Fast with C:/chosen. Other rows used project:Exact and Subagent selected Dialogue. Task changed Target in place.
- Focused Playwright runs in temp/validation/934/final and menu covered 274 distinct cases. 272 passed together. Two WG2 menu assertions expected obsolete English and Korean wording. Both passed after matching existing menu resources. Initial runs also exposed dispatch and focus races with simultaneous submissions. Ordered dispatch and guarded focus passed the rerun while allowing immediate tab creation.
- Covered default and explicit selection, Provider switches and refusal, Latest restoration, matching settings without Apply, stale and mismatched plans, bounded failure, real selection conflicts, partial effects, disconnect, uncertain delivery, attachment registration, URL recovery, pool replenishment, visible reuse, startup delay, slash commands, Issue instructions and Brief stage/Run, dialogue and specialist handoff.
- Final Chromium results in temp/validation/934/products added 57 passing Design/Art, two Language and 53 session configuration checks. Product paths kept separate entry behavior and the five Single Entry choices. After an early timeout and a wider run interrupted by a locked Rust DLL during compilation, the focused browser and native runs were separated. Total across final browser runs and corrected menu assertions was 386 passed, two skipped.
- npm.cmd run build passed with a bundle size warning. Native JavaScript syntax, changed implementation file encoding, new documentation links and git diff --check passed.
- Windows native Hub WebDriver, isolated profiles using installed Runner f2a10580abdf01402e0e852d6f1f032d5f9a6265. Evidence in temp/native-probe/59670d64-ff0c-4392-964e-15911c7a6465/entry-pure-{promotion,fresh}/evidence.json. Both passed with the explicitly selected Codex account, Latest, medium, Fast and existing valid Direct Root. One dispatch, one accepted submission, admitted, distinct execution observed and succeeded per case. Both exited normally and released their listeners.
- Promotion submitted to the ready standby, session 0 generation 1. Task Run → Pure Direct Run, Apply 23 applied, request 32, start event 3.
- Fresh submitted during replenishment after Add took the standby. Session 2 generation 3, Task Run → Pure Direct Run, Apply 12 applied, request 23, start event 3. The original session remained idle with unchanged settings.
- In the first native run both instructions completed but fresh teardown timed out and profile removal was skipped. Its Hub process later exited. The final run used independent sessions and passed teardown. Native acceptance covers the reported configuration and both allocation paths. The remaining permutations and injected fault cases are simulated.
- 모의 Runner 기반 20개 조합에서 대상 탭에만 설정을 적용하고 한 번씩 접수 및 시작함을 확인했다. 브라우저 검사 386개 통과, 2개 건너뜀. 실제 Windows에서 대기 탭 승격과 새 탭 실행 모두 요청한 설정으로 전환하여 한 번씩 실행을 완료했다.

## Findings
- Two optional Language integration tests skipped without HUB_LANGUAGE_RUNNER and a reviewed LKL_REFERENCE_ROOT. Authenticated Language Git Product execution and private-pipe refinement remain unverified. Older native Issue and settings probes were syntax checked only.
- Task 7461 recorded a separate Runner Direct receipt failure in test_cached_direct_receipts_do_not_require_policy_for_busy_observation without configuration requests. It was not rechecked here. Direct input release remains Runner-owned. No new Runner blocker surfaced in the two native cases.
- 검토된 언어 라이브러리와 실행 환경이 없어 Language 연동 두 건을 확인하지 못했다. 작업 7461의 별도 Direct 입력 관련 실패는 이번 Hub 변경 대상에서 제외했다.
