# Task Report

## Task Info
- Task Number: 1033
- Task Title: Preserve existing Hub shortcuts across nine-action preference saves
- Task Title (KR): 허브 단축키 9개 설정 저장 시 기존 키 유지
- Summary: Restored legacy bindings and kept new assignment checks intact. All six new Chromium tests passed.
- Summary (KR): 기존 단축키를 복원하고 새 배정의 충돌 검사를 유지했다. 추가한 Chromium 테스트 6건이 통과했다.

## Purpose
Prevent existing users from silently losing previously supported shortcut assignments after the nine-action shortcut preference recovery. Preserve the distinction between restoring existing preferences and validating newly requested assignments.

## Work
- Task 1030 applied newer assignment limits during restore. A later Hub write could persist the fallback. In src/hub/shortcuts.ts, stored Assign and Single Entry chords now pass the historical syntax, reserved-key and overlap checks. Only changed fields face new restrictions. Both dialog and writer use the committed map. Storage, transaction and dispatch code remain unchanged.
- Task 1030에서 새 배정 제한을 복원에도 적용해 다음 저장 때 기본값이 기록될 수 있었다. 기존 배정과 이동 키에는 종전 형식·예약 키·중복 검사를 적용하고 변경한 항목에만 새 제한을 적용했다. 저장 형식과 실행 순서는 유지했다.
- Assign lost 23 movement chords (arrows, Home/End and paging with previously allowed Ctrl/Shift variants). Entry lost every F2 combination, Shift-modified F10 and Ctrl+Shift+F. Both lost Ctrl+Shift+V and Ctrl+Shift+Z.
- 배정은 이동 키 23개, 단일 입력 이동은 모든 F2 조합과 Shift가 포함된 F10 및 Ctrl+Shift+F가 누락됐다. 두 동작 모두 Ctrl+Shift+V와 Ctrl+Shift+Z가 누락됐다.
- Updated docs/implementation_specs/hub_preferences.md to distinguish retained keys from new edits. IMPLEMENTATION_SPEC_INDEX.md still links the same owners and tests/e2e/{hub-shortcuts,preferences}.spec.mjs. AgentRunnerHub/PROJECT_POLICY_INDEX.md had no applicable retrieval policy.
- 기존 허브 환경 설정 명세에 복원과 신규 배정의 차이를 반영했다. 색인 경로는 유효하며 프로젝트 색인의 정보 조회 정책은 해당하지 않았다.

## Validation
- Compared the actual validators at b97a822a, 24006fe4 and the repair with one field varied at a time. Of 1,005 Assign, 1,006 Entry and 14 position-family values supported with default siblings, losses fell from 25/27/0 to zero. Unchanged drafts passed. New decisions matched Task 1030 for 1,136 candidates per action across nine actions.
- 다른 항목은 기본값으로 두고 세 버전을 비교했다. 배정 1,005개, 이동 1,006개, 번호 조합 14개 중 손실은 각각 25·27·0개에서 모두 0개가 됐다. 변경 없는 저장과 신규 배정 판정 10,224건을 확인했다.
- Chromium confirmed Alt+F2 and Ctrl+F2 (both previously reset to Ctrl+0) navigate from a Runner row without rename. Ctrl+Shift+F (also reset to Ctrl+0) navigates from the Runner editor before search. Ctrl+F still searches in the log. Ctrl+ArrowLeft (reset to Enter) submits once in Single Entry and moves the caret in Runner. Ctrl+D remained exclusive to navigation, with Duplicate unassigned.
- Alt+F2와 Ctrl+F2는 이름 변경 없이, Ctrl+Shift+F는 검색보다 먼저 단일 입력으로 이동했다. 세 키 모두 수정 전에는 Ctrl+0으로 바뀌었다. 로그의 Ctrl+F 검색은 유지됐다. Enter로 바뀌던 Ctrl+ArrowLeft는 단일 입력에서 한 번 배정하고 러너에서는 커서를 이동했다. Ctrl+D는 계속 이동만 수행했다.
- All reported chords survived open/cancel, unchanged save, unrelated shortcut and language writes and reload. Reassignment, rejected reintroduction, defaults, malformed and partial fields, numeric overlap, save failure, competing writes, Enter, Paste focus and modified Tab passed.
- 설정 열기·취소·그대로 저장·다른 단축키 및 언어 변경·재시작 후 키를 유지했다. 재배정과 재등록 제한, 기본값 복원, 손상·부분 설정, 번호 중복, 저장 실패와 경합, Enter, 붙여넣기 포커스 및 수정 키가 포함된 Tab도 통과했다.
- npm run build passed before and after with the same chunk warning. Chromium hub-shortcuts, preferences and runner-navigation-keyboard timed out at baseline (49 passed, 3 failed, 32 unrun). With a longer limit, 86 passed and 4 failed. The extra failure was a test race involving the English Black button and a Korean competing write. Waiting for the initial UI before injecting the write fixed it. All 8 affected reruns passed. The six new cases also passed separately. Git diff and byte checks passed.
- 빌드는 전후 모두 같은 청크 경고와 함께 통과했다. 초기 Chromium 실행은 시간 초과로 49건 통과, 3건 실패, 32건 미실행이었다. 제한 연장 후 86건 통과, 4건 실패했다. 추가 실패는 첫 화면 준비 전 한국어 설정을 덮어써 영문 버튼을 찾지 못한 테스트였다. 준비 후 쓰도록 수정해 관련 8건 재검증과 신규 6건 별도 실행이 통과했다. 변경 범위와 바이트도 확인했다.

## Findings
- Three baseline failures remain outside shortcut validation. ApplicationMenu.tsx places bulk settings before restart, contrary to two focus and Korean menu expectations. The transient account test loses view and order fields on a fresh store without a shortcuts record. Review these separately.
- 기존 실패 3건은 단축키 검증과 별개다. 일괄 설정 메뉴가 재시작 앞에 있어 포커스 및 한국어 메뉴 기대값과 다르다. 단축키 없는 임시 저장 테스트에서는 새 저장소가 보기·정렬 값을 유지하지 못했다.
- No double dispatch observed. Historical keys can take over rename, context menu, editing or search where handled. A saved movement key for Entry still yields to protected text editing. Verify Windows WebView key delivery, focus and exclusivity with native handlers in the subsequent IssueRun. No substitute keys chosen.
- 중복 실행은 관찰되지 않았다. 기존 키는 해당 위치에서 이름 변경·메뉴·편집·검색보다 먼저 실행될 수 있다. 단일 입력 이동용 방향 키는 보호된 텍스트 편집에 양보한다. 후속 IssueRun에서 Windows WebView 키 전달과 포커스, 실제 명령 간 중복 여부를 확인해야 한다. 대체 키는 지정하지 않았다.
