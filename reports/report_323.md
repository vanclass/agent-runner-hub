# Session Report

## 1. Task Info
- Task Number: 323
- Task Title: Single Entry Runner placement and sidebar consistency
- Task Title (KR): Single Entry Runner 배치 및 사이드바 일관성 개선
- Summary: Show newly assigned tabs in the requested Run Mode and align sidebar add controls and tab tooltips.
- Summary (KR): 새 탭을 요청한 실행 모드에 표시하고 사이드바 추가 버튼과 탭 도움말을 정리한다.

## 2. Work Plan
- Trace captured Run Mode through fresh launch, spare promotion and retired reuse. Apply temporary placement before publication and reconcile it through the existing submission flow.
- Align add controls with Runner rows and use the full Runner name for the row tooltip. Preserve accessible status and sidebar interactions.
- Extend focused browser regressions for placement, failure, admission and rendering. Update the affected implementation specification and record the observed results.

## 3. Work Summary
- Single Entry passes the captured Run Mode into fresh launch, spare promotion and retired reuse before the new tab is published. RunnerNavigation owns temporary placement by tab UUID. Single Entry settles it after the existing configuration and work preparation flow using verified settings or the existing affinity fallback.
- The placement override is held in memory. Confirmed settings, reuse eligibility and work-history evidence remain with their existing owners. The assignment reuses the existing configuration and submission requests.
- Domain add buttons share the Runner rows' 36px height, width, horizontal alignment and 6px corners. The plus is 22px, with the existing Light and Black styling and domain spacing.
- Runner tab tooltips show the full current name, including when the row truncates it. The status marker inherits the name and keeps its accessible status label. Removed the obsolete English and Korean tooltip strings and updated the Runner navigation and Single Entry implementation specifications.
- Checked the AgentRunnerHub project policy index and its Runner information retrieval policy. Placement uses authenticated data already obtained by submission and adds no Runner requests.

## 4. Validation Evidence
- Chromium rendered a promoted Issue Run spare in Task Run on its first observed publication and kept it there through a held configuration apply, held reference preparation, dispatch and confirmed start. Exactly one configuration apply and one unchanged instruction reached the fixture. During configuration, saved affinity was Issue Run and history was empty. History gained Task Run after confirmed start.
- A failed apply returned the same tab to verified Issue Run, restored the draft and produced zero work submissions or executed modes. The fresh and retired allocation checks observed only the requested domain, and ten reuse-policy cases passed across unified and by-mode views.
- Rendered domain add controls matched the row width, position and 36px height. The tests checked the 22px plus, 6px corner radius, 10px domain spacing, and Light and Black colors including hover. Hovering the status marker resolved to the full name of the truncated tab and then to its new name after rename. Focus, drag ordering, removal, preference restore and adjacent navigation checks passed.
- Final focused Chromium batch at `test-results/web-app/9a75a451-5d27-4528-a2d5-c2c5bc969cb4` recorded 50 passes and three failures. All three reproduced at baseline `71e9e96` with the same assertion outcomes. The spare test expected five inventory reads and saw four, the replacement test expected a config receipt and saw none, and the confirmation test expected a retained Hub log entry and saw none.
- An earlier batch recorded 37 passes, 12 failures and three unrun cases at its time limit. Its retired test passed after the setup waited for verified idle readiness before closing. The close-dialog case passed on the final run. Eight legacy exclusion cases failed on the same configuration-inspection message while waiting for command delivery. The suspended case reproduced that result on the baseline. The command path never receives provisional placement, and the dedicated reuse-policy checks passed.
- The TypeScript/Vite build and all four localization checks passed. Diff checks found no whitespace or line-ending drift. The Korean CSS comments remain byte-for-byte intact and the obsolete Korean localization line was removed without changing the other entries. The command policy rejected recursive cleanup of the ignored baseline fixture under `temp/task-323-baseline`.

## 5. User Verification Message
- No manual verification is required for the browser checks. The fixture exercised the production Hub UI with synthetic Runner responses. Live Runner execution and the packaged desktop tooltip popup were outside the observed evidence.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"323","task_workload_id":"9a668d428b0d4eaea484ea5e4a9a7d47"}
<!-- TASK_END_RUNTIME_METADATA_END -->
