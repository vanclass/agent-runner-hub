# Task Report

## Task Info
- Task Number: 906
- Task Title: Restore startup stars across Runner tabs
- Task Title (KR): Runner 탭 간 시작 기본값 별표 동작 복구
- Summary: Healthy tabs can inspect and save defaults after another Runner times out. Returning to Hub refreshes saved choices on demand. The account menu uses the existing failure banner.
- Summary (KR): 다른 Runner에서 시간 초과가 발생해도 정상 탭에서 시작 기본값을 조회하고 저장할 수 있습니다. Hub로 돌아오면 필요한 설정을 다시 조회하고 계정 메뉴 오류는 기존 배너로 알립니다.

## Purpose
- A failed startup-account change in one Runner can leave startup stars unusable across otherwise independent Runner tabs. Users must retain access to valid shared preferences and be able to recover through normal interaction without redundant manual controls.

## Work
- Native Local Control marks an expired feature request outcome unknown. After a failed set and failed readback, startupDefaults.ts deleted the confirmed record and retained the error by installation and setting. StartupStars.tsx skipped keys with errors. Its shared pending check also stopped later dependencies. Missing startup Account evidence removed eligible models and their tuning options. Disabled stars lost hover through the existing CSS.
- Confirmed values still share the installation key. Provider and mode are global. Account, Model, Reasoning and Fast use the Provider ID. Inspections serialize within a connection because native feature admission can retire prior receipts. Independent connections can make progress. An open menu tracks attempted records, so renders do not retry failures. Replacement of the record rejects late results. Authenticated session checks, revisions, coordinated writes and explicit effort choice remain. A failed write retires uncertain evidence and requests inspection without replay.
- Silent external saves could leave a valid-looking entry indefinitely. Window focus now marks evidence for the next relevant open list, including an already open list. Connection gaps retain confirmed values and independent inspections. RunnerSession continues forwarding authenticated observations and settings commands. No timer, notification assumption or new store.
- AgentRunnerHub at the Product root had no registered design domains at 6d51fa81. The web-app-ui surfaces are Runner and Single Entry Quick Settings, account menu and status feedback. No approved concept mapping applies. RunnerQuickSettings.tsx uses Quick Config feedback and suppresses an existing observation timeout. SingleEntryQuickSettings.tsx uses Single Entry status. QuickSettings.tsx no longer renders duplicate error text or the inspection button. Removed the English and Korean labels. The retired view has no live control. RunnerAllocation still reads the shared saved mode. Session checkmarks and Hub persistence remain separate.
- Applied AgentRunnerHub PROJECT_POLICY_INDEX.md and runner_information_retrieval_policy.md. Updated the existing startup-default section in docs/implementation_specs/runner_session_config.md for inspection ownership and refresh. The index already routes to this owner and tests/e2e/startup-defaults.spec.mjs.
- 설치 단위 오류와 대기 상태 때문에 계정 조회가 막혀 모델, 추론, Fast 별표도 비활성화됐습니다. 확인된 값은 공유하고 조회는 연결별로 관리합니다. 창 복귀 시 필요한 값만 갱신하며 실패한 저장은 재실행하지 않습니다. 중복 오류와 조회 버튼을 제거하고 기존 상태 표시를 사용합니다.

## Validation
- npm run test:e2e -- startup-defaults.spec.mjs passed all 16 Chromium cases. In two tabs with saved first, the bridge simulated CONTROL_COMPLETION_TIMEOUT on set second and the follow-up inspect. Verified one banner, no inline error or inspect button, recovery on reopen and reconnect, and no write replay. The healthy tab showed hover feedback, enabled stars and submitted and displayed Model, Reasoning, Fast and Account changes separately. Checked session selection stability, Model effort prompt, unsupported choices, conflict, Provider isolation, global mode and Single Entry.
- Delayed reads could neither block another Runner's save nor overwrite it. An unrelated delivery gap preserved a pending read. A terminal Account change retired an in-flight result. These are browser interactions with simulated native receipts, not a reproduction of a physical transport timeout.
- Isolated integration passed in Chromium with a temporary adapter. Separate Python Runner processes used the settings_boolean command Runner fixture, authenticated control_pair pipes and real startup_defaults.inspect/set against one disposable installation. The first inspection returned first. A standalone Runner saved second. After a window focus event and normal account menu opening, the next inspection returned second with the writer's exact revision. Only the filled star changed, with no Hub restart or Hub mutation. The adapter supplied the saved value and revision to the browser fixture. The installed Tauri bridge and physical OS focus transfer remain unverified. Final browser regression exercised the same focus path with simulated data after the delivery-gap adjustment.
- Initial TypeScript check caught a required callback on the retired view. Made it optional for that read-only consumer. Final tsc --noEmit, Git diff checks and exact UTF-8 LF edit comparisons passed. A recursive cleanup command was blocked before execution. Removed only individually verified fixture files and empty directories.
- Chromium 16건을 통과했습니다. 시간 초과 후 정상 탭의 네 가지 별표 동작, 배너 중복 방지, 연결 복구, 늦은 응답 무시를 확인했습니다. 격리한 Runner의 실제 저장과 재조회 결과를 브라우저에 연결해 별표 변경을 확인했습니다. 설치형 데스크톱 브리지와 실제 OS 포커스 전환은 검증하지 않았습니다.

## Findings
- npm run test:i18n failed on one unlocalized minigame attribute in DesignSelection.tsx and eight unused project and restart keys. The same checker returned the identical nine errors on HEAD inputs. Left unrelated catalog cleanup out of scope.
- 번역 검사에서 기존 오류 9건이 동일하게 재현되어 이번 변경 범위에서 제외했습니다.
