# Task Report

## Task Info
- Task Number: 889
- Task Title: Runner tab commands for unresolved termination
- Task Title (KR): 종료 문제에 러너 탭 메뉴 적용
- Summary: Retained entries now offer duplicate, eligible workload export and retry from the Runner menu. Dismissing a diagnostic leaves the session available until cleanup.
- Summary (KR): 종료 문제 항목에서 러너 탭 복사, 가능한 최근 워크로드 내보내기와 종료 재시도를 제공합니다. 메시지를 닫아도 종료가 확인될 때까지 설정과 기록이 유지됩니다.

## Purpose
- Users need a consistent way to inspect unresolved Runner termination, reuse retained settings, export recent work and retry termination without redundant buttons, misleading dismissal actions or the browser's default context menu.

## Work
- Sidebar and RunnerTabMenu use HubContextMenu for the invoking cleanup session. The shared command groups omit unavailable actions. RunnerSessions copies the retired selection snapshot, name and URL with trigger through ordinary allocation. RunnerNavigation uses the former position and mode, with the first Custom domain as fallback if the original is gone.
- Export uses the captured selection and installation, including from a live attachment checkpoint. Reading that snapshot avoids extra Runner queries or reactivating the retired tab. RunnerPool still owns retry, progress and settlement. Its dismissal guard protects removed tabs while allowing distinct restart failures to be dismissed.
- RunnerStatusStack omits the repeated title and exposes dismissal without an empty expansion. RunnerSession previously rejected dismissal without a tab record. It now lets the notification store dismiss the message locally. No process or automatic recovery changes.
- Applied AgentRunnerHub/PROJECT_POLICY_INDEX.md and runner_information_retrieval_policy.md. The root Product had no registered web-app-ui concepts for the sidebar, menu or terminal diagnostics. Updated the existing closing and domain deletion contracts in docs/implementation_specs/runner_terminals.md and runner_navigation.md. The existing index routes still apply.
- 보관 항목의 메뉴는 선택된 다른 탭과 무관하게 동작합니다. 중복 진단과 인라인 버튼을 없앴고, 종료 확인과 자원 해제는 기존 RunnerPool이 담당합니다.

## Validation
- TypeScript and Vite built successfully. The focused Chromium batch passed 17 cases, the checkpoint and draining case passed, and five shared diagnostic and restart checks passed, including three strengthened or repeated restart cases.
- Chromium verified Korean and English menu content, group order, separators, icons, workload subtitle, focus, Escape and missing groups. Export submitted ir-889 while another session was selected. Live attachment exported original-session from the checkpoint and suppressed retry during output drain. Late Exit removed an open menu.
- The copy used a fresh tab and PTY with independent settings, no draft or recovery, the saved account and model, Issue Run, Exact target, URL and Send Revision. Checks covered message-only dismissal, title-only and detailed diagnostics, retained output and paging, failed retry, duplicate attempts, settlement, domain deletion and restart dismissal.
- Windows WebView2 retained-tab-menu passed in 2ffd99e3-2f9b-4d25-a1c6-aa8262b6e438. The isolated nonactivating probe injected one refusal on the mounted PTY. Synthetic contextmenu was cancelled, Escape restored focus, Shift+F10 reopened the menu and native retry cleared the entry. Physical mouse input and a naturally occurring native teardown failure were not exercised. Report 885 supplies unchanged recovery evidence.
- npm run test:i18n failed. Running the same checker against HEAD and current sources produced the same 23 findings. git diff --check passed. Localized edits retained UTF-8, LF and unchanged Korean CSS comments.
- 브라우저에서 메뉴 구성과 키보드 동작, 설정 복사, 내보내기, 재시도, 메시지 닫기, 출력 처리와 지연 종료를 확인했습니다. 격리된 Windows WebView2에서 합성 이벤트 취소와 실제 PTY 재시도가 통과했습니다. 번역 검사 오류 23건은 변경 전과 같습니다.

## Findings
- The catalog checker flags minigame in DesignSelection.tsx and 22 unused Project, restart and execution activity keys. None involve the changed strings. These remain outside this menu change.
- Source inspection initially used Get-Content on locales/ko.json (Windows could not find the path) and rg on tests/native/webdriver/installation*.mjs (Windows error 123, invalid filename syntax). Corrected lookup used src/hub/locales/ko.json and a directory search with a file glob.
- 번역 검사에서 기존 미번역 속성 1건과 미사용 키 22건이 확인됐습니다. 이번 변경 범위 밖이라 유지했습니다.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"889","task_workload_id":"a65bbbd0fe4b472b90be4fc77716f626"}
<!-- TASK_END_RUNTIME_METADATA_END -->
