# Task Report

## Task Info
- Task Number: 956
- Task Title: Stop and start an idle Runner in the same Hub tab
- Task Title (KR): Hub 탭을 유지한 채 유휴 러너 종료 및 시작
- Summary: Added explicit stop and start with retained pages and settings. Verified process replacement through the Windows Hub and workspace restoration in Chromium.
- Summary (KR): 페이지와 설정을 보존하는 러너 종료 및 시작 기능을 추가했다. Windows Hub에서 프로세스 종료와 새 프로세스 시작을, Chromium에서 작업 공간 복원을 확인했다.

## Purpose
- 추후 이어서 작업을 하겠지만 당장은 사용하지 않으니 다시 시작하기 전까지 러너가 차지하는 메모리를 정리하기 위한 용도야.

## Work
- RunnerReplacement now owns shared termination, drain, handoff and startup. Restart and crash recovery retain their readiness and failure policies. RunnerSessionRestarts excludes conflicts and stopped tabs from restart scheduling. RunnerSession checks live activity again before termination, independently of draft, assignment eligibility and tab removal.
- RunnerReplacement에서 종료, 출력 처리 완료, 표시 객체 인계 및 시작을 공통 처리한다. 재시작과 장애 복구의 판정은 유지했다. 종료 직전 실행 상태와 충돌 여부를 다시 확인하며 초안이나 준비된 첨부만으로 차단하지 않는다.
- RunnerSessions binds each successor to the existing tab. RunnerWorkspace distinguishes an intentional stop through a stopped selection snapshot and launchOnOpen. RunnerTerminalPresentation keeps xterm, readers and page state in memory. Rebuilding from text would lose formatting and image bindings. Explicit start uses existing selection and recovery owners. Cold reopening retains the existing history limits.
- 탭과 터미널 표시 객체를 유지하고 작업 공간에는 수동 종료 상태와 선택 설정을 저장한다. 텍스트로 화면을 재구성하지 않아 서식과 이미지 연결을 보존한다. 시작 시 기존 설정 및 복구 경로를 사용하며 Hub 재실행 시 기록 보관 범위는 그대로다.
- Applied AgentRunnerHub PROJECT_POLICY_INDEX.md and runner_information_retrieval_policy.md. Reused existing activity and Work checks. Updated docs/implementation_specs/IMPLEMENTATION_SPEC_INDEX.md, runner_terminals.md and runner_session_config.md for the changed lifecycle and selection rules, linked to src/hub and focused renderer and native tests.
- 프로젝트 정책에 따라 기존 활동 및 작업 조회 경로를 재사용하고, 구현 명세와 색인에 수동 종료와 설정 복원 범위를 반영했다.

## Validation
- Windows native Hub passed npm run test:native:probe with runner-pool. In invocation 74964712-e3bf-4c97-a1c9-b22076e3fe98 the selected PTY 0 terminated, only standby 1 remained, and explicit Start created PTY 2 on the same tab. The independent standby remained usable. The draft and help scrollback survived and /help produced an accepted receipt and additional output. Evidence came from native job settlement, PTY observations and the Hub UI. No separate OS PID or memory sampling was performed.
- Windows 실제 Hub에서 선택한 PTY 0 종료 후 예비 1만 남았고 명시적으로 시작하자 같은 탭에 PTY 2가 연결됐다. 초안과 이전 출력, 새 명령 수락 및 출력 추가, 예비 러너 재사용을 확인했다. 네이티브 작업 종료 판정과 PTY 관찰을 사용했고 별도의 OS PID 추적과 메모리 측정은 하지 않았다.
- Focused Chromium batches passed 49, 16 and 7 cases with overlap. The simulated bridge covered mixed pages, Markdown, images, scrolling, search, copy, enlargement, styled output, submission, staged files, settings, Korean actions, completion URL and trigger, recovery and reload, Single Entry, global and scheduled restart, tab removal, standby, active work, overlap and both failure paths. Fixed missing stopped-model display and updated menu order and keyboard expectations after initial failures. Rechecked the affected cases.
- Chromium에서 모의 브리지를 사용해 여러 페이지, 서식, 이미지 확대, 스크롤, 검색과 복사, 제출, 첨부, 설정, 한국어 메뉴, 완료 URL과 트리거, 복구와 재열기, 자동 배정과 재시작, 탭 제거, 예비 러너, 실행 중 차단과 실패 처리를 확인했다. 종료 상태의 모델 표시 누락과 변경된 메뉴 순서에 맞춰 화면 및 테스트를 수정한 뒤 재검증했다.
- The native pool probe exercises a live installation and command flow. It does not recreate rich fixture content, force native failures or relaunch Hub with retained storage. Those observations remain renderer-level. The production frontend build, diff checks and changed specification links passed.
- 네이티브 풀 검사는 실제 설치와 명령 경로를 다룬다. 복합 콘텐츠, 강제 실패, 저장 데이터를 유지한 Hub 재열기는 해당 검사에서 재현하지 않아 화면 모의 검증 범위로 한정한다. 프런트엔드 빌드, 변경 차이 및 명세 링크 검사는 통과했다.

## Findings
- npm run test:i18n failed. The same catalog checker returned identical lists of 45 errors on HEAD and the changed sources, including the minigame placeholder in DesignSelection.tsx and dynamically addressed keys. None concerned the four new locale keys. Catalog-wide cleanup is outside this change.
- 전체 번역 검사에서 변경 전후 동일한 오류 45개가 확인됐다. 기존 minigame 입력 안내와 동적 키 등이 원인이며 새 번역 키 4개는 포함되지 않았다. 관련 없는 번역 정리는 이번 범위에서 제외했다.
