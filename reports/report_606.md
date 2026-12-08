# Session Report

## 1. Task Info
- Task Number: 606
- Task Title: Complete Windows Project Management acceptance observations
- Task Title (KR): Windows 프로젝트 관리 인수 검증 마무리
- Summary: Resolve or document precise blockers for the Windows acceptance observations remaining from Tasks 599, 602, and 604.
- Summary (KR): 작업 599, 602, 604에서 남은 Windows 인수 검증을 수행하고 확인이 막힌 항목은 정확한 원인을 기록한다.

## 2. Work Plan
- Reuse the earlier passing evidence and identify the supported Windows validation entry points.
- Use fresh authorized desktop sessions and disposable fixtures for outstanding picker, focus, layout, Korean Review, and cancellation observations.
- Correct only reproduced in-scope product defects and record each disposition with its evidence or shortest manual verification procedure.

## 3. Work Summary
- Reused the acceptance evidence in Tasks 599, 602, and 604. Built the current Windows Hub and used the existing native probe, disposable Runner and Project fixtures, and authorized Computer Use. No production or Runner source changed.
- Verified Link folder selection and focus, Korean Review headings, and representative narrow Project Settings layout in the actual Windows Hub.
- Retained independent dispositions below for each native interaction, the Settings cancellation controls, and the prior audit results.

## 4. Validation Evidence
- **Link Existing Project, Windows verified.** The authorized successor acquired the fixture's `#32770` dialog, entered its existing folder and activated the selection. Windows then confirmed the exact dialog HWND was gone. A read-only accessibility check on the owned Hub process found the selected fixture path in the Project Folder field with keyboard focus. The probe's case-sensitive string check expected `Temp`, while Windows returned `temp`. A same-file check confirmed that both paths resolved to the same fixture directory. Task 604 already observed Link cancellation preserving the input, draft and interaction.
- **Project Settings narrow presentation, Windows verified for expanded Project Information.** At WebView widths of 522 and 462 CSS pixels, the content and scroll widths matched at 361 and 301 pixels. One Project Settings breadcrumb was visible at each width. The depth-one Company control was visible and inside the content panel. The fixture expected expansion to append a breadcrumb segment, but the actual expandable group rendered inline. This assertion stopped that fixture before Review.
- **First Windows probe disposition.** The executable build and ordinary native library check succeeded. The automated probe recorded the path comparison as unverified after timeout and confirmed release of its process, profile and desktop resources. The separate Windows accessibility and same-file observations above resolve the Link selection property. Probe `9f287384-b34f-4a04-9816-565fb1e0f8cd`, case `task-606-windows-acceptance`.
- **Nested Project Settings, Windows verified.** On Project Settings → Game → User Setup → Project Browser, one complete breadcrumb and the launcher remained visible at 522 and 462 CSS pixels. The content widths of 361 and 301 pixels matched their scroll widths. This exercises a nested Project view separately from Task 604's earlier narrow Workspace Review.
- **F7 Korean Review, Windows verified.** The same disposable Project draft displayed `변경 전`, `변경 후` and `설정 ID` after changing the Hub language. The values remained `Example Co`, `Task 606 Fixture Company` and `project.metadata.company_name`. The fixture stopped at Review without applying the change.
- **F9 Project Browser, Windows verified with a controlled launch adapter.** The active Project Browser setup action displayed an enabled Cancel action button. The cancellation returned the original launcher to its enabled state. The Windows WebView, Hub routing and disposable Runner were real. The fixture held the launch instead of starting an external browser.
- **F9 Browser Environment Recovery, Windows verified with a controlled preparation adapter.** The active recovery action displayed an enabled Cancel action button and returned to the enabled recovery launcher after cancellation. The scripted preparation made no changes to a real browser installation. Probe `2b0507a6-deba-4ea7-b4fe-45517fd14e6f`, case `task-606-browser-recovery-cancellation`. The case released its resources.
- **F9 Test Browser, Windows verified with a controlled launch adapter.** The active setup action displayed an enabled Cancel action button. Cancelling it restored the enabled launcher.
- **F9 recommendation, Windows verified with a controlled assessment.** While the isolated assessor was held, the Windows Settings draft reported busy and exposed no Cancel action button.
- **F9 Data Sheet, Windows verified with controlled folder validation.** While the isolated validator was held, the Windows Settings draft showed four disabled controls and no Cancel action button. The first fixture's assertion expected the Settings panel itself to advertise busy. The follow-up observed the disabled controls during the confirmed provider hold.
- The three follow-up observations are in probe `a9b63337-0649-4b6a-a18d-34eaddf3fc8a`, case `task-606-settings-cancellation-followup`. This case used independent disposable Project drafts, released its resources, and contacted no real browser, assessment provider, or Data Sheet service.
- The nested layout, Korean Review and Project Browser evidence is in probe `bc2b15d7-43d7-4325-8ac4-ae3ead26995f`. Both cases released their resources.
- **Request routing and boundaries.** Earlier controlled renderer checks verified staged Link and Reconnect values until Continue, exact origin and typed path continuations for the Settings and Data Sheet pickers, and zero traversal or mutation requests on cancellation. Task 602's Runner tests verified relocation staging, PR checkout containment, credential admission and discard semantics. The current Windows Link observation stopped before Continue. It establishes the field and focus, with the earlier instrumentation evidence carrying the no-traversal assertion.
- **New Project folder, prior Windows pass retained.** Task 599 observed cancellation retaining staged input. Task 602 observed actual folder selection, staging on the same draft and interaction, and focus restoration.

| Remaining picker property | Windows disposition and shortest manual check |
| --- | --- |
| Reconnect folder selection, cancellation, and focus | Unverified. Open Reconnect on a detached disposable Project, choose its registered folder, and check the staged field and focus. Browse again and cancel. Verify the value and focus survive without Continue. |
| Registration Data Sheet credential file | Unverified. In a disposable registration, open the Data Sheet Service Account browser and select a fixture JSON file. Check the credential continuation on the existing registration draft. Cancel a fresh browse and verify the same step and input remain. |
| Registration Data Sheet deployment folder | Unverified. On the draft's deployment path step, pick a disposable directory and check the resulting destination on the same draft. Cancel another browse and check that the prior destination remains. |
| Settings Project Folder relocation | Unverified. In disposable Project Settings, browse from Project Folder and select a directory. Verify that the path is staged for Review and the saved Project location is unchanged. Cancel a fresh browse and check the same field and focus. |
| Settings Git PR document | Unverified. In disposable Git Settings, select a Markdown file inside the checkout and check the PR document field. Cancel a fresh browse and verify the prior document and focus. |
| Settings Data Sheet credential file | Unverified. In the disposable Add-ons Data Sheet credential source, select a fixture JSON file and check the authoritative credential continuation. Cancel against the prior input and confirm no validation or replacement starts. |
| Settings Data Sheet deployment folder | Unverified. In the disposable Add-ons deployment editor, pick a directory and check the destination continuation. Cancel another browse and confirm the destination and originating draft are retained. |

- **Desktop blocker for the seven rows.** The one authorized successor was bound to the Link picker. That picker closed, and the provider released native input, desktop lease and worker. Runner's modal reselection at release requires a live original owner and a new selected modal. The closed Link dialog cannot supply that owner. These rows require fresh desktop authorization or the individual manual checks above. Leave Review, Apply and registration confirmation untouched when performing the checks.
- **Prior Project Management audit evidence retained.** F1–F4 and F8 retain the Windows registration, detached Reconnect, Unlink refresh, inline Project editing and rename/activity observations. F5 retains Windows breadcrumb localization alongside the geometry above. F6 retains earlier focus passes and the picker-specific findings here. F9 retains Windows queued Apply and scripted BuildWeave cancellation. F10 retains diagnostic event-order evidence from the controlled renderer and the resulting BuildWeave Details and Copy observations in Windows. F11 retains the Windows Workspace Apply, reopen, persistence, and Discard observations.
- **Consolidated disposition.** The open layout, Korean Review, Link selection and Settings cancellation availability properties have Windows observations. Seven picker families still require native selection, cancellation or focus checks as listed above. Earlier renderer and Runner protocol passes remain valid for their own boundaries.

## 5. User Verification Message
- Windows verified Link folder selection and focus return, two narrow Project Settings widths, and Korean Review headings with unchanged canonical values. The native picker table gives the shortest checks for each remaining modal.
- Use disposable Projects, files, and directories for those checks. On cancellation, compare the old field value and focus and confirm that no new operation or activity appears for the draft. On selection, inspect the staged field or its continuation before crossing any Review, Apply, registration, or credential boundary.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"606","task_workload_id":"98addabe0e3b4f95b86378bc6dc58b7a"}
<!-- TASK_END_RUNTIME_METADATA_END -->
