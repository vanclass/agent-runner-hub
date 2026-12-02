# Session Report

## 1. Task Info
- Task Number: 370
- Task Title: Move global Runner restart progress to the toolbar
- Task Title (KR): 전체 러너 재시작 진행 상태를 도구 모음으로 이동
- Summary: Show compact restart progress and accessible per-Runner details in the Hub toolbar.
- Summary (KR): 허브 도구 모음에 간결한 재시작 진행 상태와 러너별 상세 정보를 표시합니다.

## 2. Work Plan
- Keep restart scheduling and results with the existing owner. Move the snapshot presentation from the Sidebar to the toolbar and keep dismissal local to the Hub.
- Add English and Korean status labels. Update the terminal specification and focused browser and native acceptance checks.
- Run the focused browser checks, build, localization checks and existing native acceptance path.

## 3. Work Summary
- Moved global restart progress from the Sidebar to the right side of the Hub toolbar. The indicator shows settled items out of the captured total. Its hover and keyboard-focus overlay shows aggregate counts and localized per-Runner outcomes and diagnostics.
- Kept restart admission and pending-only retry with the existing Runner owners. Successful batches clear the indicator automatically. Dismissing a failed batch hides its presentation and preserves its snapshot.
- Updated the existing Global Runner restart section in `docs/implementation_specs/runner_terminals.md` and its index route because the presentation owner moved from Sidebar to `Hub.tsx` and `RestartProgress.tsx`. Updated the focused restart browser tests and native background workspace case.

## 4. Validation Evidence
- TypeScript and Vite production build passed.
- Focused Chromium restart and Hub regression selection passed all 66 tests. The seven toolbar-focused checks also passed independently. Coverage includes hover and focus, overlay geometry, unchanged workspace and Sidebar bounds, processed totals, localized status counts and diagnostics, repeated requests, automatic success dismissal, and failure dismissal with identical underlying results.
- The localization audit reported the same three unused keys on the baseline and on the changed catalogs. All added restart keys passed the catalog and interpolation checks.
- The Windows Tauri `background-workspace` probe passed with the configured Runner installation. The real WebView showed an in-viewport toolbar overlay during restart and cleared the indicator after settlement. The case also verified replacement and workspace restoration. The first attempt timed out on its hidden-window focus assertion. The passing retry used a renderer hover event, and keyboard focus was verified in Chromium. Native evidence is retained under `temp/native-probe/3911e934-0a68-43ef-807c-465de8eabf71/background-workspace/`.

## 5. User Verification Message
- Start a global restart from the Hub toolbar. Hover over the adjacent progress indicator or tab to it to inspect counts and per-Runner statuses. Use Dismiss restart results after a failed batch to hide the results.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"370","task_workload_id":"0d8ea67207e047edaa49190fddc5926f"}
<!-- TASK_END_RUNTIME_METADATA_END -->
