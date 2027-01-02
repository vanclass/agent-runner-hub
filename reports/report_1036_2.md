# Task Report

## Task Info
- Task Number: 1036
- Task Title: Identify reserved editing commands in Keyboard shortcuts
- Task Title (KR): Compact Settings 단축키 목록과 설정 편집
- Summary: The shortcut editor names reserved editing commands in English and Korean and keeps Save disabled until capture ends.
- Summary (KR): 단축키 설정에서 예약된 편집 명령의 이름과 충돌 이유를 한국어와 영어로 표시합니다. 키 입력 대기 중에는 저장할 수 없습니다.

## Purpose
긴 설명 때문에 기능별 키를 비교하기 어렵고, 저장한 조합을 실제로 쓸 수 있는지도 한눈에 알기 어렵습니다. 네 그룹의 단일 목록에서 고정 키와 변경 가능한 키를 구분하고, 충돌 원인을 해당 행에서 확인한 뒤 키보드만으로 변경을 마칠 수 있게 합니다.

## Work
- WG2-F1 (review 90d4b42e4a15aaab7339dbdf5e4df4c5c4a2ac4ded6586265510b66448e81384) identified a loss of command identity when capture rejected Ctrl+A and Ctrl+C. In src/hub/shortcuts.ts one lookup now both excludes the same six Ctrl combinations and identifies Select All, Copy, Paste, Cut, Undo and Redo. Shifted Redo and Paste as Plain Text still follow the existing draft conflict path and legacy exceptions.
- ShortcutSettings.tsx uses the existing row alert and locale catalogs. Unsupported input keeps its own guidance. Looking up a rejected chord keeps it out of the draft and avoids a second list of reservations in the dialog. No command, storage, layout or global handler changed.
- No specification impact. The docs/implementation_specs/IMPLEMENTATION_SPEC_INDEX.md route to hub_preferences.md and runner_terminals.md still describes row feedback, capture, log editing and navigation correctly. The same tests/e2e/preferences.spec.mjs and hub-shortcuts.spec.mjs cover the refined wording. The AgentRunnerHub project index has no additional rule for local keyboard feedback.

## Validation
- The background Windows Hub probe passed in a disposable WebView2 profile (native.json, native-en.png and native-ko.png). Synthetic DOM key events exercised Ctrl+A, Ctrl+C, Escape and Alt+K on Duplicate in both languages. The alerts named the commands, blocked Save, cleared on cancellation and allowed a new valid binding. This verifies renderer feedback without a new physical keyboard claim.
- npm run build passed with the existing chunk warning. An unquoted filter failed in the Windows shell before test execution (focused.log). The corrected npm run test:e2e selection across preferences, hub-commands and hub-shortcuts passed 45 cases and failed two (renderer.log). Ctrl+V displayed “Reserved for Paste” where a test looked for lowercase “reserved”. The stronger exact message assertion passed on rerun (paste.log). The other failure is detailed below.
- Both new locale cases passed for Ctrl+A/C/X/V/Y/Z and Ctrl+Shift+Z/V. Save stayed disabled for conflicts. Escape returned to Ctrl+D, plain Q showed separate guidance and Alt+K cleared the warning. Inspected 360 × 500 English light and Korean dark captures. The message fits below the waiting button, wraps in Korean and leaves the footer visible.
- Current tests also passed for held bindings, fixed and editable ordering, focus, modified Tab, restore, failure preservation, effective commands and hints. Reused WG2 generation 1 final views, legacy.log and native input and recovery records for unchanged styles, legacy priority, Tab traversal, cancellation and save. The original native observer failure remains recorded separately. Integrated restart and real IME belong to WG3.
- Screenshots and logs are under ir-220/artifacts/groups/WG2/candidates/2/role_invocations/1873f467ce454acfbd2d1b0e25df16a8/ including reserved-en.png and reserved-ko.png. Earlier settings, menu and native views remain under candidates/1/role_invocations/adbd84a7a1414ac9a4235cd3b712a986/.

## Findings
- The independent application menu order assertion in tests/e2e/preferences.spec.mjs omits the existing 러너 설정 일괄 변경… item and separator in Runner. It fails before opening shortcuts. Brief §14 excludes that menu issue, so the menu and its expected order are unchanged.

<!-- ISSUE_RUN_CANDIDATE_IDENTITY_BEGIN -->
artifact_ref_json: {"schema_version":"issue-run-candidate-report-v3","issue_run_id":"ir-220","work_group_id":"WG2","generation":2}
<!-- ISSUE_RUN_CANDIDATE_IDENTITY_END -->
