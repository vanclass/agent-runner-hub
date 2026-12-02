# Session Report

## 1. Task Info
- Task Number: 372
- Task Title: Independent manual Runner allocation
- Task Title (KR): 독립적인 수동 Runner 할당
- Summary: Allocate each Runner independently and retain its requested domain and diagnostics when initial configuration is unresolved.
- Summary (KR): 각 Runner를 독립적으로 할당하고 초기 설정이 미해결 상태일 때 요청한 도메인과 진단 기록을 유지한다.

## 2. Work Plan
- Trace manual allocation and configuration receipts through the existing session, navigation, workspace, and Hub Log owners.
- Publish each tab in its requested domain before starting initialization, and serialize only the shared Direct Root dialog.
- Exercise concurrent allocation, unresolved placement and restoration, and Root request isolation in focused E2E tests. Extend the existing Windows native acceptance case and record actual verification results.

## 3. Work Summary
- Removed the Hub-wide Add lock. RunnerSessions now publishes each tab in the clicked domain, then starts or reuses its Runner independently of other requests and Spare preparation.
- RunnerNavigation owns requested placement and confirmed affinity separately. RunnerWorkspace retains requested placement in its existing record. Confirmed settings and execution settle placement through their existing owners.
- RunnerRootDialog serializes only the shared Root prompts. Each result stays bound to its originating Runner and is checked before apply.
- Unresolved assignments retain their tabs and terminal output. RunnerQuickConfig uses authenticated receipts to classify the result. HubLogCapture preserves existing apply evidence and adds one structured entry when that evidence does not describe the assignment failure.
- Updated the terminal and navigation specifications and extended the existing Windows background-workspace case.

## 4. Validation Evidence
- `npm run build` passed. Vite reported its chunk-size warning.
- The focused navigation and Add directory checks through `tests/e2e/runners.spec.mjs` passed 24/24. After making the diagnostic locale keys statically discoverable, the five affected assignment and Root tests passed again.
- The locale check reports the same three pre-existing unused keys as HEAD. It reports no new catalog issues.
- The final-source Windows probe passed with `npm run test:native:probe -- --case background-workspace --runner-root <existing Runner root>`. Rapid Issue Run Add produced two distinct tabs bound to native sessions 2 and 3. The probe verified fixture resource release. Evidence is in `temp/native-probe/ac4d5a7c-8fff-429c-a2b9-08b676b27b55/background-workspace/evidence.json`.

## 5. User Verification Message
- In By execution mode view, click Add rapidly in an existing domain. Each click creates a distinct selected tab in that domain. If initial configuration remains unresolved, the tab stays there after reload. Select the Runner to inspect its diagnostic and open Single Entry to review the retained Hub Log.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"372","task_workload_id":"6e4fbd1af14c4ef382edceba4d9bd6ee"}
<!-- TASK_END_RUNTIME_METADATA_END -->
