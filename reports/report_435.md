# Session Report

## 1. Task Info
- Task Number: 435
- Task Title: Restore managed Tauri launcher ownership
- Task Title (KR): Tauri 관리 런처 소유권 복구
- Summary: Trace the AgentRunnerHub Apply failure and move Windows tray termination guidance into project-owned documentation while restoring the receipt-backed launchers.
- Summary (KR): AgentRunnerHub 적용 실패 원인을 확인하고, Windows 트레이 종료 안내를 프로젝트 문서로 옮기며 설치 영수증에 근거해 관리 런처를 복구한다.

## 2. Work Plan
- Compare the registered checkout and Task worktree against the applied Tauri receipts, retained Apply diagnostics and original installation revision.
- Restore only proven launcher differences in the Task worktree and retain the Hub lifecycle guidance in its existing project-owned documentation.
- Verify exact receipt hashes and use focused isolated native evidence for the tray lifecycle. Record the handoff for the subsequent Runner Review/Apply.

## 3. Work Summary
- The registered AgentRunnerHub Settings Apply (sequence 69, request `21b2788cf84541599f7cfc55e80d9b7f`) failed at `project_settings_side_effect` in `composition:apply`. Runner reported `WEB_APP_TAURI_CONFLICT` from `reconcile_tauri` for `.project-config/managed/web-app-tauri/dev.mjs` with `managed file was customized`. The Tauri handler compares prior receipt hashes with raw installed bytes before publishing changed files. Its sorted scan encountered `dev.mjs` before the separate mismatch in `launch.mjs`.
- The original installation revision `502905f` introduced both files with the applied `WebApp.Tauri2` exclusive-path receipts and `tauri_sha256` proofs. Revision `c6f9454` added Hub tray termination hints and inferred tray behavior from `desktop-terminal`. The differences were content changes. Both revisions have LF and no BOM in these files.
- Restored the exact receipt-backed contents through localized edits in the authorized Task worktree. The component manifest, dependency and script settings, Windows tray source, Exit confirmation and shutdown code remain byte-identical to the Task baseline. The registered checkout was used as read-only evidence.
- Updated the existing Windows tray section in `docs/implementation_specs/runner_terminals.md`. It now gives the Hub-specific shutdown procedure for development and the root Tauri launcher. The project policy index was checked and no project leaf applied. The existing implementation-specification index already routes to the updated section and its lifecycle sources and checks.
- The shared launcher still owns its generic stop wording. In particular, `dev.mjs` displays its close-to-stop hint and `launch.mjs` supplies that hint to the root launcher's failure guidance. If the Workspace integration is to show accurate guidance inline, both paths need an explicit application-owned, platform-specific termination hint (or close-behavior value with the corresponding guidance) and generic defaults that do not assume close exits a custom backend. The hint must be independent of Desktop Terminal and must leave signal handling, build leases and cleanup under the launcher. The normal root stage presenter would also need to render the hint for a successful launch.

## 4. Validation Evidence
- Read-only replay of the Runner Tauri ownership check used the registered checkout and the Task candidate with the current local resource inputs. Of 19 exclusive file receipts and the `package.json` script receipt, only the two launchers diverged in the registered checkout. Both mismatches and both update conflicts cleared in the Task candidate. No additional Tauri resource, backend-admission or script conflict was found in this check.
- `dev.mjs` [registered SHA-256] `42ed4f53de2aced617003e36db1732171b2a4d6a8c12cbc1795bc57dbba60928`, [installation proof and corrected SHA-256] `79dcdedc6b9b87463b950123fca8f5005a7a6ab2a5082218e5d33539dc0a6314`.
- `launch.mjs` [registered SHA-256] `85df857a3a9e78acea6dad88e24c8160a6508eda992daded34462cd3bda2e685`, [installation proof and corrected SHA-256] `b1678ba0068b37727014e17364d0849f4380e07b323ec29b09fa6c90d9fa519d`.
- Both corrected files are byte-identical to the installation blobs. Node syntax checks passed, the development entry's `--inspect` reported ready for Windows x64 after isolated prerequisite preparation, and the root target list reported Tauri 2 available. Documentation retained its encoding, LF and all bytes outside the added paragraph.
- The focused Node lifecycle check passed for explicit Exit before process settlement at restart and teardown. In the headless `runners.spec.mjs --grep 'tray exit'` run, two cases passed and three stopped before the `destroy` assertion. The error context shows `Unexpected native fixture command: workload_management_settle`. The unchanged production exit path settles both management windows, while the unchanged browser bridge handles only `project_management_settle` in this fixture. This fixture failure is outside the launcher ownership delta.
- The first Windows native probe built the current Hub and exercised its own isolated WebView. Close-to-tray timed out at the visibility assertion. The probe's WebView Exit request then settled the owned process with exit code 0 and released its listener and profile without forced termination or activation. Evidence is in `temp/native-probe/702d9146-6273-4e3f-8c1a-cda6ffd5add3/tray-close-and-exit/evidence.json`.
- The second Windows probe captured `Could not hide the Hub to the tray: The Hub window is still visible` from the existing native close handler. Its Exit request also settled normally and released the owned resources. Both probes stage and start Hub directly through the existing native fixture, independently of the edited launcher entry points. Close-to-tray success is unverified on this host. The remaining Hub issue is the visibility check after the native hide request in `src-tauri/src/hub_window.rs`; it is separate from the receipt conflict. Evidence is in `temp/native-probe/42bba20c-a0ce-4d5d-86f6-a6b0797f6512/tray-close-diagnostic/evidence.json`.

## 5. User Verification Message
- The corrected Task worktree is ready for the subsequent canonical Runner Review/Apply. That integration must verify the registered checkout after receiving the Project changes and record the settled Apply outcome. The isolated close-to-tray failure remains open as a separate Hub runtime issue.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"435","task_workload_id":"da4ee95a7a444b3f9b570744bb4423d5"}
<!-- TASK_END_RUNTIME_METADATA_END -->
