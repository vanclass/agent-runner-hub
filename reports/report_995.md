# Task Report

## Task Info
- Task Number: 995
- Task Title: Align bookmark and report controls and correct short-window capacity
- Task Title (KR): 책갈피와 보고서 버튼 정렬 및 짧은 창의 표시 개수 수정
- Summary: Both controls use 36px buttons and 19px icons. Copied reports show an inline check. The rail fits complete controls above page actions.
- Summary (KR): 두 버튼을 36px, 아이콘을 19px로 맞췄습니다. 복사 표시는 아이콘 안에 넣고 페이지 이동 영역 위에 온전히 들어가는 버튼만 표시합니다.

## Purpose
Improve the visual consistency of bookmark and report controls and eliminate redundant circular badges on copied reports.
Preserve report discoverability, reliable clipboard behavior and usable control placement across supported viewport sizes.

## Work
- Shared the bookmark, gallery and report size in hub.css. Kept the gallery icon secondary. ReportControls.tsx and reportControls.css retain mint, localized final names and tooltips, remove F and draw a check inside the copy or overflow icon. Only interim numbers and overflow counts remain outside. RunnerReports, clipboard delivery and banner state are unchanged.
- 책갈피·갤러리·보고서 크기를 통합하고 갤러리 아이콘 크기는 유지했습니다. 최종 보고서의 민트색과 현지화된 이름·도움말을 보존하고 F를 제거했습니다. 복사·더보기 아이콘 내부에 체크를 표시하고 바깥에는 중간 번호와 더보기 개수만 남겼습니다.
- Reproduced report-controls.mjs:105 before edits. Four reports yielded two direct buttons and a trigger for 10s. A one-step resize across responsive padding changes requested 250px but produced a 644×269.5px log at (238,56). Page actions started at y=291.5, leaving 235.5px. The 30px bookmark at +12 and 10px gap put the 36×128 rail at +52. Four 36px controls with three gaps ended at +226. The old formula required +236 by charging a trailing gap.
- 변경 전 250px 요청에서 실제 높이는 269.5px, 페이지 버튼 전까지는 235.5px였습니다. 4개가 보이려면 기존 계산상 236px이 필요해 2개와 더보기가 표시됐습니다. 반응형 여백 변화와 마지막 간격 중복 계산이 원인이었습니다.
- The test now targets rendered height. With the larger bookmark the rail starts at +58. Four slots need 58 + 144 + 30 + 4 = 236px including badge overhang. A 250px log with 34px reserved fits three slots. The test crosses the measured four-slot threshold by one pixel. Shared search offsets now resolve on siblings. Short-window padding used 18px while panel positioning assumed 28px, putting the bookmark 6px inside the expanded panel. Both now use the actual inset.
- 변경 후 시작점은 58px이며 배지 돌출부 4px를 포함해 4칸에 236px이 필요합니다. 높이 250px에서는 페이지 영역 34px을 제외하고 3칸이 들어갑니다. 검색창과 크기 변수를 공유하고 작업 패널과 6px 겹치던 여백 계산을 고쳤습니다.
- Checked AgentRunnerHub/PROJECT_POLICY_INDEX.md. No retrieval policy applied. No specification impact under docs/implementation_specs/IMPLEMENTATION_SPEC_INDEX.md. The ordering, overflow and bookmark contracts in runner_terminals.md and hub_preferences.md remain accurate for ReportControls.tsx, WorkCompletionUrlSettings.tsx and their report-controls.mjs and work-completion-url.spec.mjs tests.

## Validation
- Chromium passed all 17 focused tests in the final run. The first theme-switch check left the parent menu open. Closing it restored pointer access. Added and passed the expanded operation-panel regression after observing x=666 against a 660px boundary.
- Chromium 최종 회귀 테스트 17개가 통과했습니다. 테마 변경 후 상위 메뉴가 클릭을 막던 테스트를 수정했고, 작업 패널 경계 660px을 넘어 666px까지 나오던 문제도 재검증했습니다.
- Checked 36×36 controls, 19×19 icons, center alignment, 10px gaps, 250px, adjacent capacity thresholds, 80px compact layout, 680px window, scroll anchoring, banner expansion and collapse, gallery, scrollbar, search and page selection. Verified all four report states, exact repeated writes including spaces, Korean and CRLF/LF, pending, unavailable access, failure/retry, ordering, keyboard focus, Escape, dismissal, restoration and tab/page isolation.
- 크기와 정렬, 짧은 창의 경계, 스크롤·배너·갤러리·검색·페이지 이동을 확인했습니다. 중간·최종 보고서의 복사 전후, 공백·한글·줄바꿈 보존, 반복 복사, 대기·접근 불가·실패 복구, 순서·키보드·닫기·복원·탭과 페이지 분리를 검증했습니다.
- Inspected the [original rail](../temp/995-before.png) and the [125% Chromium captures](../test-results/web-app/142d7953-70b3-4022-b665-fde5cec6039b/report/index.html) before the panel fix. The [final run](../test-results/web-app/2a049415-bfdf-4e25-bd88-3cc5f9690666/report/index.html) regenerates report-250, report-compact, final-uncopied and final-copied as Playwright attachments. These links are local to this checkout.
- The native probe first lacked a saved installation. With the installed Runner root, the TypeScript/Vite build, Windows Tauri build, library check and hub-modal-interactions passed, including bookmark save, dismissal and focus. Real IssueRun report glyphs and report clipboard delivery on Windows remain unverified. The renderer used a simulated bridge. Checked UTF-8, LF, Korean comments and git diff --check. Updated tuning comments for shared size and badge clearance.
- 변경 전 화면과 125% 렌더링을 비교했습니다. 새 프로필에 설치 경로가 없어 기존 Runner 경로로 재시도한 결과 Windows 빌드와 책갈피 저장·닫기·포커스 검증이 통과했습니다. 실제 Windows 보고서 표시와 클립보드 전달은 미검증이며 렌더러에서는 모의 브리지를 사용했습니다. UTF-8, LF, 공통 크기와 배지 여백의 한글 주석을 확인했습니다.
