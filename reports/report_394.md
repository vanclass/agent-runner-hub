# Session Report

## 1. Task Info
- Task Number: 394
- Task Title: Unify background Runner allocation and replenishment
- Task Title (KR): 백그라운드 Runner 할당 및 보충 통합
- Summary: Consolidate prepared and safely returned Runners in one pool. Maintain assignable capacity for the verified installation and recover automatically from transient preparation failures.
- Summary (KR): 준비된 Runner와 안전하게 반환된 Runner를 하나의 풀에서 관리합니다. 검증된 설치의 할당 가능 상태를 유지하고 일시적인 준비 실패에서 자동으로 복구합니다.

## 2. Work Plan
- Trace tab promotion, closed-tab return, background preparation, catalog inspection, and restart through the current Hub and native ownership boundaries.
- Move background membership, reservation, replenishment, and cleanup to one pool. Preserve tab identity and configuration in RunnerSessions and process and control ownership in RunnerSession.
- Update the affected specifications and focused regressions. Exercise the tab-assignment and automatic replenishment flow against the configured installed Runner using native automation if the installed environment supports the required observations.

## 3. Work Summary
- Confirmed in the old Hub source that promotion requested a replacement only after a successful handoff. The failure path closed the speculative Runner and left the slot unavailable with no retry. Promotion also removed the slot before reservation succeeded. A refused reservation could skip both replacement and owned cleanup. An authenticated observation or terminal initialization that never settled could leave preparation pending indefinitely.
- The original installed-session trigger was unavailable. A launch error, control failure, or stalled readiness could have selected the unreconciled path. The code and fixture evidence establish those failure paths without identifying which occurred in the reported session.
- `RunnerPool` now owns background membership, reservation and acquisition, safe return, automatic preparation, retry, background restart and retained cleanup failures. It gives priority to returned Runners and counts them toward available capacity. It starts one automatic preparation after the final eligible member is acquired and waits for exact cleanup before retrying failures. Canonical Runner observations and negotiated terminal input control readiness.
- `RunnerSessions` owns visible tab identity, navigation, workspace state and visible restart and recovery. The native process, terminal, control and configuration owners still handle their resource contracts. Single Entry retains its compatible direct-launch fallback. The sidebar Add action keeps its existing independent fresh launch and evaluates the requested Run Mode after authentication.
- Removed `RunnerSpare`, the retired allocation map and the standalone promotion method. Migrated background catalog, theme, logs, restart, installation change and shutdown consumers. Preserved the existing persisted log operation identifiers. Updated the affected specifications and exact regressions, including a native case for assignment and automatic replenishment.

## 4. Validation Evidence
- Installed Runner acceptance passed with `npm run test:native:probe -- --case runner-pool --case background-workspace --runner-root D:/Codex/agent-workspace`. The probe built the changed Hub, used fresh Hub data and dedicated Windows processes, and selected the configured installed Runner. Single Entry promoted PTY 0, control generation 1, into the new tab and received the completed, accepted `/help` receipt on that identity. PTY 1, generation 2, connected and produced the next authenticated preparation event after the assignment event with no further UI action. Both cases verified owned process exit and resource release. Native evidence is under `temp/native-probe/20e4ccd2-d9a4-47f8-aa06-3fa05b8d4d54/`.
- Focused Chromium pool, Single Entry, promotion, navigation and installation batch passed 35 cases. It verified concurrent safe return avoiding an extra launch, returned-first consumption, one background replacement after depletion, direct fallback, provider and reservation refusal, canonical readiness, failure retry, stale launch invalidation and exact cleanup. The wider restart, removal, catalog and tray selection passed 78 cases and surfaced nine stale assertions about background cleanup or simulated PTY identity. After updating those assertions, the exact 12-case rerun passed, including the added invalid-installation re-verification check.
- TypeScript and Vite compilation passed in the native probe. The native lifecycle helper suite passed 20 cases. The separate WG3 visible-PTY unit assertion failed because the helper includes `dispatchWork: undefined` in its result. The same assertion failed on archived HEAD. The installed-Runner probe independently verified visible tab-to-PTY identity.
- Failure injection and retry cadence were exercised in Chromium fixtures. The installed probe verified ordinary replenishment after assignment and the background workspace flow. The transient failure that originally stopped replenishment on the user's installation remains unidentified.
- Checked affected source and documentation for line-ending drift and obsolete spare-manager references. Existing Korean source comments retained their original UTF-8 text. The command policy rejected recursive cleanup of the isolated baseline fixture dependencies. The fixture remains under `temp/.pool-394-baseline/`, outside the source changes.

## 5. User Verification Message
- Verified on the configured Windows Runner. Single Entry assigned the prepared Runner to a tab, and the Hub prepared a distinct assignable background Runner automatically.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"394","task_workload_id":"0d74baede645451ca965610b8c87f224"}
<!-- TASK_END_RUNTIME_METADATA_END -->
