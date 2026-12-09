# Session Report

## 1. Task Info
- Task Number: 615
- Task Title: Unify Hub Quick Settings
- Task Title (KR): 허브 빠른 설정 통합
- Summary: Share all seven menus and forward explicit configuration changes through the Runner-owned settings contract.
- Summary (KR): 일곱 메뉴를 공통화하고 명시적인 설정 변경을 러너의 설정 계약으로 전달한다.

## 2. Work Plan
- Consolidate catalog projection, choice identity, and interaction in the shared Quick Settings surface.
- Persist independent Single Entry selections, migrate earlier preferences, and apply the explicit snapshot to the assigned Runner before admission.
- Keep connection identity, ordered configuration delivery, consent, and authoritative receipts in the Runner adapter. Remove unrelated readiness waits.
- Migrate affected tests and specifications. Exercise the shared menus and consecutive work through the isolated Windows Hub and Runner fixtures.

## 3. Work Summary
- Both Quick Settings adapters use one catalog-backed seven-field component. It owns menu choices, exact identities, scoping, deduplication, keyboard interaction, avatars, location controls and selection markers.
- Single Entry persists a single preference snapshot with independent tuning, Target and Direct Root values. Existing explicitly bound Models retain their account identity on read. A legacy implied Model is cleared while its explicit tuning is retained. Submission applies only the captured choices to the assigned Runner before work admission.
- Live setting delivery retains connection identity and serializes dependent plan/apply requests. Explicit edits no longer wait for composer submission, unrelated command receipts or workload state. Runner still owns consent, reservation registration and settlement. The Task 610 SubmissionQueue behavior is exercised by the browser regression.
- The exact AgentRunnerHub Project policy index selected the Runner information retrieval policy. Menu reads reuse the existing installation catalogs without fetching during rendering or Single Entry edits.
- Updated the existing Runner session configuration and Hub preferences specifications and the native probe instructions. The existing specification index routes to both owners.

## 4. Validation Evidence
- The frontend build and English/Korean catalog checks passed. The focused browser checks passed 46 cases for shared menus and submission behavior and 46 cases for configuration receipts, catalogs and preferences. The strengthened parity case also passed with two Codex accounts advertising the same Model.
- The isolated Windows TaskRun and Pure Direct probe passed. Runner accepted Reasoning request 17 before the first execution, 50 between executions, 64 during the second and 114 after it. Reasoning and Fast picked during the first execution applied in order while its execution settings stayed frozen. The Fast selection followed the Reasoning selection by 44 ms while the first request was still processing.
- Runner registered, replaced and cancelled Run Mode reservations on requests 29, 32 and 35. Its final Issue Run reservation settled successfully. In the second execution, Runner declined consent once and accepted it on retry. The confirmed reservation settled successfully without changing the frozen Direct context.
- Runner registered the Target reservation and later reported `CONFIG_CONFIRMATION_REQUIRED` at settlement. The Hub displayed that failure and kept the effective Target. This matches the Runner-owned consent issue observed in Task 610. [Windows TaskRun and Pure Direct evidence](../temp/native-probe/04a1c158-11c5-42d9-9656-becd192bc506/task-settings-reservation/evidence.json)
- The Windows fresh Single Entry fixture reached the assigned TaskRun. Runner's own timeline recorded `runtime_visible_report_header_invalid` after its child Turn, and the probe could not confirm successful settlement. The disposable install also rewrote its Runner settings file, which failed the fixture's byte-preservation assertion. The outer containment check verified the live installation's protected settings stayed unchanged. [Fresh Single Entry probe](../temp/native-probe/3625cc70-7ba8-42c8-8321-bb427db8b21b/single-entry-settings-fresh/evidence.json) [Runner settlement diagnostic](../temp/task-615/fresh-runner-settlement.json)
- The Windows Provider probe first confirmed Model apply receipt 15. The active-work Provider request reached Runner and returned `CONFIG_CONFIRMATION_REQUIRED`. The Hub offered the structured continuation, but the probe could not observe a selectable Claude choice in that interaction. Provider settlement and the dependent Account mutation remain unverified on Windows. The focused browser cases cover Provider and Account reservation receipts and settlement with a fixture. [Windows Provider probe](../temp/native-probe/8d857c11-151b-4664-a3f0-523a1261e259/provider-reservation/evidence.json)
- The Windows promoted Direct Runner applied the Single Entry settings on receipt 11 before work request 15. Runner observed start event 3, succeeded and returned to `INTERACTIVE_READY` with execution released. The probe still failed its final byte-preservation assertion because the disposable Runner rewrote the `interactive` section of its settings. The outer containment check verified the live installation, and the fixture released its resources. [Promotion receipts](../temp/task-615/native-promotion.log) [Promotion probe outcome](../temp/native-probe/c5327473-1f5e-4064-893d-f6f6541a3e85/single-entry-settings-promotion/evidence.json)
- The adjacent attachment preview check failed at the same object-URL revocation assertion on the changed tree and the original revision. The focused Single Entry composer viewport check passed.

## 5. User Verification Message
- In Single Entry, choose Reasoning or Fast before selecting a Provider, Account or Model. Those other slots remain unset until explicitly configured. Change Run Mode after saving a Target and Direct Root to see both choices retained.
- In a connected Runner tab, settings take effect according to Runner's receipt. During work, next-execution and reservation markers show when the running execution keeps its effective settings. A Target reservation that fails with `CONFIG_CONFIRMATION_REQUIRED` remains a Runner settlement issue.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"615","task_workload_id":"6661ded2ef314c22ae96cc60a3f79353"}
<!-- TASK_END_RUNTIME_METADATA_END -->
