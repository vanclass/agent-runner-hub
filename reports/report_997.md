# Task Report

## Task Info
- Task Number: 997
- Task Title: Verify native Windows Hub report delivery, copying and resizing
- Task Title (KR): Windows Hub의 보고서 전달, 복사 및 창 크기 변경 검증
- Summary: Final delivery and a native resize passed without activation. Copying, copied feedback and keyboard focus remain unverified because the console is shared.
- Summary (KR): 포커스를 가져오지 않고 최종 보고서 전달과 실제 창 크기 변경을 확인했습니다. 공유 콘솔에서 복사, 완료 표시 및 키보드 포커스는 미검증입니다.

## Purpose
Resolve the remaining native Windows verification debt from Task 996 without repeating completed WG5 work.

## Work
- Reused [Task 996](report_996.md) geometry and capacity evidence. Preserved the 4px focus clearance and calculation. No product defect reproduced. AgentRunnerHub/PROJECT_POLICY_INDEX.md had no matching retrieval change.
- Temporarily observed the existing issue-completion-toast case with popups and sound off. Restored the test byte-for-byte. No product edits, new harness, capacity rerun or regression suite.
- 작업 996의 측정 결과를 재사용해 4px 포커스 여백과 표시 개수 계산을 유지했습니다. 알림을 끄고 기존 테스트에 추가한 관찰 코드를 원복했습니다. 제품 결함은 재현되지 않았습니다.

## Validation
- Windows 11 Pro 26200, Tauri 2/WebView2 at 125%. The focused native probe passed. Hub Brief submission to disposable Runner e4e43bfb used scripted roles and Reporter. IssueRun finalized and the production report list delivered the non-sensitive ir-1 final. This run did not test notifications.
- [Native evidence](../temp/native-probe/af2474c4-0e13-4bab-9f0d-6c11c0dcb65f/issue-completion-toast/evidence.json) and [resized Hub](../temp/native-probe/af2474c4-0e13-4bab-9f0d-6c11c0dcb65f/issue-completion-toast/renderer.png). SetWindowPos resized the same owned window on first nonactivating display. Client size changed from 1000×700 to 946×702 CSS px. The 36×36 final moved from x=910 to 856.4, stayed clear of page actions and retained matching title and accessible name ending in Not copied. No tick or F badge. Foreground unchanged, clean exit.
- Windows 11에서 격리된 Runner와 테스트 Reporter로 생성한 ir-1 최종 보고서가 실제 Hub에 도착했습니다. 처음 창을 뒤에 표시할 때 너비가 1000에서 946으로 줄었고 36×36 버튼은 페이지 이동 영역과 겹치지 않았습니다. 복사 전에는 체크나 F 배지가 없었고 전경 창도 바뀌지 않았습니다.
- Task 996 simulated two exact writes of `  원문\r\nresult-0\n` and inline completion. Its Chromium keyboard checks and native log sizing remain separate evidence.
- 작업 996의 한글·공백·개행 보존 및 버튼 내부 완료 표시는 모의 복사 결과입니다. Chromium 키보드 검사와 네이티브 로그 높이 측정도 기존 범위에서만 인정했습니다.

## Findings
- Windows listed only services and active console session 1. No authorized separate desktop, VM or private clipboard launcher was available. The disposable profile isolates app data. The composer fixture reads, replaces and restores the shared clipboard, so it was excluded. No clipboard access.
- With a private Windows clipboard, repeat issue_reports.read → Tauri writeText twice and compare each Unicode readback with the source including Korean, spaces and CRLF/LF. Capture the inline tick and absence of external check and F badges after success. All remain unverified.
- Trusted keys require foreground acquisition on this host. A separate input desktop with enough reports for overflow is needed for Tab and Escape across copy, dismiss, More, overflow and page actions. The single-final resize did not exercise overflow.
- 서비스와 활성 콘솔 세션 1만 확인됐습니다. 별도 데스크톱이나 전용 클립보드를 제공하는 실행 환경이 없어 공유 클립보드에 접근하지 않았습니다. 격리 후 두 번의 실제 복사와 한글·공백·줄바꿈 대조, 버튼 내부 체크 및 외부 체크·F 배지 부재를 확인해야 합니다. 별도 입력 화면에서 보고서를 충분히 생성해 복사·닫기·더보기·목록·페이지 이동 간 Tab과 Escape 동작도 확인해야 합니다.
