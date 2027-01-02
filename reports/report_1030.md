# Task Report

## Task Info
- Task Number: 1030
- Task Title: Recover Hub shortcut preferences and correct focus and Enter checks
- Task Title (KR): 허브 단축키 설정 복구 및 포커스와 Enter 검증 수정
- Summary: Recovered the nine-action editor and preference model. Corrected Paste focus eligibility and verified independent Enter destinations. Six new commands remain undispatched.
- Summary (KR): 아홉 동작의 편집과 설정 저장 기능을 복구했습니다. 붙여넣기 버튼의 적용 범위를 바로잡고 두 입력창의 Enter 전송 대상을 각각 확인했습니다. 신규 명령 여섯 개는 실행하지 않습니다.

## Purpose
Recover useful unpublished shortcut implementation work from the discontinued IR-218 WG2 attempt, resolve its outstanding review findings and establish a verified implementation baseline for subsequent IssueRun work without losing existing user preferences or newer Project changes.

## Work
- Kept one v1 projection and the existing editor instead of a parallel store or mandatory migration. The settings draft, saved preference and Hub snapshot have separate lifetimes. Only the existing save callback publishes a validated map. No new wrapper, full-owner dependency or command handler. The preference and keyboard specs describe the boundary for later consumers.
- Read-only recovery from AgentRunnerHub branch `issue-run/ir-218-wg-2`, sharing `D:/Codex/agent-runner-hub/.git`. WG1 `50ebb04adb3edd992f2d1cc4f0bcc72ae10a3837` → sole candidate commit `8cfae69778c37c2e1a3588b5d868260ec343735e`. No staged, unstaged or untracked files. No missing source identified. Excluded ignored dependencies, builds and test output, report 1023 and all execution state.
- Attempt `ab1b596ab61087ec986624acf5bc96ff:0` recorded the base as both revisions. Git and revision review `8a4aa198ac23486493ecbd8c82ace79d` establish the committed head and rejection. Its focus comparison used no new native input. Verified the referenced WG1 windows_input and WG2 shortcut_checks digests. Prior Chromium results included a 10/30 run and 20 repaired cases.
- Compared with TaskRun `8fb82ab79fe086ec01c08ee138c35eecde453af5`. No equivalent nine-action change. Applied localized hunks, retaining later changes to both catalogs and both specs. Reused the shared definitions, parser, numeric and conflict rules, editor, save transaction, tests and Tauri fixture metadata. Replaced the mistaken sidebar predicate, constrained pending matches to observed chords and ignored IME capture events. No new keyboard listener or command dispatch.
- `src/hub/shortcuts.ts` owns definitions and matching. Valid saved fields win before defaults, legacy fields first. Conflicting defaults stay empty. The numeric family covers 1–9, excluding zero. `ShortcutSettings.tsx` edits the whole map. `HubPreferences.update` checks storage before publishing. Hub updates its snapshot only on success. Rejection preserves the prior map, stored bytes or competing write, draft and diagnostic.
- Updated existing `docs/implementation_specs/hub_preferences.md` and `runner_terminals.md` for restoration, save and focus boundaries. The existing IMPLEMENTATION_SPEC_INDEX.md keyboard route still resolves to both headings, owners and the preference and Hub shortcut tests.
- 기존 설정을 먼저 복원하고 충돌하는 기본값만 보류합니다. 저장 실패 시 기존 단축키와 편집 내용을 유지합니다. 이전 후보의 실행 기록은 옮기지 않았고 최신 번역과 문서 변경을 보존했습니다.

## Validation
- Windows evidence from the current Tauri debug native-webdriver probe, isolated profile, one Runner, PID 26380, HWND 1971998, 120 DPI. Computer Use supplied keys. WebDriver set up focus and recorded trusted events and 120 ms state samples. 77 keydowns and 77 keyups including setup, no composition events. Native input and process teardown settled. Local probe evidence `temp/native-probe/5ee5a742-ba8b-4d84-ae15-c4e1f4e9e018/wg2-1030/evidence.json`, SHA-256 `416a07ce313bd6370edb9993a6e35fab932f97b73acf047e8494947b03c43bfe`.
- The table compares report_1019.md and fresh WebView2 delivery. Every column includes Ctrl and S means Shift. U means one nonrepeated keydown with unchanged sampled selection, focus, row count, overlays and draft/query lengths. G means suppression only. C means a local effect must win. H means delivered, intentionally held. A dash is outside scope. No new command effect was tested.

| Focus | D | S+M | B | S+B | Tab | S+Tab |
|---|---|---|---|---|---|---|
| Runner active row | U | U | U | U | U | U |
| Runner instructions | U | U | U | U | U | U |
| Runner Search log input | U | U | U | U | U | U |
| Single Entry instructions | — | — | U | U | U | U |
| Single Entry Paste after Tab | — | — | U | U | U | U |
| Single Entry sidebar | — | — | H | H | H | H |
| Runner Settings, Language | G | G | G | G | G | G |
| Single Entry Settings, Language | — | — | G | G | G | G |
| Runner context menu button | G | G | G | G | C | C |
| Runner shortcut dialog | G | G | G | G | C | C |
| Single Entry shortcut dialog | — | — | G | G | C | C |

- Fresh observations cover all 26 ordinary, 20 suppression and six competing WG1 cases. Reused WG1 for unchanged local behavior only. Native Tab identified Paste and Shift+Tab returned to the field. Four additional sidebar receipts are separate from that route and remain outside the recovered matcher. Ctrl+0/1 changed surfaces. Ctrl+Shift+F opened Search log. Escape closed it.
- Both modified Tabs dismissed a freshly opened Runner context menu. In each dialog the letters left the heading focused. Ctrl+Tab moved from the heading to Assign instruction and Ctrl+Shift+Tab from there to a dialog button. With Assign focused and capturing, each modified Tab changed only the displayed draft and was prevented. First Escape canceled capture, second closed the dialog. An earlier scripted click from a subsequently disabled button left focus on BODY. That press did not capture. Keyboard traversal restored the actual button before checking capture.
- Windows에서 Tab으로 이동한 곳은 사이드바가 아니라 붙여넣기 버튼이었습니다. 일반 입력 26건, 억제 20건, 메뉴 닫기와 대화상자 이동 우선 6건을 다시 확인했습니다. 사이드바 4건은 별도 관찰 후 보류했습니다.
- Reviewer Enter finding resolved in `tests/e2e/hub-shortcuts.spec.mjs`. With default assignment enabled and two Runners, captured the selected PTY and verified the sole work.submit across sessions contained “selected Runner only” for that PTY. The separate Single Entry draft remained unsent and row count stayed two. Independent repeated Enter assigned “default shortcut once” once to pty-1. Restored Alt+Enter also assigned once. Chromium used simulated transport.
- Reviewer focus correction uses the actual enabled `InstructionTextarea.tsx` Paste button. WG1 event 135 traversed from the textarea to a classless button. Events 139/141/143/145 cannot establish sidebar eligibility. Chromium traversed Tab to Paste (Ctrl+V), matched the four shared chords, returned with Shift+Tab and separately held all six on the Single Entry sidebar.
- `npm run build` passed with the existing chunk warning. Native debug probe and ordinary library check built. Catalog tests 3/4. Direct checker output identical before and after, 81 diagnostics with SHA-256 `9f12146bcbd05eeca1d11d20195d3d0629a79e7de6235b63c87ec203260ac314` over LF-joined lines. No shortcut diagnostics.
- Final Chromium run `4eb22150-47a0-45ba-a24d-75a8e25d75ef` ran all 106 cases in hub-shortcuts, preferences, runner-navigation-keyboard and log-viewport. 102 passed, including all shortcut, keyboard navigation and log viewport cases. Exercised old, fresh, malformed and partial records, saved priority, numeric overlaps including shifted digits, reserved keys, capture cancellation, swapping, reload, reset, read/write faults and competing writes. Inspected English light and Korean black renders at 1280×800. All rows and actions fit.
- Four failures reproduced on the starting revision. External-count ArrowDown skipped the expected restart item, the Korean menu included bulk settings and a separator, transient account settings were absent after recreation, and the older concurrent-theme test could not click Black. These exercise menu order, transient storage without a native attachment and a theme selector outside the changed shortcut save flow. Kept them out of scope. Shortcut-specific concurrent protection passed.
- Chromium에서 단축키와 포커스 이동, 두 입력창의 전송 대상, 충돌과 저장 실패를 확인했습니다. 106건 중 102건이 통과했고 나머지 4건은 변경 전에도 재현됐습니다. 번역 진단 81건도 동일했습니다.
- Initial Chromium batch reached the 120-second suite limit after 84 passes and three failures. Isolated baseline comparison first lacked the preview catalog. Restored the native source inputs and reproduced the missing currentWindow fixture error and four unrelated failures. Subsequent runs included setup timeouts and mixed React dependencies from the temporary comparison tree. Removed its HTML entry points and verified the new Vite dependency paths before assessing the replacement run.

## Findings
- Reissue can use the nine-action contract and both corrected review cases. Keep the six handlers for WG3, Compact Settings for WG4 and native restart, actual effects and full acceptance for WG5. WG2 observes input eligibility only. Saved collisions retain priority. Unmeasured chords for pending commands stay outside matching. Alt+D, Alt+Shift+M, Alt+B, Alt+Shift+B and Ctrl+Alt+Left/Right remain untested discussion options. None was substituted.
- Native composition remains open for the six Runner and four Single Entry combinations. Windows listed Korean input, but R and K produced ordinary characters in both fields. The available key interface lacked Hangul mode switching. Cleared both drafts without sending. Repeat with confirmed active composition and check no capture, assignment or navigation during composition and commit. Renderer composition and 229 checks are narrower evidence.
- Automatic review blocked recursive removal of the current task’s temporary comparison directory. Its archived inputs and HTML entry points were removed separately. The remaining ignored `temp/baseline-1030` files are excluded from delivery. No historical cleanup was attempted.
- 후속 작업에서는 신규 명령 연결, 설정 화면 개편, 실제 동작과 재시작 검증을 진행해야 합니다. 한국어 입력기는 설정되어 있었지만 두 입력창에서 영문만 입력되어 실제 조합 중 억제 10건은 미확인입니다.
