# Session Report

## 1. Task Info
- Task Number: 665
- Task Title: Align Hub with Runner project registration
- Task Title (KR): Hub 프로젝트 등록 흐름 정리
- Summary: Retire the dedicated Reconnect workflow and reconcile Hub selections with Runner-authoritative registration removal.
- Summary (KR): 전용 다시 연결 흐름을 제거하고 연결 해제 후 새 프로젝트 생성과 기존 프로젝트 연결을 지원합니다.

## 2. Work Plan
- Trace the Runner contract and Hub request, selection, and operation owners. Keep New, Link, and Unlink as the registration actions. Refresh registration state on confirmed removal while preserving historical operation viewing. Run focused renderer checks and isolated Windows Hub-to-Runner validation.

## 3. Work Summary
- Removed the dedicated Reconnect destination, draft path, executable effect, and workflow copy. Kept localized historical operation details and generic Runner connection retry. Hub now consumes the successful registration-removal receipt to drop the removed Project, retire its Settings selection and draft, and refresh the Project list and available Unlink rows. Runner remains the source of truth for registration identity, admission, cleanup, and outcome.
- Updated the existing Project Management specification and index, renderer fixtures, and isolated Windows probes to cover ordinary Link Existing and same-name New after Unlink. Applied the AgentRunnerHub Project policy index and its Runner Information Retrieval Policy.

## 4. Validation Evidence
- Windows WebView2 project-registration-flows passed against a disposable copy of the current Runner. Both menu layouts had the requested order. Unlink removed the listed Project and its eligibility, ordinary Link Existing reused the preserved source and metadata, and New reused the old name and proposed folder with a fresh registration ID. The New fixture used an absent source folder. The probe observed completion receipts, window hide/reopen, and fresh Settings selection.
- Runner Windows management-protocol tests independently passed both Unlink sequences. These tests exercise Runner directly.
- 31 focused Chromium bridge-fixture checks passed across registration, menu order, stale Settings, wizard navigation, recovery, progress, diagnostic details, notifications, sound selection, history, and generic reconnection. The initial notification fixture lacked the matching external queue observation. Supplying that observation restored the intended cancellation and notification assertions.
- TypeScript compilation, the native probe build, English/Korean catalog checks, and git diff whitespace checks passed.
- Historical Reconnect rendering and notification sound selection were verified with renderer fixtures. A pre-existing native history database and audible sound playback were outside the observed checks.
- Windows WebView2 project-registration-recovery passed with New and Link recovery across Hub restart, interruption of the originating Worker, and retained diagnostics. Native evidence is under temp/native-probe/dc37b013-f757-475c-b75f-2fc6852e4be3/.

## 5. User Verification Message
- Open the Project menu to find Project Management, New Project, Link Existing Project, and Unlink Project in that order. Use Link Existing Project to register a preserved checkout after Unlink.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"665","task_workload_id":"672f5e84b0d14324b2f206053539d825"}
<!-- TASK_END_RUNTIME_METADATA_END -->
