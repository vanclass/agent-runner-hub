# Session Report

## 1. Task Info
- Task Number: 800
- Task Title: Reduce Windows Chrome Send Revision latency
- Task Title (KR): Windows Chrome 수정 요청 전송 지연 단축
- Summary: Measure UI Automation costs and remove redundant discovery while preserving destination and submission safeguards.
- Summary (KR): UI 자동화 비용을 측정하고 대상 확인과 전송 안전장치를 유지하면서 중복 탐색을 줄인다.

## 2. Work Plan
- Trace submission and inspect existing evidence. Measure stage costs, subtree searches and polling on an isolated target before changing behavior.
- Verify which observations preserve continuity, optimize measured work within Automation and SubmissionTarget, and update affected tests and documentation.
- Repeat comparable measurements and exercise production logic and interruption cases. Report fixture results separately from visible ChatGPT latency.

## 3. Work Summary
- Kept the change in src-tauri/src/work_completion_url/chrome.rs. Destination verifies the retained window and selection and requests selected tab, Edit and Document candidates together through Automation. Shared native branch, unique toolbar, tab and visible renderer filtering still apply. Ordinary navigation keeps its separate queries.
- SubmissionTarget owns one submission's pinned document and editor. A focused composer reuses the current writable observation. The unfocused path rechecks after readiness and after requesting focus. Each Send poll verifies the target once, then uses the same editor for focus, content and final confirmation. A fresh poll still discovers competing elements because retained properties cannot establish uniqueness. Preserved sequential operation because each side effect depends on the preceding identity and readiness evidence.
- Updated the existing Work Completion URL Integration section in docs/implementation_specs/hub_preferences.md. The IMPLEMENTATION_SPEC_INDEX.md route to the same feature and tests remains valid. Checked AgentRunnerHub PROJECT_POLICY_INDEX.md. No additional retrieval policy applied to the local Chrome action.

## 4. Validation Evidence
### Windows Chrome timing on an owned loopback page

Milliseconds, single observations in fresh Runner-owned foreground windows using the same Rust debug test and synthetic page per pair. The 100-row page grew after startup. Each sample begins after fixture acquisition. Ready is elapsed to first affirmative UIA action, focus is additional time to confirmed focus, entry is SetValue only, input includes verification through content confirmation, Send includes button search and final guards, Invoke is the native call. Total runs from UIA readiness through Invoke return. Timings overlap by design.

| Case | Ready | Focus | Draft Send check | Entry | Input | Send | Invoke | Total |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Unfocused before | 134.7 | 153.9 | 39.2 | 3.9 | 126.6 | 2.4 | 3.5 | 623.6 |
| Unfocused after | 75.7 | 73.7 | 2.7 | 4.0 | 63.4 | 2.0 | 2.8 | 215.9 |
| Focused before | 145.3 | 0.35 | 4.3 | 23.0 | 164.9 | 3.3 | 3.9 | 504.2 |
| Focused after | 62.5 | 0.28 | 3.5 | 60.0 | 105.6 | 2.3 | 5.4 | 177.5 |
| 100 rows before | 157.7 | 154.4 | 9.7 | 2.9 | 161.1 | 10.0 | 2.8 | 668.9 |
| 100 rows after | 48.4 | 66.1 | 6.7 | 2.9 | 60.5 | 6.2 | 2.6 | 240.4 |
| Generation before | 1069.5 | 107.9 | 1.2 | 2.4 | 95.4 | 2.1 | 1.9 | 423.6 |
| Generation after, fresh tab | 651.7 | 198.4 | 2.5 | 2.4 | 44.5 | 2.0 | 2.2 | 306.4 |

- Aggregate destination checks including native ancestry, address and document validation fell from 642.3 to 239.6 ms unfocused, 595.8 to 158.9 focused and 736.3 to 226.1 with 100 rows. Corresponding editor discovery and identity checks took 10.0 to 8.7, 10.5 to 4.2 and 42.6 to 27.5 ms. Initial local readiness calls took 3.0 to 2.3, 2.9 to 3.9 and 3.2 to 1.7 ms. These totals include pre-readiness work. The repeated window verification was the largest measured cost. Execution times include property reads, not pure FindAll CPU time.
- Counts from executed observation marks and the corresponding FindAll call sites, excluding fixture setup. Unfocused and 100 rows each went from five passes of three window plus one document search to four passes of one window plus one document search. Including two document-wide Send searches, full searches went from 22 to 10. Focused went from 18 to 6. Local parent action searches were two to two and two to one respectively. Each paired run succeeded on the first readiness and Send observations with zero sleep. No production timing logs.
- Delayed generation baseline had five readiness observations, four 140 ms sleeps, nine passes, 38 full and six local searches including the entry recheck. Destination, editor and initial action observations totaled 883.3, 15.1 and 8.5 ms. DOM readiness switched at 1207 ms, focus at 1510, input at 1640, click at 1831. The original setup failed to acquire several times including missing telemetry and incomplete evidence after a delayed probe start. A fresh tab in the owned window succeeded with the same page. DOM readiness switched at 1216 ms, focus at 1332, input at 1534, click at 1582. Four readiness observations and three sleeps preceded readiness. One more 140 ms sleep followed SetFocus before confirmation without a second request. Seven passes, 16 full and five local searches. Destination, editor and readiness totaled 351.1, 12.6 and 7.2 ms. Treat this row as supplementary due to the different tab setup and separate focus observation in the probe.
- DOM milliseconds from page initialization for second animation frame / focus / matching mutation / matching click were 8/1146/1354/1634 to 20/593/677/744, 17/already/1061/1383 to 19/already/696/815 and 14/911/1102/1432 to 14/516/628/696. One matching mutation and click each. The frame is a rendering proxy, not observed visible ChatGPT readiness. DOM times include fixture setup, with no clock synchronization to the Rust probe.

### Coverage and limits

- The local Hub log had 95 completion-url records including 48 target, eight document, one focus, one readiness and two Send readiness diagnostics. No paired visible or stage timestamps were available. Historical reports 771 and 772 documented focus and native fixture behavior without comparable timing.
- The measurements used temporary timing around the existing native fixture operations before and after the optimization, with loopback URL evidence. They exclude tab routing, live ChatGPT authorization and delivery. The first fixture waited for a DOM input event that did not arrive. A mutation observer established the actual value change. Static 800- and 40-row setups failed acquisition, so both longer samples used 100 rows added after initialization. One optimized probe failed immediate focus confirmation. The corrected probe allowed a deferred observation without repeat focus, and the paired short sample succeeded immediately.
- Focused Windows cargo test --manifest-path src-tauri/Cargo.toml --offline --features desktop-terminal,native-io --lib work_completion_url passed 24 before and after, with two manual native probes excluded by default. Covered ordinary open, identity and replacement, incomplete observations and interruption, blank lines, English and Korean signals, diagnostics, deadlines, serialization and uncertainty. npm run test:e2e -- work-completion-url.spec.mjs passed nine including setup and popup configuration capture, clipboard ordering, retry and overlapping Open Page. The frontend uses browser transport fixtures.
- Explicit exercise_native_composer runs in Runner-owned Chrome windows used nonce-bound 127.0.0.1 pages. Production submit refused the non-conversation with renderer identity mismatch and no input. Reuse selected the same tab and produced one exact input and one click. Production observe_send returned not_ready for disabled Send and ambiguous for duplicate enabled buttons, each with one matching mutation and no click. The latter confirmed focus on the next poll after a single request. Fixture preparation, timing and success orchestration remain separate from a complete production submission.
- In fresh windows, draft verification preserved the original text with no new mutation or click. Navigation away produced no input or click. An editor replaced after input failed retained identity and focus checks, with no click. Switching to another tab after one input interrupted the production invoke_send path with departure and uncertainty, with no click. These tests used the respective native stage and guard functions. No real conversation was used.
- Fixture acquisition initially timed out for draft, replacement, ambiguity, navigation and switch checks. Delaying the marker and synchronizing on completion alone did not resolve it. Fresh targets, earlier test startup, terminal diagnostics and an explicit new tab recovered the listed checks. A browser-control lost-focus result during acquisition settled without input to the page. Foreground loss during a pinned production submission remains unverified.
- Structural checks passed for the existing feature route and heading, git diff --check, exact source restoration after temporary timings, UTF-8 and LF preservation. Manual comparison of ordinary opening, admission, navigation, readiness, single entry, Send selection and interruption handling found no intended contract changes outside discovery work.
- No authorized disposable ChatGPT conversation or isolated default Chrome launch receiver was available. A fresh tab and selected-tab reuse inside owned windows do not establish the complete Hub dispatch or live receipt. The reported visible 1–2 seconds was neither reproduced nor verified improved in ChatGPT.

## 5. User Verification Message
- Owned Chrome fixtures showed faster checks and one matching input and click in each successful sample. Live ChatGPT latency and receipt remain unverified. For a live comparison, use a disposable conversation on an isolated Windows desktop and compare visible readiness, focus, entry and single receipt on reused and newly opened tabs. Check the conversation before any retry after an interruption.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"800","task_workload_id":"c49fd8c173fa4478999da1c8f28b8fe6"}
<!-- TASK_END_RUNTIME_METADATA_END -->
