# Task Report

## Task Info
- Task Number: 968
- Task Title: One-time Runner settings changes by Provider
- Task Title (KR): Provider별 러너 설정 일괄 변경
- Summary: Added a Runner menu dialog that applies selected settings concurrently to existing tabs and prepared standby sessions and reports verified results.
- Summary (KR): 러너 메뉴에서 기존 탭과 준비된 예비 러너에 선택한 설정을 동시에 적용하고 확인된 결과를 볼 수 있습니다.

## Purpose
- Allow users to adjust multiple existing Runners in one operation without repeatedly editing individual tabs or affecting future Runners.

## Work
- ApplicationMenu opens RunnerBulkSettings. Native selectors keep a temporary draft and submit only chosen Model, Reasoning and Fast fields. Cancel discards the draft. Provider filters the list. There is no separate settings store or startup write.
- RunnerSessions combines tabs and prepared RunnerPool members by object identity. Apply captures these once and uses each session's serialized RunnerQuickConfig path in parallel. The dialog checks account-specific choices and per-setting access. RunnerConfigService owns plans and receipts. Interactive confirmation stays with the individual Runner. Standby readiness timeouts pause during changes.
- Applied AgentRunnerHub/PROJECT_POLICY_INDEX.md and runner_information_retrieval_policy.md. The dialog consumes existing observations and catalogs without requesting inspections. Updated docs/implementation_specs/runner_session_config.md and IMPLEMENTATION_SPEC_INDEX.md to connect src/hub/RunnerBulkSettings.tsx and tests/e2e/runner-bulk-settings.spec.mjs with pool and Quick Settings ownership.
- 대화상자에서 Provider로 대상을 거르고 모델·추론 수준·Fast 중 선택한 항목만 보냅니다. 취소하면 선택은 사라지고 시작 기본값은 바뀌지 않습니다.
- 적용 시점에 탭과 준비된 예비 러너를 세션별로 한 번만 수집합니다. 각 러너의 기존 설정 처리와 결과 검증을 사용하며 별도 확인이 필요한 변경은 개별 러너에서 처리하도록 남깁니다.

## Validation
- npm run build passed. All 13 focused Chromium checks passed with the project Runner transport fixture. Covered the rendered menu, equal selector widths, expansion, cancellation, partial and combined requests, mixed Providers, working and idle sessions, exclusions, confirmation, reservations, invalid plans, unknown outcomes, individual Quick Settings, saved choices, restoration and pool allocation.
- With one Apply held, a standby completed first. A programmatic New Runner click during the hold promoted that same PTY without duplicate dispatch. Its replacement kept ordinary startup settings and received no bulk edits. Opening and editing the dialog added no inspections. This demonstrates independent dispatch, not a measured speedup. Live native Runner execution, frozen work and forced closure during dispatch were not independently exercised.
- npm run test:i18n failed. The project catalog checker returned the identical 57 diagnostics on HEAD and the edited sources, including existing unlocalized JSX and unused keys. No bulk diagnostics were added. Left unrelated localization unchanged. Checked changed source encodings, specification links and ownership against the implementation. git diff --check passed.
- 빌드와 Chromium 집중 테스트 13개가 통과했습니다. 한 러너의 적용을 보류한 사이 예비 러너가 먼저 완료됐습니다. 처리 중 승격해도 요청은 중복되지 않았고 새 예비 러너는 기본값을 유지했습니다. 대화상자를 열고 선택해도 추가 조회가 없었습니다.
- 번역 검사는 변경 전과 동일한 57개 오류로 실패했습니다. 새 오류는 없었습니다. 브라우저 모의 전송 환경에서 검증했으며 실제 네이티브 러너의 실행 중 설정 고정과 적용 도중 강제 종료는 직접 확인하지 않았습니다.
