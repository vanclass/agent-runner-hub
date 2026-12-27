# Task Report

## Task Info
- Task Number: 908
- Task Title: Desktop Hub startup account synchronization after focus returns
- Task Title (KR): 데스크톱 Hub 포커스 복귀 후 시작 계정 동기화 검증
- Summary: The native Hub moved the saved star from first to second, kept first selected and sent no preference writes. No product change was needed.
- Summary (KR): 데스크톱 Hub에서 시작 계정 별표가 first에서 second로 옮겨지고 현재 선택은 first로 유지됐습니다. Hub의 저장 요청이 없어 제품을 변경하지 않았습니다.

## Purpose
- The previous implementation verified real Runner preference changes through a temporary browser adapter, leaving actual desktop focus restoration and native Hub synchronization unverified.

## Work
- Continued report_906 on Windows using the existing focus-required Tauri probe, its private WebView2 profile and a disposable Runner staged from 344e50aaed02. The Provider fixture supplied test catalog and account status data. A temporary observer counted startup requests at the Runner handler and delegated to the original implementation. A separate command_runner process used authenticated control_pair pipes for real preference reads and writes.
- Verified the Runner tab’s Quick Settings account menu. The existing focus listener and native inspection worked. No change to shared startup defaults, other menus, persistence or presentation was justified. Removed temporary helpers and captures. The AgentRunnerHub policy index required no retrieval policy for verification alone.
- 기존 네이티브 프로브에서 Hub 프로필과 Runner 설치를 격리했습니다. 계정 상태와 모델 목록에는 테스트 데이터를 사용했고 실제 설정 저장과 조회는 인증된 Runner 경로로 수행했습니다. 동기화 결함이 없어 제품 코드는 유지하고 임시 도구와 화면 캡처를 삭제했습니다.

## Validation
- Desktop PASS (probe 771c2f23). Computer Use focused Hub PID 49160, HWND 185014028. A native click opened Account. Receipt 25 returned first and the WebView showed ★ first, ☆ second with first checked. Closed the menu. Foreground moved to test HWND 74325332 and the WebView reported focus false before and after the external write.
- Persistence PASS. Separate Runner PID 34656 inspected first, set second once and read back second. On return to the same Hub HWND, OS foreground and WebView focus agreed. An ordinary menu click produced accepted startup_defaults.inspect receipt 26 for second, matching the writer’s revision bcae494ecc08… in the same authenticated session and generation. The Hub Runner recorded two account inspections and zero sets. No restart or manual refresh occurred.
- Visible result PASS. WebView captures showed gold fill moving to second while the checkmark, trigger and session stayed on first. Both stars remained enabled, in the tab order and hit-testable at their centers. No star was clicked. Input, process, listener and profile cleanup succeeded.
- Native regressions PASS. The Provider interaction case terminal-startup-default switched task-run to issue-run and restored task-run. The first startup-defaults run timed out waiting for Runner connection. A standalone rerun passed with fresh startup direct-run. The initial combined test command remains failed.
- Setup recovery included extending only the temporary control client’s five-second response budget, rebuilding after Windows denied executable replacement during concurrent use, and separating a PowerShell warning from window identification. The disposable installation lacked Codex App Server metadata for version and model checks. Neither was needed for authenticated account preferences.
- 실제 Windows 포커스를 다른 테스트 창으로 옮긴 동안 독립 Runner가 first에서 second로 한 번 저장하고 재조회했습니다. 같은 Hub 창에 복귀해 계정 메뉴를 열자 저장 리비전이 일치했고 금색 별표만 second로 이동했습니다. 현재 세션과 체크 표시는 first였으며 두 별표 모두 활성 상태였습니다. Hub 계정 조회는 2회, 저장은 0회였습니다. Provider 사례는 통과했고 초기 연결 시간 초과가 발생한 startup-defaults도 단독 재실행에서 통과했습니다.
