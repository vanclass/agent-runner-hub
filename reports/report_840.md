# Session Report

## 1. Task Info
- Task Number: 840
- Task Title: Simplify Runner detach controls and separate Hub progress
- Task Title (KR): Runner 분리 메뉴 간소화 및 Hub 진행 표시 분리
- Summary: Show actionable detach controls and keep routine Hub progress in the composer footer while preserving terminal output and diagnostics.
- Summary (KR): 실행 가능한 분리 동작만 표시하고 터미널 출력과 진단을 유지하면서 Hub 진행 상황을 입력창 하단에 표시한다.

## 2. Work Plan
- Trace menu eligibility and structured delivery, assignment and settlement states. Update the existing presentation owners, preserve work controls and recovery, align the specifications and check the affected rendered flows.

## 3. Work Summary
- RunnerTabMenu renders the localized one-line action only for a current eligible inspection outside active work and preparation. Failed inspection and uncertain detach retain explicit retry and reconciliation. The existing confirmation, session binding and execution checks remain in place.
- Workspace supplies HubActivity with the selected session and Single Entry progress. RunnerSession, RunnerTabSubmission and SingleEntry derive it from the existing operation, receipt and assignment owners. This avoids a second progress store or synchronization with terminal text. Removed the old status-store progress methods and migrated their callers without wrappers. The upper stack retains diagnostics, incidents and rejection codes.
- Delivery clears at admission independently of start evidence. Settlement uses the native sending and queued distinction. The footer stops at queue acknowledgement while existing sidebar state and response controls continue. No changes to Runner requests, Work settlement, recovery, terminal output or notification delivery.
- Checked AgentRunnerHub/PROJECT_POLICY_INDEX.md. The information retrieval policy did not apply because request paths were unchanged. Updated existing docs/implementation_specs/runner_terminals.md, runner_session_config.md and IMPLEMENTATION_SPEC_INDEX.md for the changed presentation boundaries, source owners and focused evidence.

## 4. Validation Evidence
- Headless Chromium with simulated native transport through npm run test:e2e passed all selected cases. The initial 17 cases in run 677e384e-054f-465f-ad94-24b089a2bdb2 covered pending and unavailable detach, confirmation, stale connections and claims, localized startup, tab isolation, settings and composer delivery. tests/e2e/composer-submission.spec.mjs observed a 22px footer during delivery and preparation, empty at admission with no upper progress. Runner-published rejection retained its code without a duplicate card.
- Nine affected checks passed in 48ee43db-73a2-4fe3-9900-ecf870a2ad23 including Single Entry and assigned tab delivery, Brief pending start, timeout and late confirmation, product discussion and settings changes. The final nine tests/e2e/runner-tab-menu.spec.mjs cases passed in 8c60c493-1e70-4427-9482-3ed9739c324a after refining active visibility and queue acknowledgement. They covered TASK_STARTING and DETACH_OPERATION_ACTIVE decisions, active work, retry, reconciliation, uncertain detach, settlement transmission, queued and running states, response controls, rejection and timeout recovery.
- The first TypeScript check found an extra closing brace in HubActivity.tsx. Removed it and tsc --noEmit passed, including after final edits. npm run test:i18n, native task-activity.mjs syntax and git diff --check passed. Verified localized patch bytes, LF, 31 changed-line specification links and the affected source and consumer contracts. No outstanding failures. Native WebView and live Runner behavior were not exercised.

## 5. User Verification Message
- The rendered checks show a single actionable detach line and a fixed footer that clears when Runner takes over. Retry, confirmation, rejection codes and uncertain-outcome guidance remain available. Evidence covers the Hub renderer with simulated Runner events.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"840","task_workload_id":"603f99c9ec9d40568ed7cfd37ea640ae"}
<!-- TASK_END_RUNTIME_METADATA_END -->
