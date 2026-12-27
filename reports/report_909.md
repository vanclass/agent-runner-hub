# Task Report

## Task Info
- Task Number: 909
- Task Title: Share Hub instruction classification and submission preparation
- Task Title (KR): Hub 지시 입력 분류 및 제출 준비 공통화
- Summary: Single Entry and Runner tabs now share input classification and reference preparation while retaining their own admission, queue and delivery rules.
- Summary (KR): Single Entry와 Runner 탭에서 입력 분류와 참조 준비를 공통화하고 각 입력창의 허용 조건, 대기열 및 전달 규칙을 유지했다.

## Purpose
- Distributed input decisions and overlapping submission preparation increase maintenance cost and allow behavior to drift between composers and Run Modes. Establish coherent shared responsibilities before the separate attachment lifecycle repair.

## Work
- In the AgentRunnerHub Product root (`.`), Single Entry, the Runner editor and the separate foreground reply use `InstructionTextarea.tsx` for keyboard guards and `instructionKey.ts` for chords. No visual or shortcut changes. Design discovery at 922abda1 returned no registered domains, so no web-app-ui purpose or concept applied to these surfaces.
- `instructionInput.ts` owns text classification, Runner command parsing and gesture intent for both composers, command dispatch and Entry recovery. It preserves the raw string without a second normalized draft. `instructionHistory.ts` records submission clears. Empty Single Entry does nothing, an empty Runner editor can send terminal Enter, ordinary whitespace is forwarded, and Design/Art execution requires nonblank text.
- `runnerSubmission.ts` shares draft capture, preflight, lease checks and delivery through narrow callbacks. `instructionRoute.ts` decides when tab submissions use draft references. The selection owner still distinguishes local files from bound pending references. Commands leave local files staged. No inventory, retry or approval changes.
- Single Entry retains allocation, reservation, defaults, configuration and assignment checks after waits. RunnerSession and RunnerTabSubmission retain foreground input, session binding, ordering and settlement. Removed duplicate synchronous assignment and Product admission checks. Kept destination and authentication checks across waits. Issue Brief/Run, ordinary Discussion, Language consultation and Product execution remain separate.
- Checked AgentRunnerHub/PROJECT_POLICY_INDEX.md and applied runner_information_retrieval_policy.md. Updated the existing `docs/implementation_specs/runner_terminals.md` and `IMPLEMENTATION_SPEC_INDEX.md` to route composer input to the shared owners.
- 두 입력창의 원문 분류, 명령 해석, 제출 이력 및 참조 준비를 통합했다. 할당과 기본값은 Single Entry에, 세션과 전경 응답 및 결과 처리는 Runner 탭에 유지했다. 첨부만으로 작업을 시작하는 경로는 추가하지 않았다.

## Validation
- Before refactoring, 14 focused Chromium cases passed for empty input, staged files, whitespace, text, commands, editing, Brief and Product paths. The final `npm run build` passed with a Vite chunk-size warning.
- The first expanded run hit the 120-second suite limit with 51 passes, two failures and seven unrun. Both foreground tests had verified PTY bytes before expecting an obsolete flat layout. Updated `runner-interactions.spec.mjs` to check the existing Workspace log wrapper and its children. The 13-case rerun passed.
- Final `npm run test:e2e` batches passed 29/29 and 31/31. Covered Enter, Send, assignment shortcuts, Shift+Enter, IME suppression, Undo/Redo, foreground replies, mode-specific Ctrl+Enter, slash arguments, queues, late receipts, rejections and uncertainty. Chromium used Hub fixtures, with no live Runner or native desktop claim.
- Extended `composer-attachments.spec.mjs` to verify both empty actions keep files and a whitespace-only Send delivers once to the correct session. Extended `product-execution.spec.mjs` to check blank Ctrl+Enter leaves both Product drafts untouched. Verified exact multiline Discussion, Brief, inline and discussion-first delivery.
- Source review found one submission preflight and readiness check, one command parser and no remaining `isRunnerCommand` callers. Checked the updated spec links, assignment and tab ownership boundaries, LF preservation and `git diff --check`.
- 변경 전 14건과 최종 Chromium 60건이 통과했다. 기존 화면 구조와 맞지 않던 전경 응답 테스트를 수정하고 시간 제한에 맞춰 나누어 검증했다. 실제 Runner 및 네이티브 창은 검증 대상에 포함하지 않았다.

## Findings
- Attachment tile removal, pending-reference review and recovery remain separate follow-up work. Existing tests still require review of other pending references and retain uncertain registrations on the originating Runner. No new attachment regression was observed.
- 첨부 타일 제거와 대기 참조 승인 및 복구 변경은 후속 작업으로 남겼다. 이번 검증에서 새 첨부 회귀는 관찰되지 않았다.
