# Task Report

## Task Info
- Task Number: 1035
- Task Title: Run six Hub shortcuts and navigate the Runner menu by keyboard
- Task Title (KR): 신규 단축키 6종 실행과 러너 메뉴 키보드 조작
- Summary: The Hub now uses the active bindings for Runner cycling, duplication, menu navigation and bookmark actions. Menu and bookmark hints follow saved changes and omit held keys.
- Summary (KR): 허브에서 현재 지정한 단축키로 러너 탭을 순환하거나 복제하고, 메뉴와 북마크를 조작할 수 있습니다. 메뉴와 북마크 안내에는 저장한 변경 사항이 반영되며 충돌로 보류된 키는 표시되지 않습니다.

## Purpose
기존 허브는 새 단축키를 저장할 수 있지만, 해당 키를 눌러도 명령이 실행되지 않습니다. 사용자가 지시문을 작성하면서 선택한 러너를 복제하거나 탭과 북마크를 다룰 수 있도록 실제 실행 경로를 연결합니다. 기존에 지정한 키는 그대로 유지하고 메뉴와 툴팁에서도 현재 사용할 수 있는 키를 확인할 수 있게 합니다.

## Work
- WG1 found that the matcher limited execution to a small set of chords and the dispatcher omitted the six new actions. The existing capture listener now resolves all nine actions from the active preferences. It filters repeats and respects composition, modal, menu, local editing and search ownership. No global registration or storage migration was added.
- Runner cycling follows displayed Runner identities and wraps within that list. From Single Entry it chooses the first or last Runner. The older bounded navigation still includes Single Entry. The selected row shares the menu's duplication callback and anchors keyboard opening to the row while retaining the actual focus return target.
- The menu clears an obsolete flyout during vertical navigation and restores focus on cancellation. A grouped action had focus without visible emphasis after pointer input. The menu style now applies its hover treatment to the focused action. Duplicate shows its effective shortcut. WG1 found that a restored Single Entry binding can own plain F2, so Rename now omits F2 only in that case.
- The mounted bookmark control exposes its own settings and saved-page commands. A missing URL opens settings. Direct opening shares validation, scheduling and the existing Chrome new-tab action with the dialog, without reading draft or completion content. Its hints retain the URL and trigger, and a launch failure is visible outside the dialog.
- WG1 retained the saved-first conflict rules, including an exclusive legacy Ctrl+D and a blank conflicting default. The tests now cover actual command effects and edited bindings in addition to capture. The AgentRunnerHub project policy index and existing specifications led to updates in hub_preferences.md, runner_terminals.md and IMPLEMENTATION_SPEC_INDEX.md. Runner retrieval, browser automation, recovery and the settings layout were left unchanged.

## Validation
- npm ci and the production build passed. Vite warned about large chunks. The Windows native probe also built the debug WebDriver application and checked the ordinary Rust library. WG1 checked the specification links and Git whitespace.
- The focused Chromium run passed 53 cases with test transports (renderer.log). It covered saved three-field settings, exclusive Ctrl+D, unrelated saves, conflict and write failures, restore, capture, Tab and Shift+Tab, editing, simulated composition, search and assignment. Reserved and numeric overlaps remain rejected. Contextual Enter, Ctrl+0, Ctrl+1–9, bounded Ctrl+Shift+PageUp/PageDown and Ctrl+Shift+End kept their prior behavior, including selection exceptions. The command cases saved six Alt remaps and checked immediate retirement of default routes.
- Both chord sets exercised zero, one and multiple Runners, Single Entry exclusions, retained drafts, wrapping and one command on held keys. Duplicate checks covered idle, active, suspended, exited and disconnected sources. Bookmark cases covered disabled and read-only states, independent tabs, validation, reset, copy, paste, cancel, saving, direct launch and failure. The IPC fixture recorded one open_new_tab with the saved owner URL and no completion payload.
- Seven navigation checks passed, including send, reorder and removal. One new Enter case initially missed fixture events. Enabling its bridge produced a pass (first.log). Inspection of initial.png then exposed the focus style defect. After the CSS fix all six affected cases passed (menu.log), including first-action Rename on one Enter, disabled items, flyouts and focus return. WG1 inspected first-action.png at 840 × 480. A separate held-key test initially targeted an inactive row after reload. Selecting it first verified the missing hint and retired cycling keys (held-final.log).
- WG1 reused Reports 1019 and 1030 for unchanged focus boundaries and Report 1033 for legacy restore. The separate sidebar and terminal input remain outside the six commands. The following are new Windows WebView2 observations, using isolated Hub profiles and native input. The original target became stale before input. WG1 verified readiness and reacquired a fresh window.
- Ctrl+Shift+M opened the selected Runner menu from the row, composer and log search. The terminal input did nothing. Stop Runner was first and visibly focused. Down, End, Up and Home tracked the actions. Escape restored row or search focus. Ctrl+Tab dismissed to the composer without switching.
- Ctrl+D from the composer created and selected one adjacent tab. Ctrl+Tab wrapped to the first Runner and Ctrl+Shift+Tab returned to the last. Ctrl+0 entered Single Entry, Tab reached Paste and reverse cycling from Paste selected the last Runner.
- Ctrl+B focused the Runner URL input and selected the saved text on Single Entry. Ctrl+Shift+B without a URL opened Runner settings. With a saved Single Entry URL, focus changed and the final input receipt was uncertain. Without replay, WG1 verified the exact argument of the Chrome child of Hub PID 32592 and the Example Domain window title. Hub also reported a launch error.
- In a second native profile, Alt+M focused Stop Runner from the composer. Escape restored the composer, Alt+D selected one adjacent copy, Alt+J moved back and Alt+K moved forward. Single Entry ignored Alt+M and Alt+D. Alt+B selected all 32 URL characters. Alt+Shift+B moved focus away. The input receipt was uncertain, but the isolated loopback server recorded exactly one document navigation to the saved path and Chrome displayed the expected page title. Neither browser action was replayed.
- After the F2 hint correction, all four focused cases passed (entry-hint.log) and the final build passed (entry-build.log). Plain F2 went to Single Entry when saved there. Alt+F2 and Ctrl+F2 left the plain Rename hint available. The Windows runs used Ctrl+0 for Single Entry and preceded this display-only correction. No new native key handling was introduced by that correction.
- WG1 found no new competing host action on the exercised eligible inputs. Renderer checks cover equivalent contexts and repeat suppression. The full Korean IME and restart checks remain with integrated verification.

## Findings
- Both Chrome launches reached their destinations despite the error from the existing browser action. The remapped request arrived about 19 seconds after the Chrome process started. That exceeds the adapter's 15-second discovery period and could explain the error. The exact failure stage was not observed. WG1 retained the existing confirmation and error handling as required.
- The two Hub processes exited, both desktop leases settled and the loopback listener stopped. The probe launchers had not returned their final cleanup records. WG1 preserved their cleanup ownership and did not close Chrome. Automatic approval blocked deletion of an earlier stale probe directory.

<!-- ISSUE_RUN_CANDIDATE_IDENTITY_BEGIN -->
artifact_ref_json: {"schema_version":"issue-run-candidate-report-v3","issue_run_id":"ir-220","work_group_id":"WG1","generation":1}
<!-- ISSUE_RUN_CANDIDATE_IDENTITY_END -->
