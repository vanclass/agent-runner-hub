# Session Report

## 1. Task Info
- Task Number: 815
- Task Title: Preserve Subagent notifications when Runner binds a Run identity
- Task Title (KR): Runner가 실행 ID를 확정할 때 하위 에이전트 알림 유지
- Summary: Trace the accepted provisional Work transition and keep notification progress and replacement scoped to the same invocation.
- Summary (KR): 임시 작업 ID가 확정되는 경로를 추적하고 동일한 호출의 알림 진행 상태와 교체 관계를 유지한다.

## 2. Work Plan
- Reproduce admission, binding, execution and completion through RunnerWork and Hub notification observation.
- Use the Work owner's decision to preserve correlation while keeping ordering, authentication, execution and request boundaries intact. Update the relevant specification.
- Check focused positive and negative cases, existing replacement paths and isolated Windows popup behavior. Record controlled inputs and any verification limits.

## 3. Work Summary
- Reproduced the failure through work.changed, RunnerWork.upsert and HubWorkNotifications.observeWork. Event 1 admitted an unstarted subagent_turn named for the invocation with no role and empty execution. Event 2 supplied the durable Run, role, workload, original session and invocation. Event 3 started execution. Event 5 reported authoritative success. RunnerWork accepted the binding and recorded success, but progressFor rejected the different workId starting at event 2. Its early return prevented complete from dispatching either popup or sound.
- Kept the binding rules in src/hub/runnerWork.ts. The merge and src/hub/HubWorkNotifications.ts now use the same provisional invocation and binding checks. Progress accepts a newer binding within the authenticated occurrence and can fill an empty execution on the same Run. The existing completion path retains the incident or matching request slot and dispatches the bound key once.
- Reviewed adjacent transitions. Design and Art use the same Subagent binding rule, with existing Art success filtering. Task allocation starts with no key. Issue and Direct identities do not include execution in workKey. The queue, request scopes, actions, publication, unread and log owners and polling behavior are unchanged.
- Checked AgentRunnerHub/PROJECT_POLICY_INDEX.md. No project leaf applied because retrieval and Runner requests are unchanged. Updated the existing docs/implementation_specs/hub_preferences.md through IMPLEMENTATION_SPEC_INDEX.md to explain staged identity binding and route to tests/e2e/work-notifications.spec.mjs and tests/native/webdriver/notification-sounds.mjs. The current index and runner_terminals.md handoff remain accurate.

## 4. Validation Evidence
- Original failure reproduced in Chromium with npm run test:e2e -- work-notifications.spec.mjs -g "Subagent binding". The first success left an empty card list for the full assertion window (a6de98d1-a0cb-4028-b29d-9fa160fc1cf4).
- npm run build passed. The corrected regression passed (0766fef8-786a-463b-9d77-cb045982b3d4). Immediate and delayed invocation binding produced separate completion IDs on one Run. Playback dispatch recorded done.wav, interrupt.wav, done.wav. The second completion promoted its own incident. Duplicate terminal events added no sound or card.
- Focused Chromium batch 992e85f9-9eba-4f0b-b1b1-06f80be6d816 timed out at the suite limit of 120 seconds after 33 passes and one unrun case. Passing coverage included correction retirement, conflicting Run and invocation evidence, missing original session, stale events and revisions, changed starts, generation and execution slot isolation, already-bound Subagents, Task preparation allocation, Issue, Direct and Pure Direct, independent publication, checkpoint order and desktop replacement actions. The generation slot test exercised the notification subscription directly.
- Follow-up batch 5f20ce19-fece-4786-b20e-8bddae215f43 passed all 10 cases, including the previously unrun inactive-tab and reconnect case, generation fencing, identity rejection, unread state, reattachment, Task attention, Auto Resume and Art success filtering. All 43 distinct selected checks passed across the two runs. No unrelated assertion failure was observed. Polling and test limits were unchanged.
- Windows npm run test:native:probe with subagent-binding-toast and desktop-notification-replacement passed. Evidence under temp/native-probe/8085a91b-b288-4332-b498-d5b2522b5b26 records one visible Work Interrupted card followed by one visible Work Completed card for role-run and native-invocation. The isolated mounted Runner received controlled work.changed observations through the production control path. The separate synthetic snapshot probe verified native movement, hit regions, nonactivation and click delivery. No live provider execution or audible playback verification was performed.
- git diff --check, byte preservation outside changed spans, UTF-8 and LF checks and changed specification links passed. Reviewed notification dispatch and Runner Work handoff against the existing specification.

## 5. User Verification Message
- Subagent completion now follows the accepted Run binding. A matching interruption or correction gives way to the completion card while independent invocations keep their own notifications. The Windows popup transition and configured sound dispatch were verified with controlled inputs. No manual action is required.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"815","task_workload_id":"e86533a39b734769af1ff9da0327f195"}
<!-- TASK_END_RUNTIME_METADATA_END -->
