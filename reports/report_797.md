# Session Report

## 1. Task Info
- Task Number: 797
- Task Title: Configure host Unity validation capacity in Hub Settings
- Task Title (KR): Hub 설정에서 호스트 Unity 검증 동시 실행 수 조정
- Summary: Expose the managed Unity pool limit in the existing numeric dialog and persist it through the Windows host configuration.
- Summary (KR): 기존 숫자 입력 창에서 관리형 Unity 검증 동시 실행 수를 조정하고 Windows 호스트 설정에 저장합니다.

## 2. Work Plan
- Trace Hub Settings and the deployed pool reader. Reuse the dialog with localized draft and error handling, add a restricted native read and atomic save, update the relevant specifications and exercise isolated UI, persistence and admission cases.

## 3. Work Summary
- Added Settings → Unity Sandbox Count (Unity 샌드박스 수) after External Runner Count on verified Windows desktop installations. Updated the Hub preferences specification and index. Checked the AgentRunnerHub project policy index and applied runner_information_retrieval_policy.md.
- The menu needs the current host value. The editor refreshes on entry because another participant can change the file while Settings is open. It joins an outstanding read, holds an editable draft only for the current dialog, and waits for confirmed Apply. Cancel, Escape and outside dismissal discard edits. No polling or startup work was added.
- The verified main window has two fixed native commands. The sole authority is ProgramData (SHGetFolderPathW, CSIDL_COMMON_APPDATA) under UnityTestPerformance/local/pool.json. Missing configuration means one. Invalid files, legacy profiles, access failures and storage errors do not become defaults. Writes flush a temporary sibling, replace the destination or create without clobbering and check the result. No elevation or permission changes.
- Decimal strings in the numeric editor and IPC avoid JavaScript rounding. Only a positive integer is published as sandbox_count, subject to the deployed Python decoder’s 4,300-digit conversion limit. The setting has no hardware cap or Hub preference copy.
- The deployed Unity Test & Performance admission.py checks the count at FIFO admission. Eligible waiters can use extra slots on demand. Lowering capacity leaves active allocations running and compatible Library caches reusable. Idle caches and independently launched Editors do not consume slots. The existing Runner owns serialization and settlement across Projects and installations.
- No Runner or managed Tool edits, tab allocation changes or new scheduler. The native adapter reads the existing installation verification flag independently of the External Work Manager count. Scheduling, FIFO, lifecycle, progress reports, Yield, ownership, shutdown and cleanup paths remain outside this change.

## 4. Validation Evidence
- UI — npm run build passed after correcting button query typing. Vite warned about chunk size. Chromium with the simulated desktop bridge passed 68/68 in preferences.spec.mjs and unity-sandbox-count.spec.mjs, then 3/3 in the latter with a new delayed-confirmation case. Covered both languages, first use, reload, external changes, invalid drafts, focus, arrows, Tab, Enter, Escape, outside dismissal, Cancel, save denial, retry, no duplicate submission and independent External Runner Count. The initial run had 59 passes and nine failures. Scoped the new alert assertion to the dialog and aligned eight stale Settings expectations with existing notification sound defaults. No preference format change.
- Persistence — direct locked Cargo invocation lacked the staged lockfile. The supported node tools/hub-native.mjs test --test-filter unity_pool invocation passed frontend and native compilation and three Windows tests. The restart helper is ignored in discovery and explicitly run as a fresh child by the passing parent. Verified known-folder availability and isolated missing default, exact JSON output, process reload, external edits, digit precision, malformed and incompatible files, legacy conflict, absent storage, failed locked writes, retry and concurrent open-reader replacement. The same binary passed ten existing external work and installation-location tests. Two opt-in installed Runner tests remained ignored.
- Controlled concurrency — the deployed admission.pool_root() resolved C:\ProgramData\UnityTestPerformance\local. Used only disposable roots for allocation and configuration. Three Runner SandboxTests passed for per-claim capacity, persistent slots and uncertain ownership. A separate live Pool.acquire exercise held one allocation and raised the count during a second request’s wait. The same request entered at two. Reducing to one retained both, blocked a third with two and then one active, and allowed later admission once clear. Same installation, exclusive and reserved identity conflicts serialized. Another 2 → 1 → 2 fixture reused both original Library/ArtifactDB files. The admission path counts slot assignments only, so independent Editors have no occupancy contribution. No throughput claim.
- Limits — no live Unity concurrency, user Editor interaction, production host file writes, actual permission changes, packaged Hub restart or installed end-to-end test. A real ProgramData write requires existing access. Permission messaging used controlled rejection. Live progress, Yield, Editor shutdown and cleanup were reviewed for unchanged boundaries, not exercised. No user settings, live queues or caches were changed.
- npm run test:i18n failed on unused lifecycle.observationDiagnostic and runtime.control.compatibility. An in-memory HEAD comparison returned exactly the same two diagnostics. No unrelated catalog cleanup. Git whitespace, LF, UTF-8 without BOM and specification links checked. Reviewed Hub menu, storage and Runner admission ownership against the updated specification.

## 5. User Verification Message
- On Windows with a verified Runner, open Settings → Unity Sandbox Count next to External Runner Count. Cancel leaves the host unchanged. Apply changes the host-wide limit for subsequent admission checks. Active validations finish and compatible Libraries remain available. The isolated checks did not launch Unity or write to the live host configuration.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"797","task_workload_id":"e79d9fb3aac84ef6ba10b5c89427b61e"}
<!-- TASK_END_RUNTIME_METADATA_END -->
