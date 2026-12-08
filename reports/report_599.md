# Session Report

## 1. Task Info
- Task Number: 599
- Task Title: Hub registration intent, refresh, and native selection
- Task Title (KR): Hub 등록 의도, 새로 고침 및 네이티브 선택
- Summary: Use Runner registration capabilities and intent, refresh Project Management and Unlink, and move registration browsing to the existing Hub native dialogs.
- Summary (KR): Runner 등록 기능과 의도를 적용하고, 프로젝트 관리와 연결 해제 목록을 갱신하며, 등록 경로 선택에 기존 Hub 네이티브 대화 상자를 사용합니다.

## 2. Work Plan
- Trace Runner capability, registration, selection, and rename projections through the Hub request adapter and persistent management window.
- Wire reconnect-only admission, idle Unlink refresh, and the explicit Projects and activity refresh while preserving exact attempts and independent drafts.
- Share the Hub native picker lifecycle, stage form choices until Continue, and settle advertised immediate actions on the originating draft. Remove registration browser controls and grant only the required window permission.
- Update the implementation specification and run focused renderer and isolated Windows validation. Record each observation and any unresolved acceptance condition.

## 3. Work Summary
- Hub consumes Task 6648's `registration.capabilities` kinds and refreshable kinds, registration intent and operation, Review, and `registration.refresh`. Reconnect uses `kind: reconnect`. Detached Reconnect and pending Link recovery retain the Runner-projected actions and Review.
- Idle Unlink reloads choices on re-entry, known Project list changes, explicit Refresh, and stale rejection. An active attempt keeps its operation identity. The overview Refresh reloads both Projects and operations and uses the existing registration identity and rename evidence.
- Hub consumes Task 6651's selection descriptors for New, Link, and Reconnect Project Folder, registration Data Sheet credential JSON, and Data Sheet deployment directory. Folder fields remain staged until Continue. Explicit New directory creation uses the Runner action and restores the staged form. Removed the registration renderer's Runner directory navigation controls.
- WG4 can reuse `useNativePathPicker` and the existing desktop native I/O implementation. Bind the picker to the originating Worker, draft, field, interaction and window lifetime. Use the Settings continuation and its authoritative settlement and constraints. Remaining Runner-backed Settings consumers include Project Folder, PR document browsing, and Data Sheet credential/deployment paths.
- Consulted the AgentRunnerHub project policy index and its Runner information retrieval policy. Updated the Project Management implementation specification and the English/Korean controls and guidance.

## 4. Validation Evidence
- TypeScript/Vite production build and English/Korean catalog validation passed. The isolated Windows Tauri executable and ordinary native library check passed. The generated Windows capabilities show the existing main-window grant and a new `dialog:allow-open` grant scoped exclusively to `project-management`.
- The focused Project Management renderer suite passed all 25 tests. Its controlled bridge verified the native dialog options, staged selection and cancellation, rejection of late results after typing and hide/reopen, exact Data Sheet continuations, absence of traversal requests, Unlink refresh without replay, external rename association, and existing receipt and recovery behavior.
- The isolated Windows `project-management-rename` probe passed the real rename and durable activity association after restart. The `project-management` probe passed Create, Link, Unlink and detached Reconnect, including typed path rejection and correction, Back, hide/reopen, directory creation and restored focus. The passing run followed a correction to the staged-form return after explicit directory creation.
- The corrected Windows `project-management-registration-refresh` probe passed. Reconnect rejected an unregistered target with `PROJECT_CONNECTION_IDENTITY_MISMATCH`. Unlink refreshed a stale selection after an independent client detached the Project. The overview Refresh showed a second client's renamed Project with the matching operation and `identity_rename_completed` evidence.
- The isolated Windows New Project Browse action opened a real native dialog in the probe process (`#32770`). The observer verified that the first dialog closed and the renderer verified that its staged text, draft and interaction were retained. Keyboard dispatch was uncertain during closure, with native cleanup confirmed. A second real folder dialog opened for selection. Computer Use declined modal reselection for the sole successor, so native path selection and the direct file-dialog exercise remained unverified in this probe.
- The picker probe timed out while waiting for that second dialog. The app's captured process identity was verified before retiring the isolated fixture. Its diagnostic record and profile were retained.

## 5. User Verification Message
- In Project Management, Refresh reloads the registered Projects and their latest activity. Reconnect requires the detached registration's exact name and folder. Browse in the registration form keeps your current text on cancellation and stages the selected folder until Continue.
- Windows verification still needs a successful New Project folder pick, selection and cancellation in the Link and Reconnect folder dialogs, and the Data Sheet credential and deployment dialogs. The controlled renderer tests cover the selection and continuation logic.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"599","task_workload_id":"4104059639254f9b8510af563a7e8bd0"}
<!-- TASK_END_RUNTIME_METADATA_END -->
