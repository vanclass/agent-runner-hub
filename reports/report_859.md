# Session Report

## 1. Task Info
- Task Number: 859
- Task Title: Scope Single Entry execution settings to the assigned Run Mode
- Task Title (KR): Single Entry 실행 설정을 배정된 실행 모드에 맞게 적용
- Summary: Preserve independent saved locations and use one mode-specific selection for configuration and delivery checks.
- Summary (KR): 저장된 대상과 직접 실행 경로를 각각 유지하고 구성 요청과 전달 검증에 동일한 모드별 설정을 적용한다.

## 2. Work Plan
- Trace capture, mode resolution, Quick Settings application and delivery guards. Reproduce the invalid Root rejection with a controlled Hub submission.
- Separate retained preferences from submission settings and share the latter across comparisons, requests and verification. Preserve Runner admission and consent.
- Exercise Issue and Direct flows, special modes and assignment paths. Update the owning specifications and distinguish fixture results from native observations.

## 3. Work Summary
- Reproduced the failure from controlled saved preferences. Before the fix, Single Entry copied Root and Target unconditionally into an Issue plan. The fixture rejected the inaccessible directory with DIRECT_WORKING_PATH_INVALID and the selected tab reported an unsent instruction. The original user's saved values were unavailable.
- Single Entry and HubPreferences still own edits, capture and storage. In src/hub/runnerConfigDefaults.ts, entryMode and entrySettings now derive the request and checks from the captured choices and authenticated destination. This avoids synchronizing a second saved selection or discarding preferences during mode changes. No new controller dependency, compatibility wrapper or Runner request was needed.
- Task, Issue including Brief, Art and Subagent use Target. The Direct family uses Root. Design permits both. Only an explicit unbound Subagent Target becomes an unset precondition, never a clear request. With no selected mode the observed mode scopes the fields without being sent. Allocation, consent, pinned roles, Provider, Account, Model, Latest, Reasoning and tier semantics remain with their existing owners.
- In src/hub/singleEntry.ts the orchestration now uses the projection for role compatibility, change detection, Quick Settings requests, confirmed Root, pinned and current settings and final pre-delivery checks. RunnerQuickConfig and RunnerConfigService keep their plan, receipt and admission contracts. Quick Settings can still edit both locations when no mode is chosen.
- Updated existing specifications in docs/implementation_specs/runner_session_config.md and hub_preferences.md. IMPLEMENTATION_SPEC_INDEX.md already routes the affected source and tests. Reviewed runner_terminals.md assignment and the Quick Settings descriptions against capture, request and verification.
- Checked AgentRunnerHub/PROJECT_POLICY_INDEX.md and applied runner_information_retrieval_policy.md. No retrieval or polling added. AgentRunnerHub at the Product root has no registered design domains for the web-app-ui Single Entry, Quick Settings or assigned Runner tab surfaces. Their presentation is unchanged.

## 4. Validation Evidence
- Windows native single-entry-issue-location passed with resources released. Evidence at temp/native-probe/ce9bb550-61a0-4790-b1b7-476a303ba8d5/single-entry-issue-location/evidence.json. Registered in tools/native-probe/hub.mjs, implemented in tests/native/webdriver/single-entry-issue.mjs and documented in docs/implementation_specs/native_automation.md. Disposable producer f7727ee0d33734810d73e01c045a5c96fc82693c used a scripted peer.
- Native control case sent a combined Issue plan with an inaccessible Root through the configuration service. Runner rejected it with DIRECT_WORKING_PATH_INVALID. Custom display and reuse-idle then assigned the original Issue session. The selected tab's rendered mode control read Issue Run. The applied and verified plan contained only run_mode issue-run and target project:alpha. Runner reported direct_root_preference unchanged.
- Native attachment delivery was verified by one reference ID in the receiving ir-1 Discussion bundle after composer image paste. Instruction admission was verified by one matching submission attempt and exactly one immutable Discussion input with the original text. This background WebView2 check does not establish physical desktop appearance, live Provider completion or the original user's settings. The Task-to-Issue transition was checked in Chromium only.
- Earlier native attempts stopped on a case-sensitive fixture path check and a missing standalone read-only plan receipt. Compared real paths and switched to the mounted configuration owner's plan and application evidence in a new disposable fixture. Corrected a probe callback syntax error before the passing run. No uncertain operation was replayed on the original session.
- git diff --check passed. Verified LF, UTF-8, unchanged bytes outside edits and specification links to the affected owners. Additional failed search for src/hub/RunnerReferences.ts returned OS error 2. The selection contract is in src/hub/referenceSelection.ts.
- npm run build passed TypeScript and Vite with a chunk-size advisory. Before the production edit, both new Chromium cases in tests/e2e/single-entry-work.spec.mjs failed on the leaked Root. Traces under 5118d213-8333-459e-88f0-928f7dab8811 show the fixture rejection in both Hub tabs. tests/fixtures/sessionConfig.ts models invalid Root admission for this fault only.
- After the edit both cases passed. Custom display showed the selected Runner 1 in Issue Run. A Task standby was ineligible, so the fresh Task destination changed mode. The Issue standby was promoted directly. Each plan and apply specified only issue-run and project:Exact. Each destination had one registered reference and one matching delivered set. Each recorded exactly one work.submit with the original instruction. These are rendered Chromium checks with simulated native transport.
- npm run test:e2e on single-entry-work.spec.mjs and subagent-roles.spec.mjs passed all 86. Includes captured edits, restored Pure Direct with no specified mode, fresh Direct, eligible Task reuse with an irrelevant valid Root, cleared locations, applicable invalid Root, pinned settings, explicit unbound and independent tuning. Design and Art location combinations were checked on the projection only.
- Another 29 focused cases passed across brief-submission.spec.mjs, quick-settings-config.spec.mjs and hub-selections.spec.mjs, including one Brief stage and Run invocation with a retained Root excluded.
- Initial combined run hit the 120-second suite limit with teardown errors, 33 passes, 66 unrun and one failed future-mode test. Split runs with longer deadlines covered the affected cases. The separate failure in hub-selections.spec.mjs directly sets a future-run service draft and injects a reservation. RunnerConfigService.createPlan and apply send the plan and confirmation where the test expects no traffic. Neither call uses Single Entry projection. The Single Entry selection stayed unchanged. Left this independent admission mismatch unresolved to preserve Runner contracts and avoid a new gate.
- Search diagnostics on Windows: rg tests/e2e/*config* returned OS error 123 (invalid path syntax). rg tests/e2e/hub-selection-initialization.spec.mjs returned OS error 2 (file not found). Scoped directory queries located the current configuration fixtures and hub-selections.spec.mjs.

## 5. User Verification Message
- The reported path passed with an isolated Windows Runner. The selected Issue Run tab accepted the instruction and image once while preserving the saved Direct Root. Chromium also covered assignment from Task Run and the reverse Direct-family case. The unrelated future-mode service test remains failing as detailed above.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"859","task_workload_id":"dda7347071c34b528b8f92eeb8f6e365"}
<!-- TASK_END_RUNTIME_METADATA_END -->
