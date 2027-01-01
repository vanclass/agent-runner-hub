# Task Report

## Task Info
- Task Number: 990
- Task Title: Windows WebView2 timeline gesture verification
- Task Title (KR): Windows WebView2 타임라인 제스처 검증
- Summary: Middle double-click restored the full timeline. Native Shift+wheel and middle drag remain unverified because the available controls cannot deliver them. No production change was needed.
- Summary (KR): 가운데 버튼을 두 번 클릭해 전체 타임라인을 복원했습니다. Shift+휠과 가운데 버튼 드래그는 도구에서 지원하지 않아 미검증으로 남겼습니다. 제품 변경은 필요하지 않았습니다.

## Purpose
Confirm that timeline navigation gestures verified in Chromium also work reliably in the actual Windows WebView2 video editor.

## Work
- Used the existing isolated Hub probe and Computer Use with a regenerated 20-second H.264 fixture matching #989. Reused its Chromium and visual evidence. The AgentRunnerHub policy index had no matching retrieval rule.
- In src/hub/videoEditor/viewport.ts the handler compares pointer-up event timestamps directly. The 837 ms in #989 was the delivered release spacing, already outside the 500 ms limit. The exact source of delay within delivery is unknown. No editor defect was reproduced. Handling, thresholds and design remain unchanged.
- 기존 Hub 격리 테스트와 Computer Use에서 #989와 같은 조건으로 다시 만든 20초 H.264 영상을 사용했습니다. 기존 Chromium 및 화면 검증 결과를 재사용했습니다. 편집기는 버튼 해제 이벤트의 시각을 직접 비교합니다. 이전 837ms는 전달된 입력 간격이며 전달 과정 중 어느 단계에서 지연됐는지는 확인되지 않았습니다. 제품 결함이 재현되지 않아 입력 처리와 기준값, 디자인을 유지했습니다.

## Validation
- **Middle double-click passed.** A native wheel action zoomed the WebView2 timeline to 56.1231% width starting at 21.9384%. Two consecutive middle clicks at the same point produced trusted button-1 releases at 124774.5 and 125120 ms, 345.5 ms apart. The viewport indicator cleared and the original 2–18 s ruler ticks returned across the full 20 s edit. Playback stayed at 0 s. Desktop input and the probe settled.
- **Shift+wheel unverified.** No combined input was issued. Scroll has no modifier field and key actions release Shift before returning. Horizontal scroll alone cannot establish Shift handling. Pan, playback and selection preservation remain unobserved.
- **Middle drag unverified.** Drag is left-only. Middle click cannot hold the button across movement. No drag was sent, so panning, selection, seeking and browser auto-scroll remain unobserved.
- **가운데 버튼 두 번 클릭 통과.** 확대 후 표시 폭은 56.1231%였습니다. 같은 위치에서 345.5ms 간격으로 버튼 해제가 전달되자 전체 20초 범위와 기존 눈금이 복원됐고 재생 위치는 0초였습니다. 입력 권한을 해제하고 테스트를 종료했습니다.
- **Shift+휠 미검증.** 휠에 보조 키를 지정할 수 없고 키 동작 종료 시 Shift가 해제됩니다. 조합 입력을 보내지 못해 이동과 재생 위치 및 선택 유지를 확인하지 못했습니다.
- **가운데 버튼 드래그 미검증.** 드래그는 왼쪽 버튼만 지원하며 가운데 클릭은 이동 중 누른 상태를 유지할 수 없습니다. 입력을 보내지 못해 이동과 선택·탐색·브라우저 자동 스크롤 발생 여부를 확인하지 못했습니다.
