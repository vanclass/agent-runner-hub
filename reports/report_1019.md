# Task Report

## Task Info
- Task Number: 1019
- Task Title: Assess Windows Hub shortcut delivery and conflicts
- Task Title (KR): Windows 허브의 단축키 전달과 충돌 확인
- Summary: WebView2 delivered 52 shortcut presses once each. Six modified Tab cases had existing effects. Korean composition remains unverified.
- Summary (KR): WebView2에서 단축키 입력 52건이 각각 한 번씩 전달됐습니다. 수정 키와 Tab을 함께 누른 6건은 기존 동작과 겹쳤습니다. 한글 조합 중 전달 여부는 미검증입니다.

## Purpose
같은 키도 지시문 입력창과 메뉴에서 다르게 처리될 수 있습니다. Windows 허브에서 여섯 조합이 실제로 전달되는지 확인해 기존 동작을 지키면서 새 단축키를 적용할 수 있는 조건을 구분합니다.

## Work
- WG1 assessed delivery only. Production commands, shortcut settings and assignments are unchanged. The AgentRunnerHub project index had no applicable retrieval change. The attached plan limits activation to confirmed routes.
- Each column includes Ctrl. S means Shift. U means usable at the observed focus with default settings. G means delivery confirmed for suppression only. C means an existing local action competes. ? means unverified and held. A dash means outside that owner’s scope.

| Owner and focus | D | S+M | B | S+B | Tab | S+Tab |
|---|---|---|---|---|---|---|
| Runner row | U | U | U | U | U | U |
| Runner instruction | U | U | U | U | U | U |
| Runner log query | U | U | U | U | U | U |
| Runner Settings menu | G | G | G | G | G | G |
| Runner context menu | G | G | G | G | C | C |
| Runner Shortcuts dialog | G | G | G | G | C | C |
| Runner Korean composition | ? | ? | ? | ? | ? | ? |
| Single Entry button after Tab | — | — | U | U | U | U |
| Single Entry instruction | — | — | U | U | U | U |
| Single Entry log query | — | — | — | — | — | — |
| Single Entry Settings menu | — | — | G | G | G | G |
| Single Entry Shortcuts dialog | — | — | G | G | C | C |
| Single Entry Korean composition | — | — | ? | ? | ? | ? |

- Keep menus, dialogs, key capture and IME in control. Right-click the Runner row and press either modified Tab to dismiss its menu. Reopen for the reverse direction. In Settings → Shortcuts, Ctrl+Tab moves from the heading to a button and Ctrl+Shift+Tab wraps focus back within the dialog. Cycling too would change the background tab. Preserve dismissal and focus containment. The Settings menu itself stayed open on Language.
- Existing custom bindings override U. Restore any proposed letter chord as entry or assign in the three-field map. It resolves to that command, risking a simultaneous jump or assignment if reused. Keep entry and enabled, focused instruction assignment intact. Hold only the colliding new binding. For discussion only, Alt+D, Alt+Shift+M, Alt+B and Alt+Shift+B change the modifier. Ctrl+Alt+Right/Left change the cycling key and avoid Tab handling. None is validated or substituted.

## Validation
- Built the Tauri debug native-webdriver probe and checked the ordinary Rust library. Windows 10.0.26200 x64, installed WebView2 159.0.4402.78, 120 DPI, fresh isolated profile and one Runner. The original window expired before input. Reacquired PID 17108, HWND 3282406 through Computer Use. A pointer recipient rejection interrupted menu reentry. Keyboard selection and a verified row location allowed the remaining checks.
- windows_input.json records 52 trusted keydown/keyup pairs in the Hub window after its capture handler. Each chord arrived once without repeat. The 26 U and 20 G presses showed no competing focus, draft, query, selection, tab count, menu, dialog or navigation change. Six C presses triggered the local effects above. Native foreground stayed on the Hub throughout input. These are delivery observations with 120 ms follow-up and focus events. Finished commands and final-build behavior remain outside WG1.
- Ctrl+0 selected Single Entry and Ctrl+1 returned to the Runner. Plain Tab moved from the Single Entry instruction to a button and Shift+Tab returned. Ctrl+Shift+F opened the Runner query only. runnerLogKeys.ts keeps Ctrl+F, F3/Shift+F3, Escape, query Enter/Shift+Enter and editing navigation separate. The supplied navigation evidence and shortcuts.ts preserve bounded Ctrl+Shift+PageUp/PageDown including Single Entry, Ctrl+Shift+End, editor selection, Enter, Shift+Enter and mode-specific Ctrl+Enter.
- binding_probe.json records in-memory production parser and dispatch assertions after fixing an initial quoting error. Ctrl+1–9 resolve as Runner ordinals and reject overlapping entry values. Ctrl+0 selects entry. All four letters restore for either single binding. Plain and modified Tab fail capture, a parser gap independent of native receipt. Composition and keyCode 229 suppress synthetic capture. The supplied Playwright fixture cannot prove OS delivery.
- Neither instruction field produced compositionstart on native R. Backspace restored both empty drafts. Computer Use lacks a Hangul toggle. Hold all IME cells until active Korean composition, one delivery and no competing or background command are observed. Require that same single-delivery check before enabling any changed pairing. No global interception.
- Desktop input settled. The owned process exited with code 0 and released its listener. Candidate scratch was removed. Automatic approval review blocked recursive cleanup of the verified host staging directory D:\Codex\agent-workspace\Temp\hub-native-wT79XR.

<!-- ISSUE_RUN_CANDIDATE_IDENTITY_BEGIN -->
artifact_ref_json: {"schema_version":"issue-run-candidate-report-v3","issue_run_id":"ir-218","work_group_id":"WG1","generation":1}
<!-- ISSUE_RUN_CANDIDATE_IDENTITY_END -->
