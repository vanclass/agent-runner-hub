# Session Report

## 1. Task Info
- Task Number: 763
- Task Title: Initialize new Runners in the selected sidebar mode
- Task Title (KR): 사이드바에서 선택한 모드로 새 Runner 초기화
- Summary: Align session configuration, navigation and first submission across fresh and standby creation, including Direct working directory freshness.
- Summary (KR): 신규 실행과 대기 세션 승격 시 세션 설정, 탐색 위치와 첫 제출 모드를 일치시키고 Direct 작업 폴더의 최신 상태를 확인한다.

## 2. Work Plan
- Trace manual allocation through authentication, settings, navigation and submission. Compare the three symptoms against runtime evidence and the Runner contract.
- Bind initialization to each logical creation, verify committed settings, protect drafts and recovery, and handle standby freshness through supported configuration or fresh allocation.
- Exercise focused session and sidebar flows and record the limits of controlled and live evidence separately.

## 3. Work Summary
- Traced RunnerDomainHeading → Hub.createRunner → RunnerSessions.add → RunnerAllocation → pool acquisition or fresh launch → RunnerSession.open/promote → authenticated control and RunnerConfigService → Quick Settings and RunnerNavigation → RunnerTabSubmission and Work. Checked the AgentRunnerHub project policy index and applied its Runner retrieval policy. No polling was added. The initial inspection reuses fresh authenticated settings. A missing or inconsistent post-apply observation triggers one operation-bound refresh.
- Both creation paths previously passed the manual request only to placeNewTab. The old navigation test expected Issue placement with Task Run settings and zero configuration operations. The same path left Direct-family tabs in the startup mode. No Direct entry meant no remembered directory resolution. Independently, an already-running Direct standby could hold a superseded directory or an empty path. Runner's entry_root prefers the existing path, and a same-mode no-op does not reload it.
- A Root-only apply returns a run_mode step with both fields. Hub treated that step as an explicit mode choice, confirming the actual fallback Task mode and deleting requested placement. Both allocation paths were affected. Target-only success itself does not confirm mode in the traced code. A subsequent confirmed Task workload also supersedes placement. A Target-only jump without a mode receipt or workload remains unproven.
- Added a durable pending mode only for new manual mode requests. Selection bindings use the existing restoration queue and per-session configuration serialization. Current tab ownership and authenticated identity guard plan/apply and verification. Confirmed mode retires placement and updates per-tab settings without creating history. Delivery and reuse are blocked while unresolved. Send retries failed setup with the draft retained. Explicit Quick Settings confirmation supersedes initialization. Recovery references retain authority, and old placement data alone never starts setup.
- Eligible non-Direct standby sessions can enter Direct by mode alone. Existing Direct-family standbys are skipped for Direct-family requests, including same-mode requests. They remain available to other compatible allocations. Default-mode Add also avoids Direct standbys and known startup mode mismatches. Runner owns path choice and validation. The native bridge and Root form support explicit empty-string clearing separately from null cancellation. Root-only confirmation no longer commits an incidental mode.
- Preserved Single Entry reservations, provisional workload placement, Custom membership, startup stars, saved-tab and recovery ownership. Updated the corresponding implementation specifications. No Runner source, Design behavior, composer layout or Target redesign was changed.

## 4. Validation Evidence
- Local Hub events.jsonl contained 8,474 events including 164 spare promotions, with no run_mode or direct-run entries. It cannot identify the original users' paths or prove event order for those sessions. The pre-fix dispositions above use production ownership, the previous test expectation and Runner contract evidence.
- Controlled Chromium matrix uses the real sidebar and Quick Settings with simulated native transport. Each row passed independently on both paths. Each starts with a different configured mode and checks the actual fixture current value, sidebar affinity, Quick Settings and first admitted Work after changing location. No new Work exists at initialization.

| Requested domain | Allocation paths | Startup | Committed | Displayed in settings and sidebar | First admission |
| --- | --- | --- | --- | --- | --- |
| Task Run | Fresh and promoted | Issue | Task | Task | Task |
| Issue Run | Fresh and promoted | Task | Issue | Issue | Issue |
| Direct Run | Fresh and promoted | Task | Direct | Direct | Direct |
| Pure Direct Run | Fresh and promoted | Task | Pure Direct | Pure Direct | Pure Direct |
| Subagent Run | Fresh and promoted | Task | Subagent | Subagent | Subagent |

- Direct-family cases entered unset without a picker, then selected /fixture/selected. Task, Issue and Subagent selected registered Target Exact. Separate standby cases retained the old or empty standby path and used a fresh Direct session with /fixture/latest. Clearing it left Direct selected with no Workspace substitution. The reload case exercised Direct standby → fresh Pure Direct and interrupted initialization. Matching startup settings require no mutation.
- Runner integration used the isolated Workspace SessionConfigTests harness and Local Control control_pair. Four focused tests passed for mode-only Direct entry, clear and submission rejection with /target, invalid remembered policy, account-free mode selection and Root-only change. DirectPolicySettingsTests automatic entry passed for both variants with valid, absent, unreadable and removed directories and Pure policy rejection. A separate five-mode probe confirmed plan/apply, inspect and authenticated observations. Nine real plan/apply pairs, including set and clear in each Direct variant, passed Hub isPlan and isApply with matching observed mode and Direct path. The fixture supplies a controlled account, model catalog and policy inspection.
- Native Windows hub-native test filter independent_settings_preserve_partial_edits passed (1 test). TypeScript/Vite build passed with the existing large-chunk warning. English/Korean catalog tests passed (4 tests and 1,316 keys). Git diff whitespace and UTF-8, LF and BOM checks passed.
- Focused browser runs included 23 passing interaction checks and 17 passing initialization, promotion failure and replacement checks, with overlapping cases. A separate regression batch passed 20 checks including Custom and Unified behavior, restart, Single Entry and saved settings. Its delayed-authentication test initially tried to click an empty domain hidden by normal grouping. A later reload test used an ambiguous row selector. Corrected the setup and locator and reran both successfully. Confirmed out-of-order independent Adds, rejection, retry, no early dispatch, closure, replacement draft transfer, reload and historical placement isolation.

- Cross-component limits apply to every matrix row. Browser fixtures drive production Hub controls but simulate native processes and admission. Isolated Runner tests use real configuration owners without launching provider workloads. No live desktop Hub → installed Runner → paid provider execution was performed. The probes do not measure production latency or exercise live policy inspection. No installation preferences were edited to force a test. The actual reported Target-only event sequence, an external startup preference edit with no Hub observation, and a real preference change between live standby creation and transfer could not be established from the available events.
- No additional Runner contract is required for the selected fallback. The inspected API lacks a forced reload of remembered Root on same-mode no-op or a freshness proof for an already captured Direct directory. Consequently those candidates require fresh allocation for Direct-family Add. Hub only compares startup mode against an available installation-scoped startup selection for default-mode Add. The logical freshness tests model old and newer Runner snapshots separately. Existing-tab restart after completed initialization still follows ordinary replacement and recovery authority.

- The final expanded Chromium run passed all 25 tests with two workers (artifact 2fc90a06-3b04-48c1-864c-504585cb7d3e). Its predecessor reported 23 passing cases but exceeded the 120-second suite deadline during teardown. The rerun used a 300-second suite budget and finished in 1.1 minutes. It covered the matrix including Direct account changes, both stale and unset standbys for both Direct variants, explicit mode override, changed generation, restart, attachment reconciliation, saved settings, Single Entry and fresh, promoted and reissue workload placement. Final TypeScript no-emit check passed.

## 5. User Verification Message
- Add a Runner under a mode different from the startup default. Check that the active tab remains in that group after selecting a Target or directory. A blank Direct directory can be corrected with /target. If setup fails, use Quick Settings or press Send once to retry setup, then submit the retained draft after confirmation.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"763","task_workload_id":"8fbc161519fa4752bf4d9ce8cdb0639b"}
<!-- TASK_END_RUNTIME_METADATA_END -->
