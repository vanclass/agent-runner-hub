# Session Report

## 1. Task Info
- Task Number: 637
- Task Title: Restore Hub shortcut compatibility and verify Windows Runner input
- Task Title (KR): Hub 단축키 호환성 복원 및 Windows Runner 입력 검증
- Summary: Restore custom shortcut precedence in the Runner log and verify Single Entry selection and composer input on Windows.
- Summary (KR): Runner 로그에서 사용자 지정 단축키의 우선순위를 복원하고 Windows에서 Single Entry 선택과 작성란 입력을 검증합니다.

## 2. Work Plan
- Compare current and prior shortcut arbitration, then restore applicable custom actions ahead of default log scrolling while preserving editor and log search behavior.
- Exercise saved custom chords after reload and verify default navigation and editor selection with the existing focused Chromium fixtures.
- Correct the native selection assertion and reuse the isolated Windows probes for WebView2 and installed Runner observations. Record any authorization or capability blockers separately.

## 3. Work Summary
- Restored applicable saved Hub shortcuts ahead of default Runner log scrolling. Fixed log search and clipboard shortcuts and focused search-field editing retain precedence.
- Added preference round-trip coverage for Ctrl+ArrowUp, Ctrl+ArrowDown, and bare PageDown from the focused Runner log.
- Changed the Windows Ctrl+0 probe to verify the selected Single Entry sidebar item and compare WebView2 scale and viewport width. Added the focused `terminal-shortcut` selector so it can run without repeating Task 635's broader terminal checks.
- Updated the precedence contract in `docs/implementation_specs/runner_terminals.md#hub-keyboard-navigation`. The existing index already routes to this heading and its source and test owners.

## 4. Validation Evidence
- Focused Chromium passed 9 cases covering restored custom chords, default log navigation, editor selection, shortcut arbitration, and simulated composer and read-only log behavior. The isolated native-probe ownership tests passed 4 cases.
- The focused Windows `terminal-shortcut` probe passed in WebView2. Ctrl+0 moved selection from a Runner tab to Single Entry. Device pixel ratio stayed at 1.25 and viewport width at 1,000 CSS pixels. The native process, listener, and profile settled. Evidence is in `temp/native-probe/79fffaca-9529-4a4c-967a-899616eb712e/terminal-shortcut/evidence.json`.
- The isolated Windows installed-Runner foreground probe passed. With a pending `/model` interaction, Runner log input (X, Enter, Escape, and ArrowDown) left the terminal output and pending command unchanged. Composer ArrowDown updated the menu, and selecting option 2 with Enter opened the reasoning submenu on the same tab, PTY, and control generation. Escape returned to the model menu and a second Escape settled its command. Ctrl+C from a focused empty composer settled a newly opened model command. Computer Use released input and desktop ownership before the fixture released its process, listener, and profile. Evidence is in `temp/native-probe/91f110e8-ebc0-4006-995a-4762ffb52702/terminal-native-text/evidence.json`.
- The follow-up Windows WebView2 probe used the mounted log viewport to locate the drag source. Native Ctrl+A selected log text. A trusted drag and drop copied all 636 characters into the Runner composer at the caret and preserved the source selection. The native process, listener, desktop lease, and profile settled. Evidence is in `temp/native-probe/623d7fb1-b88c-4f49-b4c6-483e2b1b9e5c/terminal-native-editor-input/evidence.json`.
- Physical keys through the Korean IME produced trusted composition-start and update events and Korean text in the Runner composer. The recorded composition-end event had `isTrusted=false`, so a trusted end event remains unverified. The original foreground attempt observed no full IME sequence and could not locate a drag source through its DOM row selector. The follow-up established the user-visible behavior through actual input. Task 635's Chromium composition and drag cases remain supplementary evidence.

## 5. User Verification Message
- Confirm that a saved shortcut such as Ctrl+ArrowUp still switches from the Runner log to Single Entry. In the default configuration, Ctrl+0 selects Single Entry and the arrows scroll the focused Runner log.

<!-- TASK_RUNTIME_VISIBLE_SECTION_BEGIN {"schema_id":"lifecycle_runtime_visible_section/v1","section_id":"merge_attempts"} -->
## Merge Resolution Evidence

<!-- TASK_RUNTIME_VISIBLE_ENTRY_BEGIN {"content_digest":"sha256:67fd7cae326dd5665cab0c1a811b9b28782b0468aa8afb873c75b2c4788b6ac0","entry_id":"merge-attempt-1","schema_id":"merge_attempt_entry/v1","section_id":"merge_attempts"} -->
### Merge Attempt 1
- Conflict scope: `docs/implementation_specs/runner_terminals.md`, `tools/native-probe/hub.mjs`
- Resolver outcome: RESOLVED
- Resulting revision: `ea104b2ae726065aab8c15874814063e4cb4431d`
<!-- TASK_RUNTIME_VISIBLE_ENTRY_END {"content_digest":"sha256:67fd7cae326dd5665cab0c1a811b9b28782b0468aa8afb873c75b2c4788b6ac0","entry_id":"merge-attempt-1","schema_id":"merge_attempt_entry/v1","section_id":"merge_attempts"} -->
<!-- TASK_RUNTIME_VISIBLE_SECTION_END {"schema_id":"lifecycle_runtime_visible_section/v1","section_id":"merge_attempts"} -->

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"637","task_workload_id":"e2580a6f61e4408b9dbd5ee97069abb6"}
<!-- TASK_END_RUNTIME_METADATA_END -->
