# Task Report

## Task Info
- Task Number: 936
- Task Title: Remove Single Entry submitted-draft recovery
- Task Title (KR): Single Entry 제출 초안 복구 기능 제거
- Summary: Single Entry now goes directly from Quick Settings to the composer. Undo and Redo affect text only.
- Summary (KR): Single Entry 빠른 설정 바로 아래에 입력창을 배치했습니다. 실행 취소와 다시 실행은 텍스트에만 적용됩니다.

## Purpose
- Keep the Single Entry composer visually clean and consistent with ordinary Runner tabs. Users recover submitted text through Ctrl+Z and manually register attachments again when necessary.

## Work
- Removed EntryRecovery, its panel, actions, numbering, attachment categories, failure hints, styles, translations and stored drafts. Updated the linked specifications and tests. The existing InstructionHistory still records submission clears. Older checkpoints restore current text and attachments while ignoring obsolete data.
- Single Entry settles uncertain registration on the same authenticated Runner. Registered references stay there. Both composers share PendingInputs, which now retains ticket, tab, connection and applicable Brief or Design context without submitted content. RunnerWork still classifies rejection. Brief owns the staged but unsent Run message. FIFO dispatch and receipt holds remain unchanged.
- AgentRunnerHub at the Project root was the only Product. No design domains were registered for its web UI at 7c12c5f3cc5e5f062d3a4c339bfff896294c4a67. Both tabs use QuickSettings and ComposerPresentation in the browser and Tauri. Checked PROJECT_POLICY_INDEX.md and applied runner_information_retrieval_policy.md. No additional requests or unknown recovery consumers identified.
- 복구 목록과 동작, 첨부 분류, 안내 문구, 스타일 및 제출 초안 저장을 제거하고 관련 명세와 테스트를 수정했습니다. 기존 편집 기록과 현재 입력 내용은 유지됩니다. 두 입력창은 전달 확인에 필요한 정보만 공유하며, 등록되거나 결과가 불확실한 첨부는 원래 Runner에서 관리합니다.

## Validation
- Windows Hub passed in isolated background WebView sessions (single-entry-interrupted, single-entry-issue-location, language-preference). Quick Settings and the composer were adjacent with a 6 px gap on the Runner tab and Single Entry before and after failure. The scripted Runner received one discussion input and one image reference matching the invocation. Ctrl+Z restored text only and Ctrl+Y cleared it after success, invalid Direct Root and interrupted startup. An initial connection timeout cleared on retry. Corrected an undefined mode selector and a premature artifact read by selecting Issue Run and waiting for the receiving invocation.
- Chromium with simulated transport passed 315 focused cases after the initial 120 s limit stopped the batch at 64. All 28 assignment and reconciliation cases passed across promotion, fresh launch, early input and settings changes. Two strengthened attachment checks passed again. Covered allocation, startup, configuration, attachment and admission failures, uncertain delivery, partial registration, manual re-registration, staged Brief without replay, restored checkpoints, repeated submissions, later edits, tab switching, Korean composition, clipboard and bilingual UI. WebDriver and Chromium simulated key events. Physical Windows IME input was not observed.
- TypeScript/Vite and Windows native builds passed. Git whitespace, LF and UTF-8 checks passed, including unchanged Korean CSS comments. Both locale catalogs removed the section and preserved the Brief message. npm run test:i18n failed with the same 20 issues as HEAD using the same checker, including the DesignSelection minigame attribute and 19 unused Godot, Product and restart keys. No new localization issues.
- 격리된 Windows Hub에서 일반 탭과 Single Entry의 정상 및 실패 상태 모두 간격이 6px였습니다. 지시문과 이미지가 한 번씩 전달되었고 Ctrl+Z와 Ctrl+Y는 텍스트만 변경했습니다. 브라우저 모의 테스트 315건과 배정 및 설정 조정 테스트 28건이 통과했습니다. 한글 조합은 모의 입력으로 확인했으며 실제 Windows IME 키 입력은 확인하지 않았습니다. 빌드와 변경된 번역 검사는 통과했으나 전체 번역 검사에는 기존 오류 20건이 남아 있습니다.
