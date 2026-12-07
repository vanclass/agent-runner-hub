# Session Report

## 1. Task Info
- Task Number: 567
- Task Title: Unify Runner tab status notifications
- Task Title (KR): Runner 탭 상태 알림 통합
- Summary: Present Runner incidents and operation progress in one tab-local stack while preserving feature-owned diagnostics, recovery actions, and terminal output.
- Summary (KR): Runner 탭에 상태 알림과 진행 상황을 모아 표시하고 기존 진단 정보, 복구 기능, 터미널 출력을 유지한다.

## 2. Work Plan
- Trace the header producers and register each incident at its feature observation or outcome boundary using a shared tab-local store.
- Reuse the termination header layout for stacked notifications with independent disclosure and in-memory dismissal.
- Verify occurrence order, control geometry, tab isolation, recovery, startup, and terminal output in the Hub UI, then update the terminal implementation specification.

## 3. Work Summary
- Added one status stack and one in-memory notification store to the terminal presentation retained by each logical Runner tab. The store manages first occurrence order, updates, disclosure, dismissal and optional feature cleanup callbacks.
- Routed termination, launch and replacement, recovery and replay, connection and observation, submission and delivery, geometry, output truncation, startup and normal exit into the shared presentation. Kept diagnostic construction and operation lifetimes with the corresponding feature owners.
- Removed the separate termination header, general header and render-time diagnostic aggregation. Retained termination output appears in the expanded card alongside the mounted terminal. The existing recovery and retained-log controls remain usable.
- Updated the existing Runner terminal specification and index to describe the shared owner and renderer evidence. Dismissal remains in memory. The persisted recovery and failure record formats and writes retain their existing owners.

## 4. Validation Evidence
- TypeScript and Vite production build passed. The build emitted a bundle-size advisory. English and Korean localization checks passed.
- The focused Chromium regression run passed 34 cases. The subsequent recovery action and dismissal recheck passed all 8 selected cases. Coverage includes ordered stacking, separate identical incidents, repeated updates, startup progress retirement, tab isolation, complete diagnostics, a scrolling detail area, retained output, recovery actions and live replacement output.
- In the Chromium Hub renderer, the termination row measured 40 px. Its chevron bounding box was identical before and after expansion, and the expanded X ended to the left of the chevron. See the [collapsed capture](../test-results/web-app/task567-status-recovery-action/results/runners-terminal-header-di-41784--identical-incident-appears-chromium/termination-collapsed.png) and [expanded capture](../test-results/web-app/task567-status-recovery-action/results/runners-terminal-header-di-41784--identical-incident-appears-chromium/termination-expanded.png).
- The background Windows WebView `instance-storage` probe passed, including collapsed-by-default restoration and access to the retained diagnosis and output after expansion. The native snapshot preceded the final recovery action adjustment. The final action was rechecked in Chromium.
- The structural review found one notification store and stack, with all callers and specification references migrated. `git diff --check` passed. Edited text retained LF line endings.

## 5. User Verification Message
- In a Runner tab with multiple notices, expand each independently and check that the right-edge chevron stays fixed and the X appears to its left. Dismiss one notice and switch tabs to verify the other notices retain their own state.
- Expand a termination notice to review the full reason and retained output while the terminal remains visible below the stack.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"567","task_workload_id":"59694c87690b4fca8426886e8b049670"}
<!-- TASK_END_RUNTIME_METADATA_END -->
