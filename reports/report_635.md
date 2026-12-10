# Session Report

## 1. Task Info
- Task Number: 635
- Task Title: Separate Hub log navigation from Runner input
- Task Title (KR): Hub 로그 탐색과 Runner 입력 분리
- Summary: Restore log navigation and copying, keep Runner input in the composers, and make Ctrl+0 the Single Entry default.
- Summary (KR): Runner 로그의 탐색과 복사를 복원하고 입력 전송은 작성란에서 처리합니다. Single Entry의 기본 단축키를 Ctrl+0으로 변경합니다.

## 2. Work Plan
- Separate xterm parser replies from log-originated input and keep navigation in the log viewport. Preserve composer submission and foreground controls. Route navigation through the Hub shortcut owner, preserve saved preferences, and protect editor selection. Update the affected specifications and run focused renderer and Windows checks.

## 3. Work Summary
- RunnerTerminalPresentation and RunnerLogViewportState own the read-only xterm, scrolling, selection, copying and log keys. RunnerInput retains the pinned xterm origin flag so protocol replies reach the session PTY while keyboard, IME and paste bytes from the log are discarded. Removed the log input listeners and keystroke forwarding. The Runner composer retains exact draft submission, bare foreground menu and cancellation keys, and an explicit empty-composer Ctrl+C interruption. Shared textarea editing remains browser-owned. The authenticated submission pipeline and Runner admission contracts retain their existing owners.
- The Hub shortcut owner now defaults Single Entry to Ctrl+0, keeps Ctrl+1 through Ctrl+9 in the visible Runner order, and yields the Ctrl+Shift selection chords to text editors. A saved Ctrl+Shift+Home Single Entry assignment remains a configured shortcut outside editors. Settings and English/Korean help reflect the new defaults.
- Specification decision: updated the existing runner_terminals.md and hub_preferences.md contracts and their IMPLEMENTATION_SPEC_INDEX.md route. Updated the existing renderer and native regressions and the directly affected native operation guide. Checked the AgentRunnerHub project policy index and consumed its Runner information retrieval policy for the request boundary.

## 4. Validation Evidence
- Passed the frontend build, English/Korean catalog checks, changed-file encoding and LF checks, and `git diff --check`.
- Focused Chromium cases verified bare and Ctrl-modified log navigation, scrollbar paging and dragging, following, search, selection, clipboard contents, selected-text dragging and zero log-input writes. DSR and Win32 negotiation replies remained functional. Both composers delivered exact multiline clipboard text, including Korean text. CDP exercised Korean IME composition in both composers. Runner foreground fixture checks covered one-character replies, menu arrows, Enter confirmation, Escape cancellation and empty-composer Ctrl+C. The tab Interrupt action still issued `/interrupt`.
- Focused Task 631 regressions verified original-text delivery, Runner-owned slash and Target rejection diagnostics, submission queued during explicit settings and attachment ownership, and changed attachment inventory before delivery. Updated stale test assertions for the existing draft history, preference normalization, and leased inventory sampling. The two isolated Runner TARGET_REQUIRED trace cases timed out in the concurrent attempt and passed on a single-worker repeat.
- The Windows `terminal-commands` probe passed with the installed Runner and released its resources. WebView2 observed log focus, each navigation key with and without Ctrl, scrollbar paging, search, retained selection, and clipboard copying with restoration. It also observed Ctrl+0 selection with steady viewport width and device scale. Evidence is in `temp/native-probe/3ae1410a-b25c-4b40-ba4b-683c56b46b86/terminal-commands/evidence.json`.
- Physical Windows Korean IME, native text dragging, and foreground menu confirmation, cancellation and interruption against the installed Runner were unverified. Headless Chromium verified composition and drag behavior, and the simulated transport verified the exact foreground PTY writes.

## 5. User Verification Message
- Focus the Runner log to move through output, search and copy. Use the composer to submit instructions or respond to Runner prompts. Ctrl+0 opens Single Entry with default preferences, and Ctrl+1 through Ctrl+9 follow the visible Runner order. Text editors keep Ctrl+Shift navigation chords for text selection.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"635","task_workload_id":"9bc8c3677e1246798051c80d1cee050c"}
<!-- TASK_END_RUNTIME_METADATA_END -->
