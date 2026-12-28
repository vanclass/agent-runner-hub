# Task Report

## Task Info
- Task Number: 930
- Task Title: Restore individual Work Group resume after failure or non-delivery
- Task Title (KR): 실패 또는 미전송 후 개별 작업 그룹 재개 버튼 복원
- Summary: Users can immediately retry a failed or unsent resume while Runner still offers the target.
- Summary (KR): 재개가 실패하거나 명령이 전송되지 않아도 Runner가 같은 대상을 허용하면 즉시 다시 시도할 수 있습니다.

## Purpose
- Users must be able to retry an individually resumable Work Group whenever the Runner currently permits another attempt, including immediately after a failed continuation or a confirmed unsent command.

## Work
- In `src/hub/GroupResumes.ts`, both presentation and submission rejected every request settled at the current observation serial. This hid a same-target offer delivered with a failure and the unchanged offer after confirmed non-delivery. Both paths now share one guard. Success and stale rejection keep their observation barrier. Stale rejection still requests a refresh.
- Runner owns availability. The authenticated offer must match the run, group, generation and target, Activity must permit the action, and command admission must be clear. Sending, accepted, uncertain and running requests still block repeat submission. Each explicit retry records retained results and gets a new ticket. The existing warning remains until retry or dismissal.
- AgentRunnerHub (`.`, web-app-ui, revision `f58b2833`) had no registered design domains or applicable concept. RunnerSession supplies the Workspace Activity tree and tab notifications. Only individual resume availability changed. Layout, timing, shared resources and native commands are unchanged.
- Applied AgentRunnerHub `PROJECT_POLICY_INDEX.md` and `runner_information_retrieval_policy.md` to reuse current evidence. No specification impact. `docs/implementation_specs/IMPLEMENTATION_SPEC_INDEX.md` routes to `runner_terminals.md` where offer authority, retained history, stale refresh and the source and test links remain accurate.
- 기존에는 요청이 끝난 관측 시점과 현재 시점이 같으면 버튼 표시와 제출이 모두 차단됐습니다. 이제 실패와 미전송 후에는 현재 제안으로 재시도할 수 있습니다. 진행 중이거나 전송 여부가 불명확한 요청은 계속 차단하고, 대상 변경 시 다시 조회합니다.

## Validation
- Added two rendered cases in `tests/e2e/execution-activity.spec.mjs`. After narrowing an initially ambiguous status locator to WG3, both failed on the original code. The warning appeared but Resume WG3 was absent.
- All six Individual WG3 Chromium cases passed after the fix. After acceptance and running Activity, one observation supplied failure plus the same available target. The button was immediately visible and enabled. The retry increased command calls from 1 to 2. Replaying the retained failure left the new request pending without another warning.
- Confirmed not-sent admission left the original offer visible and enabled without a refresh. Calls went from 1 to 2, with only the retry queued. Each case sent exactly one additional `/resume --work-group-id WG3 --if-target opaque.A-9` with a distinct ticket.
- Covered duplicate activation, uncertainty, stale refresh, changed identity, sibling groups, delayed receipts, capacity and pending states. TypeScript `tsc --noEmit` and `git diff --check` passed. The browser fixture simulated native delivery. No live provider was used.
- 수정 전 두 경우 모두 경고만 표시되고 재개 버튼은 없었습니다. 수정 후 Chromium 검사 6건이 통과했습니다. 두 경우 모두 추가 관측 없이 버튼이 활성화됐고 재시도마다 새 티켓으로 같은 WG3 명령이 한 번만 추가됐습니다. 미전송 사례에서는 두 번째 호출만 대기열에 들어갔습니다.
