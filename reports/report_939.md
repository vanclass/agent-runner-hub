# Task Report

## Task Info
- Task Number: 939
- Task Title: Verify multiline selection in the Windows Hub terminal
- Task Title (KR): Windows Hub 터미널의 여러 줄 선택 검증
- Summary: The black-theme highlight and text remained visible on all four selected rows in WebView2. No product changes were needed.
- Summary (KR): WebView2 검은 테마에서 선택한 네 줄 모두 강조 배경과 글자가 보였습니다. 제품 변경은 필요하지 않았습니다.

## Purpose
- The selection rendering defect was reproduced and corrected in Chromium, but its resolution on the Windows desktop Hub remains unverified.

## Work
- Used npm ci and the native probe’s managed Tauri preparation to build d6a79de5. Ran the Hub in an isolated, nonactivating Windows x64 WebView2 window with the existing Runner transport fixture supplying PTY output. Removed the temporary case. Reused report 938’s Chromium results.
- 기존 네이티브 프로브로 Hub를 빌드하고 격리된 Windows WebView2 창에서 실행했습니다. 설치된 Runner 없이 기존 PTY 모의 출력으로 검증했습니다. 임시 검증 코드는 삭제하고 938번 보고서의 Chromium 결과를 재사용했습니다.

## Validation
- The first synthetic drag omitted the click count and started no selection. With detail 1 on mouse down, a 12-step DOM mouse drag through xterm selected Ordinary, 한국어 English, Standard0 and Standard1. The WebView2 capture at 125% scale showed readable white, gray and red glyphs over blue (#2b3c54) on black (#111214). The solid rectangle defect did not recur.
- In a 79 × 19 pixel sample inside each selected row, 1,058–1,127 pixels matched the highlight and 301–401 had at least one channel above 155 for blue or 145 for red or green. Local probe capture and evidence are under `temp/native-probe/630b01af-4f45-4301-bbfd-ae2dd93d3229/selection939/`.
- 첫 모의 드래그는 클릭 횟수가 빠져 선택이 시작되지 않았습니다. 클릭 횟수를 1로 지정한 뒤 실제 Hub의 xterm에서 DOM 마우스 이벤트로 네 줄을 선택했습니다. 125% 배율의 WebView2 캡처에서 각 행의 파란 배경과 흰색, 회색, 빨간색 글자를 확인했습니다. 한글과 영문 모두 읽을 수 있었고 글자가 가려지는 결함은 재현되지 않았습니다.
