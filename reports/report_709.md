# Session Report

## 1. Task Info
- Task Number: 709
- Task Title: Separate Hub exit warnings from Runner tab removal
- Task Title (KR): Hub 종료 경고와 Runner 탭 삭제 판단 분리
- Summary: Warn on interruption, uncertain execution or missing restoration context while retaining idle recovery history.
- Summary (KR): 실행 중단 위험, 실행 여부 불명 또는 복원 정보 누락 시 경고하고 유휴 상태의 복구 기록을 보존한다.

## 2. Work Plan
- Reproduce the idle recovery false positive and trace both exit paths to session evidence.
- Separate exit assessment using existing execution and workspace evidence. Keep removal and restoration unchanged.
- Update the implementation specification and check cancellation, risk filtering and restart with focused browser and isolated native cases.

## 3. Work Summary
- Hub previously listed an idle tab as unknown because removalRisk treated partial recovery adoption as unresolved. Both exit sources now call RunnerSessions.getExitTargets. The old getRemovalTargets had only that lifecycle consumer and was removed. Individual removal and the modal keep their existing contracts.
- src/hub/runnerExit.ts evaluates current observations, Work attempts, independent submission uncertainty and retained context. Live or mixed execution, unknown status, unresolved delivery and unprotected unfinished work still warn. Historical failure alone does not. RunnerSession only supplies session evidence. RunnerWorkspace reports durability, and RunnerRecovery remains the reference owner. No new requests, persistent state or resume actions were added.
- Extracted the existing live observation predicate in RunnerRestarts.ts and Work attempt and identity checks in runnerWork.ts for reuse. Restart policy, recovery execution, shutdown and draft ownership are unchanged.
- Updated docs/implementation_specs/runner_terminals.md and IMPLEMENTATION_SPEC_INDEX.md to distinguish exit and removal and route readers to the assessment and focused browser and native checks. Checked AgentRunnerHub/PROJECT_POLICY_INDEX.md. No retrieval policy applied because request and retrieval paths are unchanged.

## 4. Validation Evidence
- Before repair, the existing Chromium connected recovery keeps in-use test passed by observing the unwanted Work status unknown dialog with RECOVERY_IN_USE (bdba0d15-5856-496c-b172-ab4089a110f5).
- After repair, npm run build passed with a bundle size advisory. Focused npm run test:e2e cases in tests/e2e/runner-auto-recovery.spec.mjs, runner-tabs.spec.mjs and runner-restarts.spec.mjs used Chromium with simulated Runner and window events. Idle partial recovery exited directly, kept the exact reference and diagnostic through reload, repeated recovery.current only on restart and retained the tab removal warning. Completed and failed Work also exited directly.
- Browser fixtures covered recoverable suspension, interruption, waiting for user action and idle Direct, restoration with no submitted input, independent pending and unknown delivery, mixed IssueRun, active and unknown work, filtered lists, X and tray cancellation, visibility and draft preservation, tab removal and Runner restart.
- The initial focused batch passed 19/20. Injecting quota failure during reference adoption rolled the reference back as designed. Failing a later workspace save isolated the saved-reference case and confirmed the warning. A subsequent mismatch fixture used an invalid observation ID ignored by Work. Using terminalWork for a valid second identity confirmed that the unmatched workload still warns. All affected reruns passed, including transient and missing context. Browser results under test-results/web-app include 8de25270, ba8d4e47, 33635a0b and 266ff2f6 (directory prefixes).
- Windows node tools/native-probe/hub.mjs --case task-recovery-toast with the supplied Runner source passed in a dedicated background Tauri/WebView2 profile. Evidence 70e79a4d-9e9d-437e-a03c-492710a7159b recorded unforced exits with code 0, resource release and workload a34e33e2ef284e1abeed447f857f03d9 in different Runner sessions. The WebView exit produced no prompt. Both sessions reached weekly_reset_waiting with the same thread and turn. The staged producer explicitly selected Auto Resume on recovery. Publication followed controlled renewal.
- Checked the lifecycle call sites, shared predicates, preserved removal getter and specification heading destinations separately from behavior. git diff --check passed.

## 5. User Verification Message
- Idle recovery history no longer triggers Hub confirmation. Active work and uncertain delivery still do. The isolated Windows probe exercised native shutdown and restart with scripted capacity and Provider responses. The exact historical failure, manual waiting states, cancellation and tray visibility were exercised in browser fixtures. Physical tray clicks, foreground window interaction and live Provider behavior remain unverified.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"709","task_workload_id":"0e16c092f0894c678d20b5fc1eca159e"}
<!-- TASK_END_RUNTIME_METADATA_END -->
