# Task Report

## Task Info
- Task Number: 935
- Task Title: Shared diagnostic banners for Single Entry and Runner tabs
- Task Title (KR): 단일 입력과 러너 탭의 진단 배너 통합
- Summary: Single Entry now uses Runner controls for log diagnostics. Each view retains its own disclosure and dismissal state.
- Summary (KR): 단일 입력 로그 진단에 러너 배너를 적용했습니다. 각 화면의 펼침 및 닫기 상태는 독립적으로 유지됩니다.

## Purpose
- Provide consistent, dismissible and readable error notifications across Single Entry and Runner tabs while eliminating the separate permanent warning paragraph above Single Entry history.

## Work
- AgentRunnerHub at the project root, web-app-ui, revision 2434b1ca2dacf2084ca71bf8e07b4a59dcdda114. No domains are registered, so neither Single Entry history nor Runner output has an assigned concept. Both follow the requested Runner banner. The Workspace AgentRunnerHub PROJECT_POLICY_INDEX.md had no matching retrieval policy because request paths stayed unchanged.
- HubLogView now renders RunnerStatusStack above history with alert semantics. Removed the permanent paragraph, its CSS and combined translations. Separate English and Korean summaries prevent repeated consequences in expanded details. Existing Runner notices keep their fallback, retained output, recovery actions and history.
- Hub owns one HubLog across view changes. Its diagnostic state feeds its own transient RunnerStatusNotifications store at queue settlement. Each rejection object identifies a new occurrence. A blocking issue replaces the warning. Each logical Runner tab retains its own store in RunnerTerminalPresentation. No wrapper, log submission from dismissal, retry or persistence change. Resize observation keeps the latest row visible while following. The bookmark stays inside the history viewport.
- Updated docs/implementation_specs/hub_logs.md through IMPLEMENTATION_SPEC_INDEX.md to explain notification lifetime and priority. The existing Runner terminal routes still apply. Coverage is in tests/e2e/hub-log*.spec.mjs, tests/e2e/runner-auto-recovery.spec.mjs and tests/native/webdriver/hub-log.mjs.
- 단일 입력의 고정 경고 문구와 전용 스타일을 제거하고 공통 배너를 연결했습니다. 요청이 끝날 때 발생 건별로 알림을 만들며 저장 차단 문제가 우선합니다. 기록 보존, 대기열, 복구 및 입력 전달 방식은 유지했습니다.

## Validation
- TypeScript/Vite production build and the Hub log completion test passed. Chromium with simulated IPC passed all 24 focused cases (d74c1894-30ef-4817-83f4-21f6374cc48f). Shared controls matched in computed font, alignment, height, padding and gap. Verified keyboard toggling and dismissal, accessible names, Korean switching, narrow wrapping, bookmark position, paging and scrolling, retained termination output, diagnostic history and recovery. Single Entry and two Runner tabs retained independent expansion and dismissal through background events and switches.
- Rejections showed one warning with operation and field. Subsequent confirmed rows appeared. Dismissal survived redraw, resize, unmount and new appends. A new rejection of the same field appeared collapsed. Using request identity avoids both suppression by code and reappearance on render. An unknown bridge result paused recording with restart guidance and no replay. A write error displaced the rejection, protected the prior rows and kept pending work after dismissal. No rejected payload appeared.
- Windows Rust hub_log:: tests passed 9/9, including invalid requests, malformed history, forced write and prune failures with byte preservation. The first attempt could not verify an active build lock. Retried after normal release. These are disk tests. Uncertainty and blocking banner presentation were exercised through simulated responses.
- The first native presentation probe failed the bottom check after restart. A subsequent WebDriver timeout led to batching the same 450 fixture writes. The same last row was 26 CSS pixels out of view after window display. A controlled resize reproduced the failure in Chromium. Ignoring early scroll clamping passed Chromium but still failed on WebView2, where scroll arrived after layout callbacks. HubLogView now follows on the next frame while the reader is at the bottom. Both Windows cases passed with tracing (4539deab-f046-4ee0-b72b-f109d329717b). Removed the trace and added settled measurements for each state.
- npm run test:i18n failed. An explicit interpolation argument list fixed the new rejection message error. The remaining 20 diagnostics match HEAD exactly using the same catalog checker. Git diff whitespace and localized byte preservation checks passed.
- Final Windows Tauri/WebView2 hub-log and hub-log-presentation both passed and released their isolated resources. Evidence is under temp/native-probe/947e22ac-29d8-4355-a30b-e1bb303b270c. Inspected normal.png, collapsed.png, expanded.png and dismissed.png in temp/native-probe/hub-log-Xn7ThL. These local captures show the actual nonactivating Hub with controlled invalid appends and subsequent confirmed rows. The visible history measured 430 CSS px collapsed, 400 expanded and 476 dismissed with zero top gap. The single 38 px header kept its 13 px font and revealed the safe operation and code below the divider. All settled states followed the bottom within 1 px. Restart preserved ordering and formatting across 459 to 460 records. Runner visual comparison used Chromium. Native captures cover the rejection path only.
- 크로미엄 모의 테스트 24건과 Windows 저장소 테스트 9건을 통과했습니다. 요청 거부 후 정상 기록, 같은 코드의 새 알림, 탭별 닫기 상태, 미확인 결과 안내, 저장 오류 시 기존 기록 보호를 확인했습니다. 창 크기 변경 중 최신 행을 놓치는 문제도 수정했습니다.
- 실제 Windows WebView2에서 두 검사를 통과했습니다. 기록 영역은 접을 때 430px, 펼칠 때 400px, 닫은 후 476px였고 상단에 빈 공간이 남지 않았습니다. 실제 배너 캡처는 요청 거부 사례이며 미확인 및 저장 실패 화면은 모의 응답으로 확인했습니다.

## Findings
- The existing catalog check still reports the minigame attribute in DesignSelection.tsx and unused Godot, project run and worker restart keys. They do not involve the banner catalogs. Review these separately before removing any dynamically selected keys.
- 기존 번역 검사에서 배너와 무관한 속성 및 미사용 키 20건이 남았습니다. 동적 참조 여부를 별도로 확인해야 합니다.
