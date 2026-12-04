# Session Report

## 1. Task Info
- Task Number: 433
- Task Title: Reconcile Recent Workload export after Runner replacement
- Task Title (KR): Runner 교체 후 최근 작업 내보내기 상태 확인
- Summary: Reconcile suspended Work against the replacement Runner's authenticated lifecycle and preserve its original export selector.
- Summary (KR): 교체된 Runner의 인증된 수명 주기 정보로 중단된 작업의 상태를 확인하고 기존 내보내기 선택자를 유지합니다.

## 2. Work Plan
- Expose a read-only lifecycle projection from the existing connected recovery owner.
- Reconcile Recent Work against its exact identity and frozen Target across connection changes.
- Update the Runner terminal specification and run focused renderer checks and an installed Task Run replacement probe.

## 3. Work Summary
- RunnerRecovery now exposes an immutable connected lifecycle projection alongside the existing recovery record. It uses the authenticated current response and change event, and clears the projection when verification is lost or the connection changes.
- Recent Work clears suspended export eligibility at replacement. It restores eligibility when fresh evidence proves the exact retained Work is suspended or terminal. Direct matches the source execution and original session. Task matches the Workload ID, Task Number, repository namespace, and original Target. Issue matches the Issue Run ID and immutable creation identity.
- Confirmed Work outcomes, new starts, and stable-tab ownership continue through the existing Work observation path. Updated the Recent Workload export specification and added the installed Task Run restart case to the native probe.
- Applied the Runner Information Retrieval Policy from the AgentRunnerHub Project policy index and reused the existing recovery acquisition and delivery paths.

## 4. Validation Evidence
- TypeScript compilation passed. Five focused Chromium cases passed for lifecycle projection, connection freshness, exact Direct and Issue identity, Task Target retention, replacement eligibility, new Work ordering, and Subagent continuation. Two additional Chromium checks passed for restart adoption and preservation of existing recovery request counts.
- The Windows `task-restart-recent-export` probe built the Hub, opened the installed Runner, and reached authenticated configuration planning. The prior disposable Project `HubRecentExport432` is detached and its source is unavailable. The installed Runner returned `CONFIG_TARGET_INVALID` before Task Run submission. The native harness confirmed process and listener cleanup. Evidence is in `temp/native-probe/9532df68-c271-4413-a280-0f95bd5cdc83/task-restart-recent-export/evidence.json`.
- Actual Task Run replacement lifecycle, resume, and renewed suspension remain unverified. The installed-run case requires an active registered disposable Project. The available historical probe Projects are detached.
- Reused the prior accepted evidence for unchanged ZIP generation, collision handling, completion notification placement, and Explorer selection. This change affects Recent Work eligibility and leaves the export operation itself intact.

## 5. User Verification Message
- Recent Workload export now waits for exact lifecycle evidence after Runner replacement. The renderer checks verify that resuming hides the action and a later suspension restores the original selector. Live Windows verification stopped at disposable Task Run Target admission.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"433","task_workload_id":"2784cd2864fc47d2b34a349e14da24d2"}
<!-- TASK_END_RUNTIME_METADATA_END -->
