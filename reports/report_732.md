# Session Report

## 1. Task Info
- Task Number: 732
- Task Title: Resolve detached Settlement candidates by Task and Target
- Task Title (KR): 작업과 대상별로 분리된 정산 후보 조회
- Summary: Bound Runner-tab Settlement preparation and assess Windows latency and incident handling.
- Summary (KR): Runner 탭에서 정산 후보 조회 범위를 좁히고 Windows 지연 시간과 사건 처리 동작을 확인한다.

## 2. Work Plan
- Verify the installed resolution request and follow the Hub's detached record through selection and delivery.
- Switch the shared lookup and prefetch to exact resolution while preserving matching, reuse, explicit fallback and full management discovery.
- Exercise the affected flows and measure safe Windows operations. Separate native observations from fixtures and document any gaps by phase and owner.

## 3. Work Summary
- Switched the shared detached lookup in src/hub/workloadManagement.ts and the main-window allowlist in src-tauri/src/workload_management/requests.rs to workload.actions.resolve. The in-flight key now includes the Task, Target, installation and authenticated connection. Runner-tab prefetch and restored records share this path. Workload Management still discovers lists.
- The detached reference and original Target supply the selector. Runner requires its full five-field workload identity. Portable Project names, reserved or encoded names and Workspace use Runner's storage convention. Shared the Project digest with src/hub/RecentRunnerWork.ts. A repository namespace alone can differ from the folder. A preliminary inventory would add a scope-wide read.
- Kept matching, in-memory reuse, explicit selection, stale invalidation and receipt handling with their existing owners. Hub sends the original Runner delivery fields. No Runner, security, notification, retry or persistence changes. No further Hub latency change was justified.
- Checked AgentRunnerHub PROJECT_POLICY_INDEX.md and applied runner_information_retrieval_policy.md. Updated the existing docs/implementation_specs/runner_terminals.md through IMPLEMENTATION_SPEC_INDEX.md for bounded lookup and the native filter. Checked the Runner tab work controls and Selected actions routes against the source and tests. workload_management.md still describes full list discovery correctly.
- Extended tests/e2e/runner-tab-menu.spec.mjs and Windows timing observations in tests/native/webdriver/task-cross-project-export.mjs and mounted-runner.mjs. The first native run reached successful delivery and cleanup but failed its obsolete terminal wording check. Updated it to Runner's localized SettlementHistory.finish success row and reran with fresh fixtures.

## 4. Validation Evidence
### Windows measurements

- Installed Runner, read-only managed Python dispatch. WorkloadManagement.resolve_actions checks the exact identity and passes its Task number to WorkloadActionDiscovery.settle. The typed handler separately discovers that Task and checks equality of the complete selection. No historical Task was submitted.
- Project AgentRunnerHub, task-run, settle, same process. Import and construction 1.5115 s. Full discovery 9.3239 s and 9.0206 s, both complete with 10 rows, 7 eligible. Earlier 142.176 s and 208.205 s samples had 11 rows. Scope is comparable but contents and host load differ, so no causal speedup is assigned. Task 714 resolution after discovery took 0.4488 s and 0.4574 s. Each returned one complete match with identical delivery. Fresh process without prior discovery took 1.9109 s to construct and 1.5117 s to resolve. These exclude Hub and IPC.
- Native Windows Tauri WebView, task-tab-finalize-settle, disposable Runner from local source, fixture account, two paused Tasks with equal numbers, local file Git and no Telegram credentials. Nonactivating DOM click, performance.now offsets in ms. Evidence under temp/native-probe/9e19cba8-b648-4f6c-93ec-f1474f864fc2/task-tab-finalize-settle/evidence.json. Resources released.
  - Hub started prefetch at −354.0. Click at 0, preparation visible in the WebView layout at +9.2. Complete candidate response at +647.4, including 1001.4 ms total lookup with worker and transport. No full discovery. Hub submitted at +648.5, 1.1 ms after the response.
  - Native sending at +662.2, Runner queued acknowledgement at +682.0, first observed running activity at +716.5. Submission to acknowledgement took 33.5 ms including IPC and admission. No separate wire or server admission clock.
  - Authoritative success at +17182.2. Observed running to completion took 16465.7 ms. This includes Runner validation, execution and receipt delivery, with no independent internal phase timestamps. This interval dominated. Exact worktree removed, other preserved, detached action retired, draft retained and completion rendered. Finalize opened and cancelled on the original tab before detach.

### WG2 Windows observations

- Native Hub and disposable Runner through nativeSuite, invocation ac3dc28f-85bd-48c5-aa71-2aa86818a2fb. Resolved an exact paused Task on one connection. Another tab recovered that Task. Submitted the original unchanged selection once through runner_feature and verified the echoed selection and TASK_SETTLEMENT_SELECTION_UNAVAILABLE rejection. This exercised native delivery, separate from renderer invalidation tests. The independent cancellation case in that invocation failed to open a selector through the composer. Both fixtures released their resources.
- Windows task-recovery-toast, invocation 9727ba3a-c7a4-40c6-9c7f-a86898483050, passed with scripted capacity exhaustion, provider and local publication. The same suspended workload survived Hub restart and resumed on capacity renewal. One visible Task Published card, one live success, one duplicate recognized, one playback and one matching published revision at clipboard IPC. Clipboard writing was intercepted. Resources released.
- Native manual post-start interruption and explicit Resume, repeat interruption identity, and the original command/observation timeout combination remain unverified. The Runner provider and Windows fixture owners need a usable isolated provider session and a Task held past the receipt deadline. The disposable profile has no provider login. The scripted recovery case uses automatic renewal. No credentials were copied or live publication attempted.
- Native late Settlement receipt and its notification deduplication remain unverified. The real action completed inside the 65 s native deadline. Hub Local Control and the Runner fixture owner need a delayed authoritative receipt on the same connection. No deadlines were changed. Revision transfer for a late Settlement specifically remains unverified for that reason.

- Native cancellation follow-up passed in 4d159cc1-0239-4838-a2c8-67986de2c930. Used a registered disposable Project, the supported runner_command interface for /settle, authoritative foreground attention and Escape on two Windows tabs. Each task_operation returned cancelled. User Request cards progressed from Runner 1 alone to both tabs, back to Runner 1, then none. No cancellation outcome card replaced them. The first attempt had waited only for a specific response textarea. Its absence did not establish missing Runner interaction.
- Limits for Hub notification and interaction owners. This confirms ordinary selector cancellation, request retirement and independent incidents across tabs. Cancellation during typed direct delivery remains unverified because that action finished without a cancellable prompt. The isolated native probe did not put a second same-tab incident behind a reserved notification action. Same-tab reservation retirement, duplicate warnings under the original delayed commands, and exact counts for cancellation of Finalize need those specific overlapping incidents or prompts. The simulated cases are narrower evidence.
- Probe owners reported resources released. The host policy blocked recursive deletion of the isolated Runner staging directory before execution. Verified that temp/732/project-fixture remains ignored and outside the patch. No settings were changed to override the block.

### Focused and simulated checks

- npm ci, npm run build and git diff --check passed. Vite reported a large bundle warning. Focused Playwright Chromium with simulated transport passed 39 plus 4 cases, including restored cold resolution, shared pending prefetch, completed reuse, distinct Tasks and connections, Workspace and nested Project identities, incomplete and ambiguous results, disconnection, rejection, explicit fallback, stale invalidation and full candidate views.
- Renderer simulations also covered interruption and Resume, cancellation, deduplication, revision handling, late receipts, timeout counts, reservation retirement and independent incidents. Windows Rust recovery_tests passed 14 cases with protocol fixtures including crossed evidence and the original late receipt. These tests exercise receipt handling independently of the main-window filter, which was verified in the later native run.

## 5. User Verification Message
- The normal Runner-tab path resolved one Task with no full discovery. In one Windows sample, Hub submitted 648.5 ms after Settle and received success at 17.18 s. Most of the wait followed the first running observation. Full discovery remains available for explicit selection.
- Windows confirmed Finalize cancellation, stale rejection, ordinary selector cancellation and independent request removal. Scripted recovery verified publication deduplication and revision delivery to clipboard IPC. Manual interruption and Resume, a genuinely late Settlement receipt, direct cancellation and the overlapping same-tab cases remain unverified as detailed above.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"732","task_workload_id":"0520625bff6746c2b0128c880b8d972b"}
<!-- TASK_END_RUNTIME_METADATA_END -->
