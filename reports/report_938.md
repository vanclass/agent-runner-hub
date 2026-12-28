# Task Report

## Task Info
- Task Number: 938
- Task Title: Restore readable multiline selection in the Runner terminal
- Task Title (KR): Runner 터미널의 여러 줄 선택 텍스트 가독성 복구
- Summary: Selected text stays visible over the existing highlight in both themes. Ordinary rows keep layout and size containment.
- Summary (KR): 두 테마 모두 기존 선택 배경 위에 글자가 보입니다. 일반 행의 레이아웃 및 크기 격리는 유지했습니다.

## Purpose
- Dragging across multiple lines in the black theme produces a solid selection rectangle that completely obscures the selected text, preventing users from reading what they selected.

## Work
- Confirmed the stacking hypothesis in the Hub Chromium fixture. With the same four-line drag, layout containment trapped xterm’s raised spans (z-index 2) below its opaque selection layer (z-index 1). Size containment alone restored ordinary, Korean and ANSI glyphs. Limiting that change to rows with a direct xterm-decoration-top child gave the same result.
- In hub.css only those rows now use size containment. The terminal palettes, selection and copy handlers, and mixed output’s native DOM selection are unchanged. Extended the existing PTY theme test to inspect highlight and glyph pixels per row and compare the deselected crop with the original.
- Hub에서 같은 네 줄을 선택해 비교한 결과, 행의 레이아웃 격리가 만든 쌓임 맥락 때문에 xterm 글자가 선택 배경 뒤에 가려졌습니다. 글자를 위에 그리는 행만 크기 격리를 유지하도록 수정하고, 각 행의 배경과 글자 및 선택 해제 후 원래 화면을 검사하도록 테스트를 확장했습니다.

## Validation
- Six distinct focused Chromium cases passed via npm run test:e2e. PTY theme and geometry covered theme changes, copying and selection retention on resize. Log viewport checks covered drag-copy into the draft, clipboard preservation, search and retained scrollback copying. The mixed-output case retained its selection across new output.
- The original black-theme capture was solid blue. Corrected captures showed all four rows during active and inactive selection and after switching to light. Deselecting restored the exact original crop. Temporary mixed-output captures showed readable plain and ANSI text in both themes. Chromium hid the native highlight on focus transfer while the text stayed readable and the range survived the theme change. Removed temporary probes.
- Verified UTF-8, LF and unchanged Korean CSS comments. Checked AgentRunnerHub PROJECT_POLICY_INDEX.md. Its request and retrieval policy did not apply.
- Validation used the Hub renderer with fixture PTY output. Separate Windows WebView2 appearance remains unverified. The native terminal case needs an installed Runner root and lacks a multiline drag capture. No installation was supplied for this task.
- Chromium 집중 테스트 6건이 통과했습니다. 검은 테마의 단색 사각형을 재현한 뒤 수정 후 포커스 이동과 밝은 테마 전환 시 글자와 강조 표시를 확인했습니다. 선택 해제 후 원본과 일치했고 크기 변경 시 선택 유지, 복사, 끌어다 놓기도 통과했습니다. 혼합 출력은 두 테마에서 읽을 수 있었고 테마 전환 후 선택 범위가 유지되었습니다. 설치된 Runner 경로와 여러 줄 드래그 캡처가 필요한 별도 Windows WebView2 검증은 수행하지 않았습니다.
