# Task Report

## Task Info
- Task Number: 1025
- Task Title: Agent local link menus and directory actions
- Task Title (KR): 에이전트 로컬 링크 메뉴와 폴더 작업
- Summary: Fixed a Markdown label bypass, unintended activation on dismissal and directory actions. The original browser menu incident remains unattributed.
- Summary (KR): 마크다운 링크 처리 누락과 메뉴를 닫을 때의 오작동을 수정하고 폴더 작업을 연결했다. 당시 브라우저 메뉴가 나타난 원인은 확인되지 않았다.

## Purpose
Users must be able to manage local files directly from Agent message links without encountering the WebView's generic browser context menu.
A reported Pure Direct Run screen displayed the browser menu when interacting with an artifact link, despite the original-file context menu delivered by IssueRun ir-210.

## Work
- Traced ir-210 WG4 (report_1005) through RunnerLogViewport, MixedOutput and outputRenderers.agentDocument. Live Agent blocks, retained final answers and separately reconstructed history share AgentReferenceView. Pure Direct, Task and Issue use the same controls for Codex and Claude Agent content. Plain terminal rows have no such binding.
- 라이브 메시지와 이전 페이지의 최종 답변, 복원된 기록은 같은 참조 컨트롤을 사용한다. 실행 모드나 제공자에 따른 별도 메뉴 분기는 없었다. 일반 터미널 행에는 이 동작을 추가하지 않았다.
- markdownDocument.tsx now checks parsed image children when a label contains literal `![`. Previously the substring alone skipped the outer link. Actual image controls retain priority. LocalReference opts into consuming a dismissal click on its invoker in HubContextMenu. Other menus keep their existing behavior.
- 레이블의 `![` 문자열만으로 링크를 제외하던 처리를 수정했다. 실제 이미지 컨트롤은 유지하고 메뉴가 열린 링크를 다시 누르면 열지 않고 닫도록 했다.
- OriginalFile.tsx retains the native directory result for the current inspection. AgentReferenceView.tsx ReferenceMenu uses the existing directory opener and Copy Path. Files keep all five actions, missing targets keep feedback and path copying, and information remains preview-only. No native access, event, cache or image processing changes.
- 원본 조회 결과가 폴더이면 폴더 열기와 경로 복사만 표시한다. 파일 메뉴의 다섯 작업과 없는 파일의 안내 및 경로 복사는 유지했다. 파일 정보는 미리보기에서만 제공한다.
- Checked the AgentRunnerHub project policy index. No Runner retrieval changes. Updated the Agent Markdown references section of docs/implementation_specs/runner_terminals.md for directory and dismissal behavior. IMPLEMENTATION_SPEC_INDEX.md already routes to the owners and tests/e2e/work-pages.spec.mjs.
- 프로젝트 정책 색인을 확인했다. Runner 조회 방식은 그대로 두고 기존 구현 명세에 폴더와 메뉴 닫기 동작을 반영했다.

## Validation
- The initial Chromium Pure Direct test reproduced the label, dismissal and directory failures. A bold ZIP link already opened the Hub menu. Ten distinct focused browser tests passed after correction, including the refined Pure Direct fixture with matching selector and tab switch, retained Task answer, cold history, Issue Markdown, inline and focused previews.
- 첫 Chromium 검사에서 레이블 처리와 닫기, 폴더 오류를 재현했다. 굵은 ZIP 링크는 기존에도 정상 동작했다. 수정 후 실행 모드 선택과 탭 전환을 포함한 Pure Direct 사례, 이전 답변, 복원 기록, Issue 메시지와 미리보기 등 서로 다른 브라우저 검사 10건이 통과했다.
- Reviewed [ZIP menu](../test-results/web-app/2e36e296-c605-4b24-b5f8-da9d800e456f/report/data/b297c6b5f7aa87f1aaeff81aae2f01d0bf898825.png) and [directory menu](../test-results/web-app/2e36e296-c605-4b24-b5f8-da9d800e456f/report/data/33da6a38bfad04bb3f957d7fbd9c72937dc05712.png) at 1280 × 800. Both show the link and aligned, unclipped commands. ZIP groups are Open File / Show in Folder, Copy File / Copy Path, then Save As. Local Playwright artifacts use simulated Tauri responses and can be regenerated with the Pure Direct Agent artifacts test.
- 위 캡처에서 링크와 메뉴 전체, 정렬과 구분선을 확인했다. 실제 Hub 데스크톱 세션이 아닌 Tauri 응답을 모의한 로컬 테스트 결과다.
- Verified Escape, dismissal, left activation, missing file path copy, ordinary text and web context behavior, adjacent identical labels and delayed inspection. No original-file requests during render or tab return. Populated log switches reused DOM. The only added token walk is confined to a candidate label, with no new log scan.
- 닫기, 좌클릭, 누락 파일 경로 복사, 일반 텍스트와 웹 링크, 같은 이름의 인접 링크 및 지연 응답을 확인했다. 렌더링과 탭 복귀 시 원본 요청이 없었고 로그 DOM을 재사용했다. 추가 검사는 해당 레이블에 한정된다.
- TypeScript and diff checks passed. UTF-8, LF and Korean comments were preserved. npm run test:i18n failed with the same 81 diagnostics as HEAD, including unused image keys. Direct catalog comparison found no new errors.
- 타입 검사와 변경 내용 검사를 통과했고 한글 주석과 인코딩을 유지했다. 번역 검사는 기존과 동일한 오류 81건으로 실패했다. 새 오류는 없었다.

## Findings
- No original build ID, raw destination or native event trace was supplied. The fixture explicitly classified Screenshots as a directory. Its historical type is unknown. An older build, unsupported or unrecognized destination, rendering bypass and native event failure cannot be distinguished for that incident. Retain those details if it recurs.
- 당시 빌드와 실제 링크 대상, 이벤트 기록이 없어 구버전, 미지원 또는 미인식 경로, 렌더링 누락과 네이티브 이벤트 문제를 구별할 수 없다. 테스트의 스크린샷 대상만 폴더로 지정했다.
- The browser fixture exercised Codex presentation. Claude coverage is by shared code inspection. Native WebView context suppression, Explorer, OS file clipboard and Save As dialogs remain unverified. No matching native session was available.
- Codex 화면은 브라우저에서 확인했고 Claude는 공통 코드 경로를 검토했다. 같은 조건의 네이티브 세션이 없어 WebView 메뉴 억제와 탐색기, 파일 클립보드, 저장 대화상자는 직접 확인하지 못했다.
