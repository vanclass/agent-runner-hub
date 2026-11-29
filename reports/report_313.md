# Session Report

## 1. Task Info
- Task Number: 313
- Task Title: Verify Runner-tab Claude Direct Run settlement
- Task Title (KR): Runner 탭 Claude Direct Run 완료 검증
- Summary: Verify configured Claude settings and confirm Work and composer settlement in the Runner tab after task 312.
- Summary (KR): 작업 312에 이어 Claude 설정을 확인하고 Runner 탭의 Work 완료와 작성창 상태를 검증한다.

## 2. Work Plan
- Check the saved Direct Root and startup mode against the installed Runner baseline. Reuse the readable folder and its saved preference.
- Use authenticated session configuration inspection after Quick Settings application to check the requested settings before submission. Retain the mounted WorkAttempt checks and capture terminal and composer values.
- Run focused helper tests and the Runner-tab native case with the new instruction marker. Allow one submission and record the resulting IDs, settlement, and preservation checks.

## 3. Work Summary
- Verified at startup that the installed Runner's saved `D:/Codex/agent-workspace/temp/direct-root` exists and is readable after task 312 cleanup. Reused revision 98 and the `task-run` startup default.
- Updated `tests/native/webdriver/provider-switch.mjs` to compare all requested settings with authenticated `session_config.inspect` `current` values after Quick Settings application and before drafting or submitting. Configured service tier comes from `current.service_tier`. The probe retains the original WorkAttempt correlation and now records terminal, execution and composer values. Production Hub source required no changes.
- Checked the AgentRunnerHub `PROJECT_POLICY_INDEX.md` and applied its Runner information retrieval policy. No specification impact. `docs/implementation_specs/native_automation.md` already distinguishes current configuration from effective selection. The probe and `tests/native/wg3.test.mjs` carry the focused checks.

## 4. Validation Evidence
- Three focused Node tests passed, covering configured settings with unverified effective speed, rejection of mismatches in each of the six requested fields, the existing Quick Settings account check, and inspection failure handling.
- Ran `npm run test:native:probe -- --case provider-work-runner --runner-root D:/Codex/agent-workspace` once. Frontend build, Windows native build, native library check and the selected case passed. The Hub process stopped and its listener was released. Single Entry and the combined case were outside this validation run.
- Quick Settings and authenticated inspection agreed on the Claude account. Completed inspection request `19` verified model `opus`, reasoning effort `xhigh`, configured service tier `default`, Run Mode `direct-run`, and root `D:/Codex/agent-workspace/temp/direct-root` before submission.
- The probe observed exactly one admitted Work attempt carrying `VERIFIED_RUNNER_312_FINAL` on Runner session `0`, generation `1`, with accepted request `23` and `started_event_id` `3`. Work ID `direct_turn:d385764002444e15b76ef0f6b83a0cbe` and Execution ID `d385764002444e15b76ef0f6b83a0cbe` remained stable. The task 312 request was not replayed.
- Hub Work returned `terminal: true`, `state: succeeded`, and `outcome: succeeded`. Execution ownership settled to `INTERACTIVE_READY` with `owned_execution_alive: false` and an empty `workflow_kind`. The originating composer settled with `value: ""`, `disabled: false`, `readOnly: false`, and the mounted Runner had `submitting: false` and one Work attempt.
- Retained Runner session `1` kept its settings and received zero submissions. The saved Direct Root preference matched byte-for-byte during preflight, before submission and after Work. It remained at revision `98` with SHA-256 `4d8addef3774d53f3d6cc35068f61ab9f11232467a711934c727b57bdc71d2a8` after native teardown. The directory was still readable. The installed `config.json`, `runner-settings.json` and `runner-preferences.json` hashes matched their pre-run values, and the startup default remained `task-run`.
- Native evidence was recorded in `temp/native-probe/cb714a91-7684-479f-a92e-d852b034ea79/provider-work-runner/evidence.json`, SHA-256 `8b445e333167d42f3bf8da58a7930479e2cba1071182e631bf34d9964e2cfeb3`.

## 5. User Verification Message
- Runner-tab Claude Direct Run acceptance passed. The authenticated settings matched before the single Work submission, which succeeded and released execution ownership. The composer cleared and was editable, and the persistent Direct Root remained readable with its saved preference intact.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"313","task_workload_id":"cc8ad2dde6744a20bef2e6513f423672"}
<!-- TASK_END_RUNTIME_METADATA_END -->
