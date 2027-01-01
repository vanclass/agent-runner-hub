# Task Report

## Task Info
- Task Number: 994
- Task Title: Simplify Runner and Single Entry instruction composers
- Task Title (KR): Runner와 Single Entry 지시 입력창 간소화
- Summary: Both composers now offer Paste and Send. Submission still registers staged attachments in order and delivers them to the selected destination.
- Summary (KR): 두 입력창에 붙여넣기와 보내기만 남겼습니다. 제출 시 첨부를 순서대로 등록하고 선택한 대상으로 전달하는 흐름을 유지했습니다.

## Purpose
Reduce unnecessary controls and redundant guidance in the instruction composer. The existing submission flow already handles attachment registration and delivery.

## Work
- Removed picker props and buttons from InstructionTextarea and both callers, plus Runner's separate registration UI. Removed the UI-only choose and registerDraft methods after tracing consumers. ComposerAttachments keeps tile actions and destination guidance. The existing submission owners still handle preflight, receipts and retries.
- 두 입력창의 선택 버튼과 Runner의 별도 등록 UI 및 전용 메서드를 삭제했습니다. 첨부 타일, 대상 안내, 제출 시 등록과 영수증 처리 및 재시도는 유지했습니다.
- Removed obsolete CSS and seven keys per locale. Reused work.steer, shortened the drop warning and removed the duplicate disconnected note. Updated docs/implementation_specs/runner_terminals.md through IMPLEMENTATION_SPEC_INDEX.md and adapted composer, routing, drop, shell and native steering checks.
- 불필요한 스타일과 언어별 키 7개를 정리하고 진행 중 안내를 통일했습니다. 드롭 경고를 줄이고 중복 연결 안내를 삭제했으며 관련 명세와 테스트를 수정했습니다.
- Checked AgentRunnerHub/PROJECT_POLICY_INDEX.md and applied runner_information_retrieval_policy.md. No extra Runner requests. / 프로젝트 정책을 확인하고 추가 Runner 요청 없이 처리했습니다.

## Validation
- Focused Chromium checks passed in 27 distinct cases. The initial 24 passes covered both draft states, two buttons in 64 px, zero empty attachment height, tile wrapping, preview, removal, paste, drop feedback, isolation, ordered receipts, scoped delivery and failure recovery. Both theme tests initially failed on missing currentWindow metadata. Reusing hub.html?drag fixed both. The bilingual warning and strengthened partial rejection checks passed.
- Chromium 총 27개 사례를 확인했습니다. 빈 초안과 첨부 초안의 배치, 미리보기·삭제, 붙여넣기와 드롭, 초안 격리, 순차 등록과 대상별 전달, 실패 복구를 검증했습니다. 창 정보 누락으로 실패한 두 테마 검사는 기존 모의 창 설정으로 통과했고 양국어 경고와 부분 거절 후 재시도도 통과했습니다.
- TypeScript, node --check for tests/native/webdriver/attachment-work.mjs, git diff --check and UTF-8/LF checks including Korean CSS comments passed. Browser tests used simulated native inputs and Runner responses. Physical desktop gestures and live Runner steering were not exercised.
- 타입 검사, 네이티브 테스트 구문, 변경 범위와 한글 주석 인코딩을 확인했습니다. 모의 입력과 응답을 사용해 실제 데스크톱 조작과 실시간 Runner 전달은 미검증입니다.
- npm run test:i18n failed. The same checker on HEAD and edited inputs returned identical lists of 63 diagnostics, including unused keys and untranslated JSX. Unrelated catalog cleanup is out of scope.
- 번역 검사는 실패했습니다. 변경 전후 미사용 키와 미번역 JSX 등 63개 진단이 동일해 관련 없는 항목은 수정하지 않았습니다.
- PowerShell rg argument parsing treated search patterns as paths (Windows 123 for runner_terminals.md searches and 3 for the tests search). Corrected scoped queries succeeded. / 검색 인수 오류로 실패한 조회는 경로와 패턴을 분리해 확인했습니다.
