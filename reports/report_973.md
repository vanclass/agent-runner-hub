# Task Report

## Task Info
- Task Number: 973
- Task Title: Preserve legacy Design and Art workload titles
- Task Title (KR): 구버전 디자인 및 아트 작업 제목 보존
- Summary: Inventory rows and recovery choices retain identifying titles when Product metadata is incomplete. Complete responses keep the compact layout.
- Summary (KR): 제품 정보가 불완전하면 목록과 복구 후보에 식별 가능한 원래 제목을 표시하고, 정보가 충분하면 기존의 간결한 구성을 유지합니다.

## Purpose
Older Runner versions already provide partial Design and Art recovery candidate metadata containing product, domain and operation. The current Hub treats domain alone as sufficient structured presentation evidence and suppresses the combined legacy title, potentially hiding concepts, progress and execution identity.

## Work
- Updated `src/hub/WorkloadInventoryList.tsx` and `src/hub/WorkloadCandidates.tsx` to use Runner fields and existing exact-scope cache matches. A valid concept list, subject, operation, stage and execution or workload ID allow compact display. Otherwise the renderer retains the original title without parsing it or storing a second identity.
- 두 화면에서 Runner 응답과 동일 범위의 정확히 일치하는 캐시만 사용합니다. 개념 목록, 주제, 작업, 단계와 실행 또는 작업 ID가 충분하지 않으면 원래 제목을 분해하지 않고 표시합니다. 선택과 전송 로직은 그대로 유지했습니다.
- Checked AgentRunnerHub/PROJECT_POLICY_INDEX.md. No retrieval policy applied because requests were unchanged. No specification impact. The existing legacy title and identity guarantees in `docs/implementation_specs/workload_management.md` and the renderer test route in `docs/implementation_specs/IMPLEMENTATION_SPEC_INDEX.md` remain accurate.
- 프로젝트 정책 색인을 확인했습니다. 요청 경로가 그대로여서 조회 정책은 적용되지 않았습니다. 기존 명세의 구버전 제목 보존 규칙과 테스트 경로가 유효해 명세 변경은 없었습니다.

## Validation
- All seven focused Chromium cases passed in `tests/e2e/workload-management.spec.mjs`. Renderer fixtures verified distinct Design and Art titles with and without matching inventory, empty and multiple concepts without duplicate titles, local activity, selection after refresh, eligibility and the exact recovery payload. `git diff --check` passed.
- Chromium 렌더러 테스트 7건이 모두 통과했습니다. 모의 응답으로 목록 일치 여부에 따른 디자인 및 아트 후보 구분, 빈 개념 목록과 복수 개념의 제목 중복 방지, 현지 시각, 새로 고친 뒤의 선택 유지, 복구 가능 여부와 전송 내용의 일치를 확인했습니다. 변경분 공백 검사도 통과했습니다.
