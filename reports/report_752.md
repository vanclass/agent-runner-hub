# Session Report

## 1. Task Info
- Task Number: 752
- Task Title: Align Hub notifications with TaskRun publication
- Task Title (KR): TaskRun 게시 계약에 맞춘 Hub 알림 정리
- Summary: Remove objective-specific attention and deliver interruptions from Work evidence while preserving genuine requests and published revisions.
- Summary (KR): 목표 미달 전용 표시를 제거하고 실제 사용자 요청과 게시 리비전 전달을 유지하면서 Work 근거로 중단을 알린다.

## 2. Work Plan
- Compare Workspace 6867 with Hub 738 and 741 across observation decoding, session state, persistence and delivery.
- Remove retired branches at their owners, preserve incident ordering and publication gates, and update the two affected specifications.
- Exercise native protocol fixtures, focused notification and revision scenarios, compilation and localization.

## 3. Work Summary
- Compared Workspace 6867 (7249db976) with Hub 738 (f926aa52) and 741 (f11af8c8). Runner now projects an active Task suspension as suspended. Its Work producer assigns an interruption_event_id on transition to interrupted. Hub 741 still required a newer observation with explicit null, so a missing field could strand the interruption.
- Removed TaskUserAction, its Rust decoder and attention.task_user_action, RunnerControl.lastTaskAction and getter, activity promotion, taskUserActionRequired, status details and tab labels. Removed the dedicated popup fields, layout, CSS and five exclusive keys from each locale. Replaced the action precedence, malformed signal, pending refresh, restoration and action rendering tests.
- HubWorkNotifications now dispatches directly for confirmed started Work with interrupted outcome and a positive incident newer than the start. Identity still includes tab, attempt, Runner session, observation and incident. Existing legacy interruption, abnormal exit, failure, preparation, termination and operation rules remain. Removed action matching, taskActions, pendingSuspensions, serial reconciliation and the extra fresh read. Restore selects supported fields instead of copying arbitrary saved properties.
- Retained 738's reusable preference and sound fixture and its ordered native event coverage. Retained 741's restoration, replay and Resume protections through the existing per-tab checkpoints and Work ordering. Neither the action-specific claim helper nor delayed classification has an independent consumer. Native conflict reconciliation and publication reconciliation remain separate. Fresh session evidence still owns account setup, authentication, foreground prompts and confirmations. Issue and Subagent requests keep their own scopes.
- RunnerWork still admits the first authoritative nonblank result.published_revision with existing history and duplicate checks. This records delivery of an attempt regardless of product results. No objective inference, text parsing, replacement signal or additional timer. Popup activation, revision copying and URL submission, Finalize, Settle and non-Task completion retain their owners.
- Checked AgentRunnerHub PROJECT_POLICY_INDEX.md and applied runner_information_retrieval_policy.md. Existing specification updated in docs/implementation_specs/hub_preferences.md and runner_terminals.md. IMPLEMENTATION_SPEC_INDEX.md still routes to the same notification and tab owners. The change replaces stale contract prose without moving those routes.

## 4. Validation Evidence
- Windows native protocol checks passed 137/137 with node tools/hub-native.mjs test --test-filter control::tests, including src-tauri/src/desktop_terminal/control_tests.rs covering suspension without an action field, newer account setup overtaking a stale baseline and return to running. Direct Cargo initially lacked a lockfile and then failed Tauri clipboard permission resolution without project features. Removed its generated lockfile and used the Hub staging and feature owner successfully.
- npm run build passed TypeScript and Vite with a large-chunk warning. npm run test:i18n passed 4/4 and checked 1,295 English/Korean keys. git diff --check passed. Localized changes retained LF and matched expected UTF-8 bytes. The scoped source, documentation and test review found no active retired signal, decoder, presentation key or pending suspension reference.
- npm run test:e2e passed 26/26 selected Chromium cases in tests/e2e/work-notifications.spec.mjs and tests/e2e/work-completion-url.spec.mjs. Strengthened interruption replay across reconnect and stale incident rejection, then reran 4/4 related cases successfully. Covered two tabs, repeated Work, Resume, a new incident, checkpoint restoration, authentication, account setup, confirmation, popup and sound preferences, activation, failures, Finalize, Settle, IssueRun, SubagentRun and Direct modes.
- Controlled publication fixtures used distinct revision values with the same authoritative Work shape for ordinary, partial, failed-verification, unavailable-verification and report-only attempts. Each produced Task Published and passed its exact revision to work_completion_url. Repeated publication sounded once. Execution and publication failures with only candidate revisions produced interruption notifications. These checks stop at the fixture transport and do not establish live publication, OS audio or external browser delivery.

## 5. User Verification Message
- An interrupted Task now alerts once without waiting for a separate observation. A real request still uses User Request. Task Published means Runner delivered that attempt, so check the report for unfinished work and verification results. No manual setup is required.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"752","task_workload_id":"ba16738566c740c5bd8baa32cb9ed517"}
<!-- TASK_END_RUNTIME_METADATA_END -->
