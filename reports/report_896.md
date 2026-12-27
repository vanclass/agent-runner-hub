# Task Report

## Task Info
- Task Number: 896
- Task Title: Prioritize work commands and move Runner tabs to new domains
- Task Title (KR): Runner 탭 메뉴의 작업 명령 우선 배치 및 새 도메인으로 이동
- Summary: Work commands now appear first. In Custom mode, moving a tab to a new domain opens inline naming and keeps the move on Escape.
- Summary (KR): 작업 명령을 메뉴 상단에 배치했습니다. 사용자 지정 모드에서 탭을 새 도메인으로 옮기면 이름 편집이 시작되며 Esc를 눌러도 이동은 유지됩니다.

## Purpose
- Make work-related commands easier to access and allow users to organize Runner tabs without separately creating a destination domain before moving a tab.

## Work
- Reordered populated groups in src/hub/RunnerTabMenu.tsx and kept Close Tab separate and last. Sidebar.tsx and HubContextMenu.tsx show the localized plus action after existing Custom destinations, including when it is the only choice.
- RunnerNavigation.ts owns allocation, capture validation and placement. It publishes the completed move once through RunnerSessions. Sidebar defers row autofocus to the existing heading editor. Command eligibility, process behavior and storage format are unchanged.
- Updated existing docs/implementation_specs/runner_navigation.md and runner_terminals.md for placement, naming and menu order. The IMPLEMENTATION_SPEC_INDEX.md routes still apply. Updated the corresponding renderer and native probe expectations.
- Checked the AgentRunnerHub PROJECT_POLICY_INDEX.md. Its retrieval policy did not apply. The Product design lookup listed no registered domains for the Hub menu, flyout or heading editor. Catalog discovery reported PROJECT_SOURCE_GENERATION_STALE at D:/Codex/agent-workspace. No configuration change was needed.
- 사용자 지정 도메인의 생성과 탭 이동을 기존 탐색 경로에서 한 번에 저장하도록 했습니다. 기존 이름 편집기와 메뉴를 재사용하고 관련 명세와 테스트를 갱신했습니다.

## Validation
- npm run test:e2e passed 15 focused Chromium cases across custom-domains, navigation, runner-navigation-drag, runner-tab-menu and work-notifications. The first run exposed row autofocus closing the editor. The corrected flow passed alone and in the final set.
- Verified full and omitted groups, separators, final Close Tab, keyboard focus, all three display modes, existing destinations, single and multiple Custom domains, both languages and viewport fit. Enter and Escape preserved the expected names, membership, empty source and reload order.
- Menu and drag checks retained the selected Runner, terminal identity, running status and draft. The menu case also retained its attachment. Stale captures produced no extra navigation writes. These checks used the renderer transport fixture. Native probe syntax passed. No native or live workloads ran.
- npm run build passed after resolving an initial UUID parameter type mismatch with a shared domain allocator. Vite warned about chunk size. git diff --check and UTF-8/LF checks passed.
- npm run test:i18n failed its complete catalog assertion. Running checkCatalogs against HEAD inputs and current inputs produced identical diagnostics with one additional translated key.
- Chromium 집중 테스트 15건과 빌드가 통과했습니다. 편집기 포커스 문제를 수정한 뒤 이름 확정과 취소, 탭 상태 유지, 저장 후 복원을 확인했습니다. 전체 번역 검사에서는 변경 전과 동일한 오류 23건이 발생했습니다.

## Findings
- The catalog checker reports the minigame attribute in DesignSelection.tsx and 22 unused project, restart and execution activity keys. These existing diagnostics are outside the menu change. Review the attribute and dynamic key coverage separately.
