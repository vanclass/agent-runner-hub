# Session Report

## 1. Task Info
- Task Number: 866
- Task Title: Preserve draft completion URLs across Single Entry recovery
- Task Title (KR): 단일 입력 복구 시 초안별 완료 URL 보존
- Summary: Isolate each draft's address and trigger when integration changes between submission and recovery.
- Summary (KR): 제출과 복구 사이에 연동 설정이 바뀌어도 각 초안의 주소와 실행 조건을 따로 유지한다.

## 2. Work Plan
- Trace recovery, preference capture and submission. Reproduce disabled A displacing configured B in a controlled browser test before changing production code.
- Correct draft ownership in the existing recovery flow and update affected specifications. Check both toggle directions, empty and populated captures, URL-only edits, editor values, assigned Runner payloads and unintended effects.

## 3. Work Summary
- EntryRecovery.open previously saved the outgoing configuration only when the target already had a snapshot. SingleEntry.recover then left the outgoing value active for a submission made while disabled. Resubmitting the recovered instruction consumed the newer address.
- SingleEntry now supplies the current enabled preference to EntryRecovery. The existing checkpoint owns displaced drafts. An absent capture opens as empty with None when enabled and leaves hidden settings alone when disabled. An explicit snapshot restores its own address and trigger, including an empty address. The existing preference writer saves the active configuration. No extra store, prompt, allocation check or change to attachment or delivery handling was added.
- Updated existing specifications in docs/implementation_specs/hub_preferences.md and docs/implementation_specs/runner_terminals.md to describe missing captures and displaced edits. The existing IMPLEMENTATION_SPEC_INDEX.md routes still cover src/hub/entryRecovery.ts, src/hub/singleEntry.ts and the controlled tests in tests/e2e/work-completion-url.spec.mjs through the two feature descriptions.

## 4. Validation Evidence
- Chromium regression before correction (99d1c716) used rejected-before-work for confirmed non-delivery. Disabled A, then enabled B with https://chatgpt.com/g/g-p-disposable/c/12345678-1234-1234-1234-123456789abc and send-revision. A's recovered editor and assigned tab both received that pair. Switching back left B with an empty address and send-revision.
- After correction the initial disabled tab had no configuration. Recovered A's editor, saved configuration and explicitly assigned second tab had an empty address and none. The global last trigger remained send-revision. Switching restored B's exact text `  Independent B\nsecond line  ` (escaped newline), full address and send-revision in the editor and saved configuration.
- In reverse, enabled A transferred https://example.org/finished with none. Recovery while disabled kept the controls hidden, restored A's saved pair and transferred no configuration on resubmission. Re-enabling showed A's pair and switching restored Saved B with the disposable conversation and send-revision. Separate URL-only switches restored the full address without draft text. An explicitly empty capture retained send-revision while an absent capture opened with none.
- The fixture recorded only the explicit Work attempts and zero browser or clipboard actions during the transitions. Chromium exercised the actual Hub UI and assigned tab records with simulated native and Runner commands. No live destination, native Chrome navigation or external revision delivery was tested.
- Four new cases passed (291c30bc). After adding preference assertions, npm run test:e2e selected entry-recovery, work-completion-url, single-entry-work and Single Entry cases in composer-submission for checkpoint, dispatch, attachment and receipt coverage. The combined run (82720bc2) hit its 120-second suite and teardown deadline with 81 passes and 17 unrun. A smaller batch (3d858475) passed 22 of 22. Comparing Playwright test IDs confirmed all 17 outstanding cases passed, covering all 98 selected cases across runs. TypeScript --noEmit and git diff --check passed. LF and existing non-ASCII lines were preserved.
- AgentRunnerHub PROJECT_POLICY_INDEX.md and runner_information_retrieval_policy.md were consulted. No new retrieval was needed. Single Entry recovery and the completion editor belong to AgentRunnerHub at the Project root, web-app-ui. Design lookup returned no registered domains. Initial Get-Content on D:/Codex/agent-workspace/.agent/normal_task_policy_router_rules.md returned PathNotFound. The canonical policies/routing path read succeeded.

## 5. User Verification Message
- Recovering A with integration enabled now shows an empty address and None when A was submitted with integration disabled. After explicitly submitting A, Switch drafts restores B's text, address and trigger. Controlled browser checks covered both toggle directions without contacting a live destination.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"866","task_workload_id":"14a420af870d4b6ab0d71b5595483451"}
<!-- TASK_END_RUNTIME_METADATA_END -->
