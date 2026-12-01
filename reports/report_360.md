# Session Report

## 1. Task Info
- Task Number: 360
- Task Title: Protect Runner tabs with unresolved work
- Task Title (KR): 미해결 작업이 있는 러너 탭 닫기 보호
- Summary: Require confirmation for unresolved Runner work and update the existing tab close dialog in Korean and English.
- Summary (KR): 미해결 러너 작업을 보호하도록 닫기 확인을 적용하고 기존 대화상자의 한국어 및 영어 표시를 개선합니다.

## 2. Work Plan
- Derive the removal decision from existing RunnerSession work and control observations and carry it through RunnerView to both Sidebar entry points.
- Update the existing localized dialog while preserving preference storage, focus, cancellation, and the session-owned close operation.
- Extend focused browser regressions and exercise the isolated native Hub probe for actual dialog presentation when supported.

## 3. Work Summary
- RunnerSession combines existing control, Work inventory, delivery and recovery evidence to decide whether removal requires confirmation. Verified idle and terminal work follow the existing preference, including tabs with only unsent text or selected attachments.
- Trash and middle-click share the Sidebar removal handler. The existing dialog shows the target separately from the localized title, explains active or unknown work, and focuses the neutral action. Escape and cancellation restore focus to the invoker without retiring the tab. Confirmation calls the existing session close owner once.
- Updated the existing Runner terminal and Hub preference specifications for the changed behavior. Checked the AgentRunnerHub project policy index. The change adds no Runner information retrieval or request path.

## 4. Validation Evidence
- All 23 focused Chromium removal tests passed. They exercised both entry points, preference persistence, verified idle and terminal work, unresolved and unknown work, cancellation without new reads or close calls, exact-tab removal, and workspace write-failure retention. Korean and English layout checks included the 460 px dialog and width adaptation at a 360 px viewport. [Browser report](../test-results/web-app/e15afd7c-6d06-4b2b-9dbe-77323c2f53fa/report/index.html)
- The isolated Windows Hub probe passed with the existing preference off and the fixture IssueRun active. The displayed English dialog measured 460 × 276.6 CSS px with 38 px buttons, right-aligned actions, and initial DOM focus on Keep tab open. The native window remained nonactivating, and the probe reported a clean process exit and listener release. [Windows capture](../temp/native-probe/b0bddc64-4d02-42c9-a0b4-174e3e3ab86b/runner-removal-presentation/renderer.png) · [Native evidence](../temp/native-probe/b0bddc64-4d02-42c9-a0b4-174e3e3ab86b/runner-removal-presentation/evidence.json)
- TypeScript, JavaScript syntax, patch whitespace, and four native-probe infrastructure tests passed. Changed text retained UTF-8 and LF.
- Two dark-theme preferences tests failed at the Notification Sounds hover step on both the task checkout and an isolated export of the starting revision. Catalog validation reported the same three unused keys on both revisions. The baseline test artifacts remain under the ignored task temp directory after the command tool rejected recursive cleanup.

## 5. User Verification Message
- With removal confirmation off, use trash or middle-click on a running Runner. The dialog should show that Runner under Target tab and focus Keep tab open. Escape leaves the tab and work intact. A verified idle tab closes directly with the same preference.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"360","task_workload_id":"5c237a84ec414c0a9e34099dff05c3fc"}
<!-- TASK_END_RUNTIME_METADATA_END -->
