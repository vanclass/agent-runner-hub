# Session Report

## 1. Task Info
- Task Number: 439
- Task Title: Preserve canonical Runner activity in Hub tabs
- Task Title (KR): Hub 탭에 Runner의 활동 상태 보존
- Summary: Carry authenticated Runner activity and mixed Work Group counts through the existing observation path to the Sidebar and tab removal checks.
- Summary (KR): 인증된 Runner 활동 상태와 혼합 작업 그룹 수를 기존 관측 경로를 통해 사이드바와 탭 제거 판단에 반영합니다.

## 2. Work Plan
- Trace authenticated observations through native Snapshot events, frontend tab projection, and Sidebar rendering.
- Preserve the existing failure and recovery paths while adding count validation, localized marker text, and active removal risk.
- Update the tab status specification and run focused native, browser, and installed-Runner checks. Record each screenshot disposition and any unavailable live-state evidence separately.

## 3. Work Summary
- Runner Local Control remains the activity authority. Native parsing retains the optional typed group counts alongside the canonical activity in the existing Snapshot. RunnerSession projects matching positive safe-integer counts and uses the canonical activity for removal risk. Sidebar formats the localized marker from that projection.
- Mixed uses a purple play-and-pause glyph, shares the 18 × 18 px slot and row alignment, and includes both counts in the accessible name and hover title. The marker becomes Unknown when it lacks valid counts. Mixed triggers active removal confirmation after the existing uncertainty checks.
- Preserved the observation subscription and recovery path. Updated the existing Tab status and closing specification. Checked the AgentRunnerHub Project policy index and applied its Runner information retrieval policy when tracing the observation path.

## 4. Validation Evidence
- Native protocol fixtures. The Windows Rust Local Control module passed 101 tests. The authenticated initial reply and ordered events preserved mixed counts, transitioned through running, suspended, mixed and idle, and retired the counts on idle. The module also verified malformed optional counts, individual request failure, partial observations, stale replies, sequence gaps and fresh-observation recovery.
- Browser fixtures. Fifteen focused tests through `runners.spec.mjs` passed, including both themes, English and Korean names and titles, invalid and absent counts, tab and rename alignment, TaskRun settlement, IssueRun user action, active removal confirmation with a suspended group, individual observation failure and subscription reconciliation. The catalog check passed all four tests. Browser artifacts are under `test-results/web-app/a2202b2e-4ee1-4577-a109-5eb850ef2ee1/`.
- Two neighboring assertions failed on both the task changes and an isolated copy of the baseline. The unavailable-observation case observed Unknown and an unsent diagnostic, then failed its separate draft-retention assertion. The disconnected case expected Unknown while established connection-failure precedence displayed Failed. The original assertions remain in place. Baseline evidence is under `temp/baseline-439-evidence/`.
- Actual installed Runner. The Windows `runner-read-only` probe passed through Hub's normal installation resolver and the existing saved Runner configuration. The mounted tab matched the authenticated idle Snapshot at observation serial 2 in Task Run mode. Its marker measured 18 × 18 px and had the name “Verified idle.” The probe released its owned resources. Evidence is in `temp/native-probe/4b19fa5d-f4ab-4881-a85d-93a9f5a9e913/runner-read-only/evidence.json`. The first attempt stopped at the checkout build lock and the retry ran after the Rust build finished.
- Live multi-Worker mixed activity, its counts and the associated Sidebar transition remain unverified. The available IssueRun lifecycle probe stages a separate Runner installation. The checked disposable TaskRun targets were detached, so live Task suspension was also unverified. Native protocol and browser fixtures cover the suspended and mixed transitions.
- Original screenshot 1. Unverified because the original image and its symptom description were unavailable in the supplied task context.
- Original screenshot 2. Unverified because the original image and its symptom description were unavailable in the supplied task context.
- Original screenshot 3. Unverified because the original image and its symptom description were unavailable in the supplied task context.
- Original screenshot 4. Unverified because the original image and its symptom description were unavailable in the supplied task context.
- Original screenshot 5. Unverified because the original image and its symptom description were unavailable in the supplied task context.

## 5. User Verification Message
- The focused checks cover marker semantics and confirmation. The five original captures need their exact screenshots or symptom descriptions before individual closure can be assessed. Genuine simultaneous live active and suspended Work Groups require observation in the existing Runner environment.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"439","task_workload_id":"9c84aa569bfe4ec58e1043fc1c24ae91"}
<!-- TASK_END_RUNTIME_METADATA_END -->
