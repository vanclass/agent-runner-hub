# Task Report

## Task Info
- Task Number: 972
- Task Title: Mode-specific columns and local activity in Workload Management
- Task Title (KR): 워크로드 관리 유형별 열과 현지 시각 표시
- Summary: All seven lists show comparable local activity. Design and Art group subjects, execution IDs and progress separately from management status.
- Summary (KR): 일곱 목록에서 현지 시각으로 최근 사용을 비교할 수 있습니다. 디자인과 아트는 대상, 실행 ID, 진행 단계를 관리 상태와 구분합니다.

## Purpose
Hub Workload Management repeats identifiers and project names, displays combined Product metadata as long clipped titles, and allocates columns that provide little useful information for several workload kinds. Users need to identify workloads and compare their recent activity quickly without losing existing management capabilities.

## Work
- WorkloadInventoryList and WorkloadCandidates project Runner responses at render time. This keeps identifiers, ordering, delivery, eligibility and action handlers intact without parsing titles or persisting a second model. Search retains titles and IDs and includes structured fields. Scoped inventory reconciliation carries matching activity and display data across views. Cleanup reuses history tags. Archived sources and explicit missing activity cannot inherit live timestamps.
- Runner 응답을 화면에 표시할 때만 변환합니다. 기존 제목과 ID 검색을 유지하고 구조화된 필드를 추가했습니다. 정리 목록은 일치하는 기록의 태그를 사용하며 보관된 원본과 명시적으로 비어 있는 시각에 현재 기록의 시각을 대신 표시하지 않습니다.
- Applied AgentRunnerHub/PROJECT_POLICY_INDEX.md and runner_information_retrieval_policy.md. No new requests. Updated docs/implementation_specs/workload_management.md under IMPLEMENTATION_SPEC_INDEX.md for the changed src/hub/WorkloadInventoryList.tsx and WorkloadCandidates.tsx presentation and tests/e2e/workload-management.spec.mjs coverage. The existing route remains accurate.

## Validation
- npm ci and Chromium preparation succeeded. npm run build passed with the Vite chunk-size warning after fixing nullable origin handling and a stray JSX brace caught in separate build attempts.
- Chromium with simulated IPC, npm run test:e2e -- workload-management.spec.mjs. First batch 55/56 (67465913). The legacy Art fixture inherited Design metadata and was isolated. Next batch 57/58 (f1c7608b). Cleanup mutated the simulated history response in place, replacing the expected urgent tag with a dash. Supplying a separate response preserved the assertion and the exact rerun passed (68ade3b1). No production changes after that batch.
- Observed all seven tabs, Korean and English layouts at 610 and 1220–1320 px, local date rollover and hover text, unavailable activity, archived Issue origins, distinct Product IDs, selection after refresh, search, keyboard menus and management operations. Reviewed compact and regular captures. Native WebView and live Runner were outside these renderer checks.
- 빌드 오류 두 건을 수정한 뒤 빌드가 통과했습니다. Chromium 모의 응답에서 디자인 정보가 아트에 남던 문제와 정리 응답이 기존 태그를 덮어쓰던 테스트 데이터 문제를 수정했습니다. 두 번째 실행에서 58건 중 57건이 통과했고 나머지 1건은 개별 재실행에서 통과했습니다. 일곱 탭의 표시, 한영 화면, 현지 시각, 선택과 메뉴를 확인했습니다. 실제 Runner와 네이티브 창은 검증하지 않았습니다.
