# Session Report

## 1. Task Info
- Task Number: 672
- Task Title: Keep Runner Latest preferences separate from execution settings in Hub
- Task Title (KR): Hub에서 Runner 최신 모델 설정과 실행 값 분리
- Summary: Carry Provider-qualified Latest and requested reasoning through shared settings, persistence and assignment. Show Runner execution values and support the revised Provider menus.
- Summary (KR): 공통 설정, 저장 및 할당 과정에서 공급자별 최신 모델 선택과 요청한 추론 수준을 유지하고 실행 값과 개편된 공급자 메뉴를 표시합니다.

## 2. Work Plan
- Trace installed contracts through native and frontend boundaries, retained catalogs and preference owners.
- Extend shared Quick Settings, reservation handling, restoration and assignment checks. Exercise Runner-owned navigation in Hub.
- Add focused native and browser coverage, check the installed integration, update specifications and operator guidance, and record evidence and limits.

## 3. Work Summary
- Extended the native session_config, features and control adapters and the matching TypeScript contracts. The latest_model_selection capability gates Latest. Both model inventories retain agent_id, effective_id, default_reasoning_effort, reasoning_efforts and service_tiers. Plan and apply use the same desired model, qualified to the active or reserved Provider for Latest. Fixed IDs, partial reasoning edits, cancellation and Fast retain their individual request shapes.
- Runner owns validation, fallback and execution. current.model and resolved.model contain configured intent. effective_model is a nullable concrete plan preview. The authenticated selection.model_selection supplies qualified intent. runnerConfigDefaults.ts separates that pair from next_execution.model and selection.next_model / next_reasoning_effort. Older sessions without intent support retain their existing observation path.
- Shared QuickSettings marks configured Latest ahead of fixed models and displays selection.model and selection.reasoning_effort in Runner buttons. Next hints compare concrete pairs. Pending fields keep their reservation markers until settlement. HubSelections stores confirmed requests per Provider. Restore admits Runner's next_execution application mode and leaves reservations to their own owner.
- Single Entry stores modelProvider, model, reasoning and tier in its existing execution preferences. It reuses RunnerOptionCatalogs after exit. Assignment checks the authenticated configured values before delivery. Storing a second resolved preference or computing fallback in Hub would give stale execution data authority over later requests. No extra catalog path or resolver was added.
- Provider pages and settings writes remain with Runner. Hub's generic interaction controls forward the current prompt's choices and actions. Updated native consumers to expand Provider Selection and to distinguish menu selection, execution, and settlement. Added installed probes for the navigation and Latest flows.
- Existing specifications updated under docs/implementation_specs in runner_session_config.md and runner_terminals.md. Their IMPLEMENTATION_SPEC_INDEX.md routes still reach the same configuration and terminal owners. Updated tools/native-probe/README.md for the two explicit cases. Applied AgentRunnerHub/PROJECT_POLICY_INDEX.md and runner_information_retrieval_policy.md.

## 4. Validation Evidence
- Browser with synthetic Runner transport — 78 passed across quick-settings-config, quick-settings-startup, quick-settings-layout, quick-settings-interactions, session-config and session-config-delivery. All 50 single-entry-work cases passed separately. The initial combined batch timed out at 120 seconds after 96 passes. Reruns used smaller groups and explicit suite timeouts. Corrected test expectations for the visible Next hint, active tab, standby Provider affinity and initially absent preferences.
- Observed Latest/max preserved with fixture-concrete/low on the buttons, Latest selected, separate Fast and reasoning edits, fixed selection, qualified Codex and Claude preferences, and saved tab reload. The reservation fixture returned registered, replaced, cancelled and registered. The pending marker cleared on completion, and the committed observation saved Latest/max. The active execution remained visible while another concrete pair was next.
- Single Entry selected Latest and max after the inventory source exited, reopened the saved choice and delivered to the promoted standby. A fresh assignment also started with a concrete low fallback. Replacing the observed configured intent with that fixed pair blocked delivery. Malformed preview, next settings and mismatched catalog qualification were rejected.
- Native — node tools/hub-native.mjs test --test-filter session_config_tests passed 21 tests. The managed frontend build passed. node --test tests/native/wg3.test.mjs passed 12 tests after bringing its visible-session fixture up to date with the existing attachment lock and dispatch evidence fields. git diff --check passed. Checked affected headings and owner links independently of behavioral tests.
- Installed Windows Hub — background WebDriver cases provider-navigation and latest-settings passed against the installed Runner in invocation bb62a574-8ee0-49bb-af37-3bcc653fb43b. Latest/xhigh on Codex displayed gpt-6.3-astra/xhigh. The Model menu selected Latest. The supported /provider path exposed Version management, expanded Codex, Claude, None and Default provider settings, visited the default page and returned. Hub xterm showed Reasoning Grades and Subagents. Back restored focus to “> 3. 추론 설정”. The first command completed CANCELLED. Subsequent session selections committed None and restored Codex with matching model intent.
- No shared startup default or reasoning mapping was changed. Persistent Runner settings writes, actual Provider inference, live Claude behavior, live max-to-low fallback, live workload reservations and assignment, foreground OS focus, packaged builds and macOS were not verified. The browser and native fixture outcomes above are scoped to those transports.

## 5. User Verification Message
- Open Model on a supported Runner tab. Latest should be checked when configured while the buttons show Runner's concrete pair. Check the next and reserved hints separately during work. Single Entry should reopen with the requested model and reasoning. In /provider, expand Provider Selection or open Reasoning Settings and use Back to return to the same row.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"672","task_workload_id":"e72c03fdf17f4513b5942bef560900b9"}
<!-- TASK_END_RUNTIME_METADATA_END -->
