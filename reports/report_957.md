# Task Report

## Task Info
- Task Number: 957
- Task Title: Verify stopped Runner tabs across a native Windows Hub relaunch
- Task Title (KR): Windows Hub 완전 종료 및 재실행 후 러너 탭 중지 상태 검증
- Summary: Passed. The stopped tab stayed disconnected until Start while the other tab launched normally.
- Summary (KR): 검증 통과. 수동 중지 탭은 직접 시작할 때까지 연결되지 않았고 다른 탭은 정상적으로 자동 시작됐습니다.

## Purpose
- 추후 이어서 작업을 하겠지만 당장은 사용하지 않으니 다시 시작하기 전까지 러너가 차지하는 메모리를 정리하기 위한 용도야.

## Work
- Reused the Windows native probe, its afterRestart lifecycle and the installed Runner. A temporary background case renamed and reordered two tabs, set Park 957 to Issue Run and stopped it through the idle tab's context menu. No production changes were warranted.
- 기존 Windows 네이티브 프로브로 두 탭의 이름과 순서를 바꾸고 Park 957을 Issue Run으로 설정한 뒤 유휴 상태에서 탭 메뉴로 중지했습니다. 제품 코드는 변경하지 않았습니다.

## Validation
- PASS on Windows x64. Invocation 7a4bb9b3-34dc-4f0a-bf7f-d153b45db87a retained hub-native-zj3Jlr/app-data and its WebView2 storage across both processes. The hidden probe issued the tray exit event and accepted Hub confirmation. PID 52424 exited normally by 08:09:52.771 UTC on 2026-12-30. PID 35704 launched at 08:09:54.712 UTC. Both exited with code 0, without force, and released their listeners. The fixture removed the profile.
- Rendered order and UUIDs matched across launch. Live 957 (7f5cedbf-e7ae-4f3e-8542-a05217a4fa40) came first, then Park 957 (d61c58a8-7865-4a52-9a29-5b5d0919deff). Park's saved record and preferences matched, including launchOnOpen=false, provider, account identity, model and mode.
- Before exit, Park PTY 1 terminated. Live PTY 0 completed /help and standby 2 remained. In the new process Live started automatically on PTY 0 and completed /help. PTY 1 was the independent standby. Selecting Park left its Stopped marker and null session intact. Start connected Park in 9.34 s on the next sequential PTY 2, generation 3. Both earlier generations remained unchanged. Issue Run restored and /help request 26 completed with accepted status and rendered /troubleshoot output.
- Earlier probe attempts read mode choices too soon and assumed PTY assignment order. Waiting for enabled options and using observed tab bindings resolved those errors. One immediate /help run timed out checking mode afterward. The passing rerun observed Task Run change to Issue Run before submitting /help. The earlier timeout's cause remains undetermined.
- 동일한 격리 저장소에서 Hub 정상 종료 후 새 프로세스로 재실행했습니다. 두 탭의 ID·이름·순서와 중지 탭 설정이 유지됐습니다. Live는 자동 연결됐고 별도 대기 러너가 있었습니다. Park는 선택만으로 연결되지 않았으며 직접 시작 후 Issue Run 복원과 /help 실행을 확인했습니다. 앞선 즉시 명령 실행 시 모드 확인 시간 초과의 원인은 확정되지 않았습니다.
