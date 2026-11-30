# Session Report

## 1. Task Info
- Task Number: 314
- Task Title: Verify Claude Direct Run through Single Entry
- Task Title (KR): 단일 진입에서 Claude 직접 실행 검증
- Summary: Run the existing native provider-work case to verify Single Entry allocation, Claude Direct Run completion, and composer settlement.
- Summary (KR): 기존 네이티브 검증으로 단일 진입의 Runner 할당, Claude 직접 실행 완료 및 입력창 복구를 확인한다.

## 2. Work Plan
- Inspect the existing native case and identify the installed Runner, configured Claude account, and persistent Direct Root.
- Verify the saved Root and use the supported selection flow if restoration is needed. Preserve the startup Run Mode and unrelated settings.
- Run only the Single Entry case with the requested independent instruction. Retain allocated Runner configuration, Work and Execution identities, terminal outcome, ownership release, and composer evidence before teardown.
- Correct demonstrated probe defects within scope. Reconcile an admitted or outcome-unknown submission through its existing identities without submitting it again.

## 3. Work Summary
- Updated only `tests/native/webdriver/provider-switch.mjs`. Single Entry verifies the staged Provider in Quick Settings and uses authenticated configuration from the Runner that receives Work. The case submits the new `VERIFIED_SINGLE_ENTRY_FINAL` instruction once and records admission, terminal state, and composer settlement before native teardown.
- Reused the existing installed Runner, configured Claude test account, and saved `D:/Codex/agent-workspace/temp/direct-root`. The saved path already matched, so no `/run-mode` restoration was needed.
- The first launch stopped at module loading because the worktree lacked WebdriverIO. Installed the locked dependencies with `npm ci`, then ran the selected case to completion. No Work was sent by the first launch.
- Applied the AgentRunnerHub project index and its Runner information retrieval policy. The probe uses the existing authenticated receipt path. No production behavior or specification changed.

## 4. Validation Evidence
- `npm run test:native:probe -- --case provider-work-single-entry --runner-root D:/Codex/agent-workspace` passed. The frontend build, Windows native build, and ordinary native library check passed. The isolated Hub stopped normally, released its listener, and released fixture resources. The Runner-tab case and unrelated suites were outside this run.
- Single Entry allocated Runner session `0`, generation `1`. Authenticated `session_config.inspect` request `19` on that destination matched the Claude test account, model `opus`, reasoning `xhigh`, configured service tier `default`, Run Mode `direct-run`, and the agreed Direct Root.
- Request `18` was accepted. The destination recorded exactly one Work attempt and one admitted submission with `started_event_id` `3`. Work ID `direct_turn:2300678c899a4846aa7ed355756a67b3` and Execution ID `2300678c899a4846aa7ed355756a67b3` matched from admission through completion. The probe submitted `Reply with exactly VERIFIED_SINGLE_ENTRY_FINAL. Use no tools and modify nothing.` once.
- Hub observed `terminal: true`, `state: succeeded`, and `outcome: succeeded`. Execution returned to `INTERACTIVE_READY` with `owned_execution_alive: false` and an empty `workflow_kind`. The originating Single Entry composer had an empty value and was editable (`disabled: false`, `readOnly: false`).
- Unrelated Runner session `1` kept its settings and received zero submissions. The Direct Root remained readable and its preference remained byte-identical at revision `98` during validation and after teardown. Installed `config.json`, `runner-settings.json`, and `runner-preferences.json` hashes also matched their pre-run values. The startup default remained `task-run`.
- Pre-teardown acceptance records are in `temp/native-probe/task-314-single-entry.log` (SHA-256 `becdccf69e746fbc3fa30ac8d47076a7eb700cc6d81058fc4c78667487a669c7`). The case record is `temp/native-probe/e90cc44e-c76c-4c66-8531-76c2d678dbd1/provider-work-single-entry/evidence.json` (SHA-256 `375b5c1e11ce53e31f8135705a9c3caa0096b1357a79c7281ffb3f76ba52b818`).

## 5. User Verification Message
- Claude Direct Run acceptance through Single Entry passed. The allocated Runner applied the selected settings, completed the single submission successfully, and released execution ownership. The composer cleared and was editable again. The Direct Root preference, startup default, and unrelated Runner settings were preserved.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"314","task_workload_id":"099ea64ede1c41a5982290f0b467a1a8"}
<!-- TASK_END_RUNTIME_METADATA_END -->
