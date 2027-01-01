# Task Report

## Task Info
- Task Number: 996
- Task Title: Verify WG5 report controls and capacity in the Windows Hub
- Task Title (KR): Windows Hub의 WG5 보고서 버튼과 표시 한계 검증
- Summary: The unbadged final report needs the same 4px focus clearance. No capacity fix was needed. WG5 remains open for isolated Windows clipboard verification.
- Summary (KR): 배지가 없는 최종 보고서도 포커스 표시를 위해 4px이 필요해 표시 개수는 수정하지 않았습니다. 격리된 Windows 클립보드 검증이 남아 WG5를 종료할 수 없습니다.

## Purpose
Close the remaining WG5 validation gaps following commit 432b940bb88050b31da68d553fdcf220cbf7ab5c.

## Work
- Reviewed 432b940b and report 995. Used temporary observations in the existing IssueRun completion probe and report-controls.mjs. No confirmed capacity defect or product correction. Native copying remains unverified.
- 432b940b와 보고서 995를 확인하고 기존 IssueRun 완료 프로브와 report-controls.mjs에 임시 측정을 추가했습니다. 표시 개수 결함이 확인되지 않아 제품을 수정하지 않았습니다. 네이티브 복사는 미검증입니다.
- AgentRunnerHub/PROJECT_POLICY_INDEX.md had no matching retrieval change. No specification impact under docs/implementation_specs/IMPLEMENTATION_SPEC_INDEX.md. RunnerReports.ts, ReportControls.tsx and reportControls.css retain the runner_terminals.md selection, ordering and delivery contracts.

## Validation
- Windows 11 Pro 26200 x64, Tauri 2/WebView2 at 125%. Ran npm run test:native:probe with temporary report observations in issue-completion-toast, notifications disabled and a nonactivating disposable profile. The Hub Brief composer submitted ir-1 to isolated Runner e4e43bfb. Scripted roles and Reporter supplied fixture data. The reporting service reserved and ran three interim reports, then finalization produced the final. Authenticated issue_reports.list delivered the controls through RunnerReports. These runs do not test toast behavior.
- Windows 11의 격리된 Tauri 2/WebView2에서 실제 Hub 입력창과 인증된 보고서 목록 경로를 사용했습니다. 테스트 역할과 Reporter로 중간 보고서 3개와 최종 보고서를 생성했습니다.
- [Final alone](../temp/996-native.png) and [mixed rail](../temp/996-mixed.png) passed in native runs 299d365f and 6a310ebd. Bookmark and reports measured 36×36 with 19×19 SVGs and 10px gaps. Mint final had no F or other badge. English title and aria-label agreed on Copy report, Final report, date, ir-1 and Not copied. [Live overflow](../temp/996-live-open.png) showed 3 then 2 with a scrollbar clear of page actions.
- 실제 화면에서 책갈피와 보고서 버튼은 36×36px, 아이콘은 19×19px였습니다. 민트색 최종 버튼에 외부 배지가 없었고 영어 툴팁과 접근성 이름이 일치했습니다. 더보기에는 3번과 2번 순으로 표시됐습니다.
- Constrained the WebView log before settlement. [235px](../temp/996-final-short.png) showed 1, 2 and More (2), 36×36 and 19×19, in passing run c3a53f1c. [236px](../temp/996-terminal.png) showed all four at y=124/170/216/262 with actions at 302. Later idle samples lost the rail and cannot establish capacity. Run a26959eb failed a separate trigger assertion when resizing removed the three-report trigger before sampling. Preserved that failure and fixed the measurement by setting 235px before arrival.
- 네이티브 로그 높이를 제한하자 235px에서 1·2번과 더보기(2), 236px에서 네 개가 모두 보였습니다. 크기 변경 중 더보기 측정이 실패해 원본을 보존하고 보고서 도착 전에 높이를 고정해 재검증했습니다.
- [Focused Chromium test](../test-results/web-app/fce6d990-d808-4b48-b81c-2bf42af35cd1/report/index.html) passed both last-button types at 235/236px and e1488237 passed at 235.5/236.5. Preserved 9c6d0c69 where a temporary 270px cap blocked the second 271px setup. Removed that conflicting resize. Four buttons end at 58 + 144 + 30 = 232px. The 2px outline plus 2px offset reaches 236px even without a badge. The badge reached 235px. The 18px dismiss button ends 12px below the top. Tab, Escape, page-action hit testing, dismissal and ordering passed. Restored temporary test edits byte-for-byte.
- Chromium에서 마지막 버튼의 배지 유무와 관계없이 같은 경계를 확인했습니다. 버튼 하단 232px에 포커스 여백 4px이 필요합니다. 닫기, 키보드 이동, 페이지 버튼 접근과 순서를 확인하고 임시 테스트 변경을 원복했습니다.

## Findings
- WG5 remains open. The Windows console shares the clipboard. The composer fixture replaces and restores it, and no dedicated clipboard session or Windows Sandbox was available. Left it untouched. Only the simulated bridge verified two exact writes of `  원문\r\nresult-0\n` and [before/after](../test-results/web-app/fce6d990-d808-4b48-b81c-2bf42af35cd1/report/index.html) inline feedback without an external badge. In an isolated Windows session, repeat native issue_reports.read → Tauri writeText twice, compare Unicode readback including whitespace and line endings and capture the copied final. Real window resizing and trusted keyboard focus remain unverified because the probe used nonactivating DOM interaction and log sizing.
- 콘솔 클립보드를 공유하므로 사용자 클립보드에는 접근하지 않았습니다. 한글·공백·줄바꿈을 포함한 두 번의 쓰기와 복사 후 내부 체크 표시는 모의 브리지에서만 확인했습니다. 별도 Windows 세션에서 실제 복사와 읽기 비교, 복사 후 화면, 창 크기 변경과 키보드 포커스 확인이 필요합니다.
