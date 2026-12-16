# Session Report

## 1. Task Info
- Task Number: 788
- Task Title: Native Account consent and reservation settlement
- Task Title (KR): 네이티브 계정 변경 동의 및 예약 적용 검증
- Summary: Verify Hub composer input, Runner registration and activation after controlled work while protecting shared preferences and sessions.
- Summary (KR): 공유 설정과 세션을 보호하면서 Hub 입력창의 동의 전달, Runner 예약 등록 및 작업 종료 후 계정 적용을 검증한다.

## 2. Work Plan
- Trace both Windows probes and identify a supported isolated work mode with a live terminal reader.
- Exercise single selection, composer cancellation and approval, the original receipt and canonical release in disposable state. Check layout, ordinary input and later settings.
- Repair only reproduced Hub defects, rerun affected checks and separate observed native results from substitutes and outstanding gaps.

## 3. Work Summary
- Added the Windows `account-consent` case to the existing native probe and linked it from the session configuration specification. The case runs in a displayed WebView2 window without activating it. No Hub product or Runner implementation changed.
- Reviewed both prior paths. The installed probe requires unchanged shared Direct Root impact and checks for external notifications. Changing modes on that installation would still use actual profiles. The settings-consent producer substitutes a pipe-backed line reader and a synthetic active execution. The Direct recovery fixture uses scripted terminal input. Reused their isolation and staging infrastructure with Runner's own interactive bootstrap and a separate per-session DirectPolicyPreferences store.
- Runner Git HEAD `548679f53a11131f61c930c7f42924d16c6ea498` was archived into the disposable profile. The test composition supplies empty Codex profiles, status, model discovery, version data and scripted App Server peers. The peer holds the first terminal notification while the Direct thread is retained. Releasing the peer delivers its completion to Runner. No test writes Account selection, registration, terminal proof or settlement. Observation wrappers forward to the original methods.
- Fixed one native harness defect. An omitted Windows startOwner options object caused a viewPipe TypeError before the negative process-creation test could exercise isolation. Defaulting it to an empty object preserves the existing optional arguments.
- The configured installation was never used for work. Shared Direct Root, startup defaults, active sessions and real reservations were outside the disposable store.

## 4. Validation Evidence
- **Windows native acceptance passed.** `npm run test:native:probe -- --case account-consent --producer-source D:/Codex/agent-workspace` built the current frontend and WebDriver app and checked the ordinary native library. Local evidence is in `temp/native-probe/86687278-2dcb-4605-b15e-c3025424c23f/account-consent/evidence.json` under displayedObservations. The dedicated process exited 0 without activation or forced termination and released the listener.
- **Input route.** WebDriver drove the production WebView2 Quick Settings and composer DOM. Hub used authenticated Local Control for planning and continuation. The composer routed Escape and the submitted digit 2 through the bound Windows ConPTY to Runner's retained foreground selection. Each reached target_scm_selection once. Interaction API reads observed the active confirmation and subsequent empty owner. Neither answer generated a Work submission or another provider Turn. No /queue or destination reselection occurred in either attempt.
- **Cancellation.** Single selection produced plan 33 and continuation 34. Escape closed interaction `4bc4c234971549f7a75f52f0c6a0383e` with CONFIG_CANCELLED. The draft returned, controls unlocked, bailesx remained active and no reservation appeared.
- **Approval.** A separate selection produced plan 42 and confirmation 43 with identical desired Codex Account, matching plan ID and revision, and advertised runner_terminal ownership. Runner showed bailesx2, release of the reusable conversation at the eventual switch, unchanged current work and default No. Composer 2 chose Yes for `aa91a6f44ce640e3913981cf25c63842`.
- **Registration.** Original request 43 completed applied with owner SUCCESS, reservation_changed and runner_published. Pending Run `5c813917ca384f24ac68ef2ed1680e63` and Account action `ebd13c2b2a454db1942aa416f39f8986` matched the receipt.
- **Display.** The rendered button showed `◷ bailesx` with description `Reserved: bailesx2`. Runner still reported bailesx effective. DOM checks at both pending prompts, after both answers, while reserved and after settlement found adjacent Quick Settings and composer with no auxiliary controls.
- **Settlement.** Releasing the peer let Runner finish the Turn. The same Run was released and the same action completed with `account_selection_and_queue_settlement_atomic`. One terminal_account_reservation transition selected bailesx2. Authenticated observation cleared reserved_account and the button lost its clock and showed bailesx2.
- **Subsequent use.** The only provider inputs were “Hold this controlled Turn.” and “Follow-up controlled Turn.” on distinct threads for the original and destination profiles respectively. After fresh-work readiness, Quick Settings plan 78 and Apply 79 changed reasoning from medium to high, confirmed by Runner.
- **Runner-owned presentation finding.** During automatic Direct completion Runner printed “User action required” for unverified release and retained settlement authority before Ready. No user intervention was needed. Runner lifecycle.py emits this banner for idle_work_label and commands/capabilities.py classifies unsettled actions. This misleading guidance recurred even though the reservation completed. No Runner changes were made.
- **Convergence.** The original settings-consent baseline passed (4b5fbd78-f8d9-4979-af2e-1070c3467254), with API cancellation only. Early new-case checks sampled preparation before Turn start, expected menu text on a clock button, lacked the peer's separate discovery catalog or tried editing before fresh-work readiness. Corrected fixture timing, model discovery and UI assertions. The displayed case passed in iteration 6 of b14e2176-6024-458f-9407-de5c57421a40 and again via the CLI above with exact input and receipt checks.
- **Focused checks.** The Windows creation failure check initially failed on undefined options. After repair, all 27 checks in native-probe.test.mjs, platforms.test.mjs and lifecycle.test.mjs passed. Syntax checks, CLI case discovery, diff whitespace, LF and byte-preservation checks passed. The AgentRunnerHub PROJECT_POLICY_INDEX.md selected runner_information_retrieval_policy.md. The existing session configuration evidence route now links to both new test files.
- **Limits.** Controlled work and catalogs establish native Hub and Runner integration only. External Provider authentication, live paid work, physical keyboard input and shared-installation mutation were not tested.

## 5. User Verification Message
- Windows native acceptance passed for composer cancellation, approval, visible reservation, exactly one activation, subsequent work and configuration. Hub production code and shared user state were left unchanged. Runner printed misleading action-required guidance during automatic release. That presentation issue remains with Runner.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"788","task_workload_id":"c30f5c8325dc4abe82f98730946a13c6"}
<!-- TASK_END_RUNTIME_METADATA_END -->
