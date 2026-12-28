# Task Report

## Task Info
- Task Number: 933
- Task Title: Restore interim reporting in the desktop Hub and verify report transfer
- Task Title (KR): 데스크톱 Hub 중간 보고서 메뉴 복구 및 원문 전송 검증
- Summary: Fixed a command ID mismatch. Two desktop requests preserved the checkpoint. Authenticated interim and final reads matched the originals. Native clipboard equality remains unverified.
- Summary (KR): 명령 ID 불일치를 수정했습니다. 데스크톱에서 두 번 보고서를 생성해도 체크포인트가 유지됐고 인증된 중간·최종 보고서 조회 결과가 원문과 일치했습니다. 실제 클립보드 일치는 미검증입니다.

## Purpose
- Ensure users can generate reports from interrupted IssueRuns and reliably transfer their original contents to another agent through the desktop Hub.

## Work
- Reproduced on Windows at 36ccaac2 with staged Runner 5c34efaa. The recovered tab listed 12 reports and offered Resume. Its enabled, visible /report entry had ID issue_run.report, but RunnerCommands.tabCommand required report. The two simulated catalogs shared that error.
- Fixed src/hub/RunnerCommands.ts and both fixtures in tests/e2e/runner-tab-menu.spec.mjs. Work Control now matches the exact advertised pair for availability and dispatch. Resume, Finalize, session checks, receipts and request count are unchanged. Applied the AgentRunnerHub PROJECT_POLICY_INDEX.md retrieval policy using the existing authenticated observation.
- AgentRunnerHub root . at 36ccaac2 had no registered design domains. For web-app-ui the Runner tab Work Control menu generates reports. Foreground and historical Runner logs use ReportControls for direct and overflow access. RunnerReports and RunnerWorkspace retain per-page marks. No styling, Single Entry, shared bookmark or other Product changes. No specification impact. docs/implementation_specs/IMPLEMENTATION_SPEC_INDEX.md and runner_terminals.md already describe this behavior and test route.
- 실제 Runner가 제공한 명령 ID에 맞춰 메뉴 판정과 모의 테스트 두 곳을 수정했습니다. 기존 화면 구성과 보고서 식별·저장·전송 방식은 유지했습니다.

## Validation
- Windows 10.0.26200, console 1. Existing native-probe with temporary cases, owned nonactivating Tauri debug window, production Vite assets, WebView2 WebDriver DOM actions and screenshots, isolated app data, real Hub PTY and authenticated control. Disposable Git repository, Runner 5c34efaa66b6d6829cbcf4160ebe828de2dff6c3, scripted roles and Reporter. No live provider, packaged release or physical input claim.
- Interrupted ir-1 after Reporter terminal at final_cleanup_pending, before settlement. Twelve fixture /report calls preserved state.json exactly. Recovery changed only ownership. Work Control generated b1db932ede274539970e434ad45d73d8 and a56073f77f0140d99734ce5d0edf466e with accepted SUCCESS receipts. Displayed count rose to 13 then 14. Recovered state.json stayed byte-identical.
- Bookmark and first control both centered at x=931 CSS px with a 10 px gap. Six direct entries and eight overflow rows, 14 down to 7. Dismissed overflow 14 and direct 1 separately. After confirmed ownership release the isolated Runner harness resumed finalization with Success and zero additional Reporter calls. Restarted the Runner tab. All 15 records were discovered, both dismissals persisted, mint F appeared first and overflow showed 13 through 7. Reviewed interim.png and final.png under temp/native-probe/c94e3bcd-935e-488b-a719-6c013657fbd6. Probe exited 0 without force and released its listener.
- Used authenticated runner_feature issue_reports.read directly in the WebView. ID-bound chunks and SHA-256 matched original result_path bytes for both menu results and interim 1 (4,258 bytes each) and accepted final 5c27e72558c14cd2bc2c2d9f6149df33 (32,498 bytes). No reconstruction. This bypassed the copy click and clipboard plugin.
- TypeScript/Vite, Tauri build and ordinary library check passed. Three focused Chromium cases passed with simulated IPC for Korean and background menus, pending decisions, repeated actions, Resume and controls. Reused reports 929 and 931 for simulated write confirmation, failure, digest and reload coverage. Source byte checks passed for UTF-8, LF, unchanged surrounding bytes and git diff --check.
- Setup retries addressed a 240 s fixture timeout, “Canonical English catalog en.json is required”, “untracked direct command unit” for Runner and Codex commands and “Unknown or exited PTY” from shutil.SameFileError on the fixture Reporter agent_manifest.json. Extended setup time, supplied staged resources, indexed fixture commands and skipped redundant fixture definition installation. Both disposable installations and temporary scripts were removed.
- Windows Hub에서 메뉴 실행, 북마크 정렬, 더보기 순서, 개별 숨김과 탭 재시작 후 복원을 확인했습니다. 격리된 Runner에서 기존 위치부터 최종 처리를 완료했고 원문 바이트를 대조했습니다. 복사 성공 표시는 모의 환경에서만 확인했습니다.

## Findings
- Detach returned CONTROL_COMPLETION_TIMEOUT after releasing ownership. The pending list showed Error: REPORT_RECEIPT_UNAVAILABLE and then CONTROL_COMPLETION_TIMEOUT. Verified user_idle_detach and no current owner before continuing. A fresh tab connection restored discovery. The cause of the delayed acknowledgments remains unresolved. No report loss or confirmed reporting defect from this timeout.
- Only the shared interactive console was available. No Windows Sandbox, dedicated VM, isolated clipboard or macOS host was supplied. Docker Desktop was the only registered WSL distribution. Did not repeat report 931’s CreateWindowStationW failure “PermissionError [WinError 5] 액세스가 거부되었습니다” or read/write the shared clipboard. Native direct and overflow copy clicks, successful write indicators and original-text readback require a dedicated Windows session with an isolated clipboard and disposable run. Authenticated Hub control is Windows-only. macOS presentation needs its own host.
- 분리 후 응답 시간 초과 원인은 미확인입니다. 공유 클립보드는 건드리지 않았습니다. 실제 복사 버튼과 완료 표시, 원문 일치 검증에는 클립보드가 격리된 Windows 세션이 필요합니다.
