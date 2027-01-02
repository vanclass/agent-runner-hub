# Task Report

## Task Info
- Task Number: 1035
- Task Title: Hub keyboard commands and safe bookmark fallback
- Task Title (KR): 신규 단축키 6종 실행과 러너 메뉴 키보드 조작
- Summary: All six shortcut commands retain their effective bindings. Opening an unset URL now leaves both owners unchanged until Save. Three-Runner tests distinguished forward and reverse cycling.
- Summary (KR): 새 단축키 6종은 현재 설정된 키로 실행됩니다. 저장된 URL이 없을 때 설정 창을 열어도 저장하기 전까지 Single Entry와 러너의 북마크는 바뀌지 않습니다. 러너 3개로 양방향 순환 이동을 확인했습니다.

## Purpose
기존 허브는 새 단축키를 저장할 수 있지만, 해당 키를 눌러도 명령이 실행되지 않습니다. 사용자가 지시문을 작성하면서 선택한 러너를 복제하거나 탭과 북마크를 다룰 수 있도록 실제 실행 경로를 연결합니다. 기존에 지정한 키는 그대로 유지하고 메뉴와 툴팁에서도 현재 사용할 수 있는 키를 확인할 수 있게 합니다.

## Work
- WG1 retained the six command routes, input guards, menu focus and shortcut hints from Candidate 1 (Report 1035). The correction covers URL-1 and NAV-1 from the review of 30cdc2c. It leaves the settings redesign and integrated checks to their assigned groups.
- URL-1 arose because Open saved URL called the ordinary bookmark opener, which initializes an unset owner. In src/hub/WorkCompletionUrlSettings.tsx the fallback now prepares only a dialog draft. Save still writes through the Single Entry preference or the selected Runner tab record. The button and Ctrl+B retain their original initialization. Saved addresses still use the existing new-tab action.
- For NAV-1, two Runners hid any direction error. WG1 extended tests/e2e/hub-shortcuts.spec.mjs before removal to check three stable identities and separate drafts. The navigation implementation needed no change.
- WG1 checked the AgentRunnerHub project index. No Runner request or retrieval path changed. The existing specification in docs/implementation_specs/hub_preferences.md now distinguishes draft initialization from owner initialization. IMPLEMENTATION_SPEC_INDEX.md still routes to the correct owners and tests, and runner_terminals.md already describes the observed order.

## Validation
- The Candidate production build passed (build.log) with the existing Vite chunk-size warning. Seven focused Chromium cases passed using the project fixture and simulated native transport (correction.log). Git whitespace and the affected specification links were checked separately.
- In tests/e2e/work-completion-url.spec.mjs, Ctrl+Shift+B focused an empty field on both screens. Neither record existed while open or after editing and pressing Escape. The fixture recorded no browser or completion action. Enter then saved only the Runner value. Related checks covered read-only access, validation, draft actions and restoration. The light English and dark Korean dialog captures showed readable URL, trigger and action controls.
- With three Runners, Ctrl+Tab from Single Entry chose the first and Ctrl+Shift+Tab chose the last. From the middle they chose the third and first respectively. The count stayed at three and all drafts survived. Removal, rename, addition and remap reload also passed.
- Both default and Alt command cases passed again in tests/e2e/hub-commands.spec.mjs. The selected Runner menu and adjacent duplicate remained Runner-only. Both screens supported settings, saved URL opening and cycling. Holding Duplicate or Open produced one effect.
- WG1 reused Candidate 1 renderer, navigation, menu and preference evidence for unchanged input priority, copy state, saved-first restore, editing, search, send and assignment. A stored Ctrl+D still holds the conflicting duplicate default. No new conflict was found.
- Report 1035 and the retained default and remap samples cover unchanged Windows WebView2 delivery, Ctrl+Shift+M menu focus and return, Ctrl+D copy, both cycle keys, Ctrl+B selection and Ctrl+Shift+B navigation. The correction changes only the renderer write on a missing address. No native input or launch was repeated. Windows delivery evidence does not establish the new storage assertions.
- The earlier Chrome destinations were observed despite uncertain final input receipts and Hub error feedback. The cause remains unconfirmed. Actual Korean IME commit and restart checks remain with integrated verification.

<!-- ISSUE_RUN_CANDIDATE_IDENTITY_BEGIN -->
artifact_ref_json: {"schema_version":"issue-run-candidate-report-v3","issue_run_id":"ir-220","work_group_id":"WG1","generation":2}
<!-- ISSUE_RUN_CANDIDATE_IDENTITY_END -->
