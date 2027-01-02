# Task Report

## Task Info
- Task Number: 1038
- Task Title: Windows Hub shortcut verification and Korean IME fix
- Task Title (KR): Windows 허브 통합 검증과 결함 수정 및 화면 증거 확보
- Summary: The Hub now keeps Korean drafts intact across all ten tested shortcut combinations. A saved menu shortcut survived a real restart, and all 44 final Chromium checks passed.
- Summary (KR): 한글 조합 중에 단축키 10개 조합을 눌러도 입력 내용과 포커스가 유지됩니다. 허브를 종료하고 다시 실행한 뒤에도 저장한 메뉴 단축키가 작동했으며, 최종 Chromium 검사 44건이 모두 통과했습니다.

## Purpose
키가 전달됐다는 기존 관찰만으로는 설정을 바꾼 후 명령이 실행되는지, 재시작 후에도 유지되는지 판단하기 어렵습니다. 통합된 Windows 허브에서 이 흐름과 실제 한글 조합 중의 입력 보호를 확인하고, 발견한 결함을 고친 뒤 화면과 항목별 결과를 남겨 후속 검토가 가능하게 합니다.

## Work
- WG3 reproduced a defect in the integrated build. While WebView2 was committing 가, Ctrl+D created a copy, Ctrl+B opened settings and Ctrl+Tab left Single Entry. The modifier went down during composition but the command could reach normal dispatch as composition finished. See `restart-observed.json` steps 32, 36 and 48.
- In `src/hub/shortcuts.ts`, the existing Hub listener now remembers a Ctrl, Alt or Meta chord begun during composition through modifier release or blur. It uses the current binding and held-key checks. This avoids a timer and keeps both composers on the same command path. Storage, command owners, other settings and global input are unchanged.
- WG3 added the event ordering to `tests/e2e/hub-commands.spec.mjs` and documented it under Hub keyboard navigation in `runner_terminals.md`. The specification index, preference contract and existing links still apply. No further in-scope implementation or design changes were needed.

## Validation
WG3 retained the logs, actual screenshots and native observations in `D:/Codex/agent-workspace/runs/workloads/issue_runs/ir-220/artifacts/groups/WG3/candidates/1/role_invocations/928699a582214870a09a1700b01dd109/`. The Windows tests used disposable Hub profiles and a fixture account. WebDriver read the state and prepared focus. Native keys targeted the foreground WebView2 window.

| Command | Scope and outcome | Tested remap |
| --- | --- | --- |
| Ctrl+D | Pass on the selected Runner. One adjacent copy had a new identity and an empty draft. Stopping it left the original ready with its own draft. | Alt+D |
| Ctrl+Shift+M | Pass on the selected Runner. The anchored menu focused Stop. One Enter stopped the disposable copy. Home, End, arrows and both Move flyout paths worked. Escape returned to the invoking composer or log search. | Alt+M |
| Ctrl+B | Pass on both screens with integration enabled. The current bookmark opened with URL focus. Saved text was selected and drafts stayed separate. | Alt+B |
| Ctrl+Shift+B | Pass for opening the saved page and for empty-address fallback to the current screen’s settings. See Findings for Chrome feedback. | Alt+Shift+B |
| Ctrl+Tab | Pass from either screen. Single Entry entered the first Runner and the last Runner wrapped to the first. Enabled Paste also reached the first Runner. | Alt+K |
| Ctrl+Shift+Tab | Pass from either screen. Single Entry entered the last Runner and reverse cycling skipped Single Entry. Bounded Ctrl+Shift+PageUp still reached Single Entry from the first row. | Alt+J |

- **Windows IME passed after repair.** In `ime-result.json` and `ime-matrix.json`, steps 6–24 cover the six Runner defaults, 27–38 cover both bookmark and cycle pairs on Single Entry, and 84–87 cover Alt+M. Each began with trusted Korean composition and composing 가 input. Modifier release was outside composition. The observer recorded no separate compositionend event. Successive fresh compositions, retained syllables across tab changes and the two Space controls confirmed commit. No submission, draft loss, menu, dialog, new row or movement occurred during those chords. The commands worked after release. Steps 39–127 also cover navigation, current hints, search, remapping, restoring, Enter and flyouts.
- **Persistence and compatibility passed.** Before the IME fix, Windows PID 40812 loaded three saved keys. Saving Alt+M retired Ctrl+Shift+M. After exit, PID 46212 showed and ran Alt+M. An injected write error left the reset draft and alert visible while storage retained Alt+M. Cancel kept it active. Saving defaults restored the nine values, menu and Ctrl+D hint. See `edit-observed.json`, `restart-observed.json`, `remap.png`, `retired.png`, `saved.png` and `storage-error.png`. The repair left this storage and ordinary dispatch path intact. WG3 repeated capture, save, retirement, execution and restoration on the repaired build.
- **Conflict hold.** With Ctrl+D already saved for Single Entry, pressing it from a Runner selected Single Entry alone. Duplicate stayed unassigned without a hint across unrelated edits. Keep the saved assignment until the user frees it or assigns a distinct available key. No replacement was chosen. WG3 found no additional host conflict in the tested cases.
- **Reuse.** Reports 1019 and 1030 cover delivery only. The 26 ordinary cases comprise Runner row, composer and log search plus Single Entry composer and enabled Paste. The 20 suppressed, six locally handled and four separate sidebar cases retain their original scope. Report 1033 covers saved priority and numeric collisions. Reports 1035 and 1035_2 cover Windows default and Alt command results, including Chrome. Reports 1036 and 1036_2 cover the existing editor. WG3 reused these unchanged paths and checked the integrated behavior above. The six remaps use the same matcher as the defaults. Other host combinations remain individually unverified.
- **Renderer passed.** Installation and production build succeeded with the existing chunk warning. Chromium passed 42 initial checks. One of six supplemental checks timed out during setup and passed unchanged on retry. All 44 final checks passed in `fixed-chromium.json`, including all six remaps, repeats, keyboard capture and focus, overlay priority, hints, reorder, editing, search, send, assignment, URL ownership and failure handling, rollback and legacy saves. Browser calls and submission in these tests used fixtures. The synthetic commit test supplements the native observations.
- **Layout passed.** WG3 confirmed the four groups in instruction, navigation, tab management and bookmark order, nine editable rows, seven muted fixed rows, aligned key labels, contextual help, accessible keyboard capture and inline conflicts with Save disabled. No material Compact Settings difference was observed. See `final-initial.png`, `bottom.png`, `final-capture.png`, `final-conflict.png`, `held.png`, `final-shortcuts-{en,ko}-{light,black}.png` and `narrow.png` for the pinned header and footer at 360 × 500. See `fixed-menu.png` for first focus, `fixed-flyout.png` for Move and `menu-custom.png` for Alt+D.
- **Test setup.** Both Windows smoke cases passed. A mismatched launch exited 101, a stale window expired before input and three observer operations targeted unavailable controls. WG3 used a focusable build, fresh window acquisition and separate captures, then corrected observation for restart and the repaired build. The probe exited normally and released the listener. Fixture runtime warnings behind the menu reflect the disposable installation. No new regression was observed.

## Findings
- **Unverified cause of browser feedback.** Report 1035 records uncertain final input receipts after focus moved. Chrome received the exact saved Single Entry address and displayed Example Domain. The remap produced one matching loopback navigation and the expected title. Hub also reported a launch error in both cases. WG3 reused those observations without repeating external launches. The existing browser owner should trace confirmation timing separately before changing its error handling.

<!-- ISSUE_RUN_CANDIDATE_IDENTITY_BEGIN -->
artifact_ref_json: {"schema_version":"issue-run-candidate-report-v3","issue_run_id":"ir-220","work_group_id":"WG3","generation":1}
<!-- ISSUE_RUN_CANDIDATE_IDENTITY_END -->
