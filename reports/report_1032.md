# Task Report

## Task Info
- Task Number: 1032
- Task Title: Direct and Pure Direct working directory editor
- Task Title (KR): Direct 및 Pure Direct 작업 경로 편집기 개선
- Summary: Quick Settings highlights the current folder, wraps the full path and accepts a picker selection or Enter without separate Apply or Clear buttons.
- Summary (KR): 빠른 설정에서 현재 폴더명을 강조하고 전체 경로를 줄바꿈했습니다. 적용 및 지우기 버튼 없이 폴더 선택이나 Enter로 변경을 요청합니다.

## Purpose
Improve readability and usability of the Direct and Pure Direct working-directory popover, where long paths are difficult to read and unnecessary controls consume space.

## Work
- Runner tabs and Single Entry derive the folder icon, name and full path from the current selection. Keeping the native text input separate from this summary preserves editing and paste without synchronizing a second draft. Only the Direct modes use the wider panel.
- Runner 탭과 단일 입력은 현재 설정에서 폴더명과 전체 경로를 표시합니다. 기존 입력란과 선택기를 유지해 별도 편집 상태 없이 붙여넣기와 수동 입력을 지원합니다. Direct 계열에만 넓은 패널을 적용했습니다.
- Preserved the existing configuration flow, including explicit empty Enter to clear a configured Runner root and separate reservation cancellation. Dismissing a draft makes no request. Updated browser and native tests. Applied AgentRunnerHub/PROJECT_POLICY_INDEX.md and runner_information_retrieval_policy.md without adding reads.
- Runner 탭에서 설정된 경로를 비우고 Enter로 해제하는 동작과 예약 취소를 유지했습니다. 편집 중 닫으면 요청하지 않습니다. 브라우저 및 네이티브 테스트를 수정했고 프로젝트 조회 정책에 따라 추가 조회 없이 기존 값을 사용합니다.

## Validation
- Build passed. All 18 focused Chromium tests passed, including picker success, cancellation and stale results, paste, Enter, dismissal, invalid paths, consent, reservations and installation fields. Inspected short, unset, long English and long Korean renders across light and dark themes. The path wrapped without overlap and Browse stayed visible.
- 빌드와 Chromium 회귀 테스트 18건이 통과했습니다. 선택·취소·늦은 응답, 붙여넣기, Enter, 편집 취소, 잘못된 경로, 동의, 예약, 설치 경로를 확인했습니다. 밝은 테마와 어두운 테마에서 짧은 경로, 미설정, 긴 영문·한글 경로 화면을 검토했고 줄바꿈과 선택 버튼이 겹치지 않았습니다.
- Picker responses used the browser fixture. Four updated WebDriver scripts passed syntax checks. The OS dialog and installed Runner were not exercised. Native build and driver commands were unavailable on PATH.
- 선택기 응답은 브라우저 테스트에서 모의했습니다. WebDriver 파일 4개의 구문을 확인했습니다. PATH에서 네이티브 빌드 및 드라이버 명령을 찾지 못해 OS 대화상자와 설치된 Runner 동작은 확인하지 못했습니다.
- `npm run test:i18n` failed. The catalog checker returned the same 81 diagnostics in the same order with HEAD inputs and edited inputs. Unrelated catalog cleanup remains outside this change.
- `npm run test:i18n`은 실패했습니다. 수정 전후 번역 카탈로그 검사 결과 81건이 순서까지 동일해 기존 오류는 이번 범위에서 수정하지 않았습니다.
