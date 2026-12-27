# Task Report

## Task Info
- Task Number: 900
- Task Title: Verify Runner termination menus and retry in Windows WebView2
- Task Title (KR): Windows WebView2에서 러너 종료 문제 메뉴와 재시도 검증
- Summary: Retired and standby Runner menus passed. Retry settled the original process. Dismissal hid the entry without terminating it. No code changes were needed.
- Summary (KR): 종료 문제 목록의 기존 탭과 예비 러너 메뉴가 모두 정상 작동했습니다. 재시도는 원래 프로세스를 종료했고 탭 닫기는 프로세스를 유지한 채 항목만 숨겼습니다. 코드 수정은 필요하지 않았습니다.

## Purpose
- The reported termination-problem context menu failure was observed in the desktop Hub. Task 899 passed its focused Chromium coverage but only syntax-checked the updated native menu probe. Confirm the affected interaction on the supported desktop host.

## Work
- Ran the unchanged `retained-tab-menu` case in `tests/native/webdriver/runner-tab-menu.mjs`. Used the same isolated native suite for a one-time standby check. The fixture refused the first close on each owned PTY. Standby setup invoked the Hub’s standby restart path without restarting external workers.
- No product or probe defect reproduced. No specification impact on `docs/implementation_specs/IMPLEMENTATION_SPEC_INDEX.md`, `native_automation.md` or `runner_terminals.md`. The existing case, owners and behavior remain unchanged.
- 기존 네이티브 테스트와 같은 격리 환경에서 예비 러너도 확인했습니다. 테스트 소유 PTY의 첫 종료만 거부하도록 설정했습니다. 제품과 테스트에서 결함이 재현되지 않아 코드와 명세를 유지했습니다.

## Validation
- Passed `npm run test:native:probe -- --case retained-tab-menu --runner-root D:/Codex/agent-workspace`. The context event was cancelled, Copy received focus, Escape restored row focus and Shift+F10 reopened the menu. Copy, Retry, Duplicate and Close appeared in order. Retry removed the row.
- Passed the supplemental standby check twice within one displayed Hub. Both rows showed the diagnostic without terminal action buttons. The context menu offered Copy, Retry and Close. Escape closed it and restored row focus. ContextMenu and Shift+F10 reopened it.
- Retry called the original handle on attempt two. PTY 0 left the native registry and the row disappeared. For PTY 1, Close named the standby in the confirmation. Cancel kept the row. Confirm hid it with only the initial refused close recorded and the same process generation still live.
- Both nonactivating WebView2 hosts released their resources and listeners. Local evidence is in `temp/native-probe/567265b6-6c28-4b0b-8e1c-b43b88a469f8/retained-tab-menu/evidence.json` and `temp/native-probe/96b417b7-d7f5-460f-855d-494ed5b2d10c/retained-tab-menu-standby/evidence.json`.
- Input used WebView DOM events and document focus. Physical input and OS foreground focus were not tested. Reused task 897’s settlement checks and task 899’s 43 Chromium fixture passes for unchanged state, URL and settings behavior.
- Windows WebView2에서 우클릭 이벤트와 키보드로 메뉴가 열리고 Esc로 행에 초점이 돌아왔습니다. 예비 러너에는 복제와 터미널 중복 버튼이 없었습니다. 재시도로 PTY 0과 행이 사라졌습니다. PTY 1은 닫기 취소 시 행이 유지됐고 확인 후에도 추가 종료 요청 없이 같은 프로세스가 살아 있었습니다. 두 호스트 모두 정리됐습니다. 입력과 초점은 WebView 내부에서 확인했습니다.
