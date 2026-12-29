# Task Report

## Task Info
- Task Number: 943
- Task Title: Compact recovery decisions in Workload Management
- Task Title (KR): 워크로드 관리의 복구 대화상자 개선
- Summary: The dialog leads with the workload title and status, keeps warnings visible and puts technical evidence behind a disclosure. One eligible candidate needs only the recovery action.
- Summary (KR): 제목과 상태를 먼저 보여 주고 경고는 펼치지 않아도 확인할 수 있습니다. 기술 정보는 필요할 때 펼치며 복구 가능한 후보가 하나면 복구 버튼만 누르면 됩니다.

## Purpose
- The current recovery dialog exposes deeply nested technical fields and long internal identifiers by default, making ordinary recovery decisions difficult and consuming most of the available dialog space.

## Work
- All History routes selected rows through WorkloadRowActions and actions.resolve. WorkloadManagementWindow still owns each queued request, scope, cancellation and batch flag. Its request-keyed WorkloadDecisionDialog uses HubModal for focus and dismissal. WorkloadCandidates now owns the summary, choice, CandidateEvidence disclosure and fixed footer for Recover, Reissue and Force Publish (Settle). These operations already used the same resolution branch. Other dialogs and direct candidate-list actions are unchanged.
- The sole deliverable row is selected without execution. For multiple choices native radios retain the original row object, avoiding reconstruction from titles, abbreviated IDs or display order. The action callback passes it through execute and useWorkloadOperations with the original ID. RunnerWorkloadDelivery still allocates automatically. RunnerWorkloadAction and WorkloadConfirmation retain operation fields and prompt correlation. No protocol, history or rotation changes.
- Checked AgentRunnerHub PROJECT_POLICY_INDEX.md. Its retrieval policy did not apply because discovery and Runner requests are unchanged. Reviewed the extraction and imports for duplicate selection state and stale call sites. No compatibility wrapper was needed.
- 전체 기록에서 복구·재발행·강제 게시가 공유하던 후보 화면을 분리했습니다. 원본 후보와 요청 ID를 그대로 전달하고 작업별 명칭, 확인 절차, 자동 Runner 배정을 유지했습니다. 본문만 스크롤되며 하단 버튼은 계속 보입니다.

## Validation
- The isolated Windows workload-management probe passed before and after the final localization edits. In the background WebView it checked the disposable workload ID, status, collapsed evidence, width, horizontal fit, footer geometry and dismissal. Final native evidence is under temp/native-probe/d8ca8268-1e38-48f7-a62c-4c156c6dad3f. Native delivery and foreground desktop focus were outside this probe.
- Windows 격리 검사도 최종 변경 후 통과했습니다. 임시 워크로드로 식별자, 상태, 상세 정보 접힘, 화면 폭, 하단 버튼 위치와 닫기를 확인했습니다. 실제 복구 실행과 바탕 화면 포커스는 이 검사에 포함되지 않았습니다.
- npm run build passed with the Vite chunk-size warning. Focused Chromium runs passed 13 Workload Management cases and 14 entry, placement, replay and rotation cases. The first warning assertion matched both summary and evidence. Scoping it to the visible warning fixed that test, which passed alone and in the final set.
- Compared Chromium captures of the same single-row fixture. The previous 520 × 521 px dialog repeated the title and exposed a 96-character generation with Recover beside the tree. The 590 × 312 px revision showed the title once, secondary ID and mode, eligibility, stage and time, a closed disclosure and adjacent Cancel and Recover buttons. At 480 × 360 in Korean dark mode the body scrolled with no horizontal overflow, a 320-character nested value remained selectable and the footer stayed fully visible. Escape returned focus to the row. Clipboard contents were not independently read.
- Simulated replies exercised a single action by keyboard, a mixed result, blocked Issue Run, partial discovery and two same-title candidates. Arrow selection delivered the second exact reference and retained the operation ID and original confirmation token. Also checked batch cancellation and completion, Reissue and Settle fields, automatic placement and retained history. No live workload was recovered.
- 빌드와 Chromium 집중 검사 27건이 통과했습니다. 단일 후보 화면 높이가 521px에서 312px로 줄었습니다. 한국어 좁은 화면에서 상세 값 선택, 하단 버튼 접근과 포커스 복원을 확인했습니다. 모의 응답으로 후보 전달, 요청과 확인의 연결, 일괄 처리 및 기록 유지를 검증했습니다.
