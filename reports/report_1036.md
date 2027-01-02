# Task Report

## Task Info
- Task Number: 1036
- Task Title: Compact shortcut settings and keyboard editing
- Task Title (KR): Compact Settings 단축키 목록과 설정 편집
- Summary: The Hub now shows all 16 shortcuts together, identifies conflicts by action and applies saved changes immediately.
- Summary (KR): 허브에서 단축키 16개를 한 목록으로 확인하고, 충돌하는 기능을 행별로 파악할 수 있습니다. 저장한 변경 사항은 즉시 반영됩니다.

## Purpose
긴 설명 때문에 기능별 키를 비교하기 어렵고, 저장한 조합을 실제로 쓸 수 있는지도 한눈에 알기 어렵습니다. 네 그룹의 단일 목록에서 고정 키와 변경 가능한 키를 구분하고, 충돌 원인을 해당 행에서 확인한 뒤 키보드만으로 변경을 마칠 수 있게 합니다.

## Work
- I replaced the explanatory block with one scrolling list in ShortcutSettings.tsx. The four groups follow Brief §11.3. The existing dialog supplies the title, close control and dismissal behavior. Local rules in hub.css keep the header and actions visible and align fixed and editable keycaps. Narrow rows put the combination below the name.
- I kept one draft map and one active capture. The dialog derives keycaps, scope notes and conflict messages from the shared definitions, current settings and projected draft. Storing display strings separately would have required synchronizing edits, reset and reload. HubPreferences remains the only writer. The Hub changes the active bindings after a successful write.
- I reused WG1’s published matcher, menu and bookmark owners. An occupied default names the owner, and a retained F2 binding for Single Entry also marks Rename unavailable. The modal handles Ctrl+Tab locally when idle and as a chord during capture. Escape cancels capture before dismissal.
- Updated English and Korean labels, the existing browser checks and the native settings selectors. Added keyboard-only, layout, held-key and live-remap coverage. I preserved the Korean CSS tuning comments and added guidance for the new sizing and spacing controls.
- Updated docs/implementation_specs/hub_preferences.md to explain the changed dialog. IMPLEMENTATION_SPEC_INDEX.md line 92 still points to the relevant preference, navigation, source and test owners. runner_terminals.md remains accurate for navigation, editor exceptions and mode-specific submission. The AgentRunnerHub policy index listed only a Runner retrieval policy, which did not apply.

## Validation
- npm ci succeeded. The first build caught a type guard narrowing a chord to never and a generic element without focus(). I corrected both types. The rebuild and final npm run build passed with the existing Vite chunk-size warning.
- The project Chromium fixture passed 44 focused tests. I reduced highlight spill into adjacent rows, clarified held-key ownership and search scope, and preserved control activation after keyboard focus moves. The updated run passed 45 checks (final-focused.log). Five additional cases passed (legacy.log), including the extended live remap and composer mode guards.
- With Ctrl+D retained for Single Entry, saving Alt+M retired Ctrl+Shift+M, opened the menu from Alt+M and left Ctrl+D selecting Single Entry with two Runners unchanged. Default and custom commands, menu focus, bookmark hints, numeric conflicts, modified Tab, capture cancellation, dismissal, restoration and failed writes passed. The tests use simulated Runner and storage failure conditions. WG1’s unchanged dispatcher and Reports 1019, 1030 and 1035 supply prior host context only.
- I compared the §11 table and rendered dialog across both locales and themes. Desktop key edges matched within one pixel. At 360 × 500 the four-key chord fit without horizontal overflow and the footer stayed in place when keyboard focus reached the bottom. The shell fixture shows a simulated process warning behind the modal.
- Retained screenshots in WG2 Candidate 1 Worker diagnostics, invocation adbd84a7a1414ac9a4235cd3b712a986, include final-initial.png, final-bottom.png, final-capture.png, final-conflict.png, final-held.png, final-narrow.png, final-shortcuts-{en,ko}-{light,black}.png and final-menu-Alt.png.
- Both locale catalogs have matching shortcut keys and placeholders. UTF-8 readback, LF, Korean comment preservation, indexed paths and anchors, and git diff --check passed.
- Windows WebView2 received real keyboard input in a disposable Hub. The stale target receipts showed no input. In the replacement instance Ctrl+Tab moved focus locally while idle and conflicted with Next Runner tab during capture. Both rows named the other action and Save was disabled. I assigned Alt+K to Single Entry, cancelled a second capture with Escape and reached Save with Ctrl+Shift+Tab. Enter closed the dialog, returned focus to the menu and stored Alt+K with Next Runner still on Ctrl+Tab.
- The temporary observer returned the conflict as an error field. WebDriver treated it as an exception and the probe failed before desktop release. I kept native-failed.json and observed the existing state through a string response without repeating the conflict input. See native-recovery.log, native-input.json and the native screenshots. This was a targeted input check. Real IME and integrated restart remain outside this check.

## Findings
- Desktop release succeeded. After verifying the fixture identity, I used the project shutdown routine and confirmed process exit and listener closure. Two disposable stages remain under D:\Codex\agent-workspace\Temp. Automatic approval review blocked removal of hub-native-mMwpDh by policy. The probe retained hub-native-o0EzNO after its settlement error.
- Automatic approval review also blocked cleanup of the ignored temp/wg2-1036 verification files by policy. These files remain local.

<!-- ISSUE_RUN_CANDIDATE_IDENTITY_BEGIN -->
artifact_ref_json: {"schema_version":"issue-run-candidate-report-v3","issue_run_id":"ir-220","work_group_id":"WG2","generation":1}
<!-- ISSUE_RUN_CANDIDATE_IDENTITY_END -->
