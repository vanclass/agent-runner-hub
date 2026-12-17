# Session Report

## 1. Task Info
- Task Number: 802
- Task Title: Verify Windows Chrome Send Revision timing and foreground safety
- Task Title (KR): Windows Chrome 수정 요청 전송 시간 및 포커스 이탈 안전성 검증
- Summary: Check Task 800 against comparable isolated Chrome runs and determine what can be established about the visible delay and interrupted submissions.
- Summary (KR): 격리된 Chrome에서 작업 800 전후를 비교하고 화면상 지연과 전송 중 포커스 이탈의 영향을 확인한다.

## 2. Work Plan
- Trace submission, identity and focus checks, inspect available native fixtures and establish whether an authorized disposable live destination and isolated launch receiver exist.
- Measure readiness, focus, entry and invocation on equivalent old and current paths where safe. Check per-target input and invocation counts and transfer foreground to another owned window at both interruption boundaries.
- Keep live observations separate, remove temporary probes and preserve production behavior unless the measurements demonstrate a defect in scope.

## 3. Work Summary
- Traced the Windows submission path in src-tauri/src/work_completion_url/chrome.rs and the conversation URL contract in work_completion_url.rs. Compared Task 800 (c073c815) with its parent (bd9bb58d). The current Chrome source matches Task 800. Checked the AgentRunnerHub PROJECT_POLICY_INDEX.md. No Runner retrieval policy applied.
- Tested the existing ignored native exercise_native_composer fixture with temporary instrumentation in disposable copies of the native crate. Kept the normal Cargo test graph and dependencies. Production submission and conversation checks remained intact.
- Used the enrolled Windows Chrome foreground owner and nonce-bound 127.0.0.1 pages. A separate window opened by the fixture allowed real foreground departure while the original tab remained selected. No live message was sent.

## 4. Validation Evidence
### Native safety
- Windows cargo test --manifest-path src-tauri/Cargo.toml --offline --features desktop-terminal,native-io --lib work_completion_url passed 24, failed 0 and ignored two manual native probes. Explicit exercise_native_composer rejection called actual submit while foreground on the loopback page. It returned renderer identity_mismatch with interruption, no uncertainty, no mutation and no click.
- In both passing interruption runs, the fixture retained the destination window, selected tab, document and editor, confirmed keyboard focus and no draft, then enabled a test-only transfer control at the required boundary. The control opened a separate self-closing window. Checked a different foreground HWND, original tab still selected, popup title bound to the nonce, popup focus and retention of foreground through the guard. No input was directed to the witness. The page counted value mutations and Send clicks through pagehide.
- Before entry, the focused run reached affirmative UIA at +720 ms and confirmed focus at +725 ms relative to the paint marker. Actual submit on the pinned target after transfer returned renderer/departed, interrupted=true, submission_uncertain=false. The editor stayed empty, zero input and zero Send.
- After entry, the unfocused run reached affirmative UIA at +383 ms, confirmed focus at +497 ms and completed SetValue at +500 ms. Actual invoke_send with the existing after_entry mapping returned renderer/departed, interrupted=true, submission_uncertain=true. One exact input remained and zero Send. Neither path reacquired foreground. This tests loss before the next production check, not a forced race inside a UIA call.
- The two transfers caused Browser Control's trailing inspection of the original window to fail with MODAL_OWNER_MISMATCH, no further input issued. Both native probes independently exited successfully. Desktop and original window settlement were confirmed and no matching witness windows remained. Earlier SetForegroundWindow and Tk activation attempts left Chrome in front, so those probes stopped without input. Ending the sequence at transfer once closed the source before the selected-tab check, leaving one exact edit and no click. A fresh target with the observation step kept it open through the guard. A stale-geometry acquisition issued no input and recovered on the permitted retry.

### Timing observations
- One matched pair per condition in Windows Chrome, fresh foreground windows, new uncached short pages, closed panel, already running enrolled browser, same Rust debug dependencies. New means CTRL+T followed by navigation. Reuse additionally ran the native reuse_or_open and scan_tabs check against the already selected page and compared the same tab identity. Neither used the Hub's global Chrome launch. No cold browser or live-site cache comparison.
- Milliseconds rounded independently. Paint is from the fixture server receiving the request to Chrome Element Timing for the editor label, rendered with the visible editable box. This matched first contentful paint in all rows. A visible, focused document and positive editor bounds were checked within 13 ms via animation frames. This is a rendering proxy, with browser timeOrigin and native wall clock on the same host.
- Dest through Click are offsets from Paint. Dest is destination acquisition. Pin is the first successful writable UIA editor lookup after fixture preparation. Ready is the first affirmative conversation_ready check. Focus is final keyboard confirmation. Entry is SetValue return. Invoke and Return bracket the UIA call. Click is the page event. Native is elapsed from starting the verified composer checks after pinning to Invoke return.

| Tab | Initially focused | Build | Paint | Dest | Pin | Ready | Focus | Entry | Invoke | Return | Click | Native |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| new | yes | before | 126 | 491 | 680 | 785 | 860 | 875 | 1040 | 1044 | 1045 | 364 |
| new | yes | 800 | 126 | 224 | 366 | 402 | 403 | 410 | 485 | 487 | 488 | 121 |
| new | no | before | 170 | 277 | 480 | 607 | 1037 | 1042 | 1268 | 1271 | 1276 | 792 |
| new | no | 800 | 129 | 163 | 302 | 364 | 463 | 467 | 510 | 513 | 514 | 211 |
| reuse | yes | before | 159 | 516 | 777 | 837 | 902 | 913 | 1074 | 1076 | 1077 | 299 |
| reuse | yes | 800 | 160 | 276 | 645 | 730 | 735 | 753 | 844 | 849 | 852 | 204 |
| reuse | no | before | 161 | 222 | 545 | 638 | 1090 | 1094 | 1277 | 1280 | 1283 | 735 |
| reuse | no | 800 | 205 | 381 | 698 | 758 | 1044 | 1048 | 1112 | 1114 | 1118 | 416 |

- Each successful row produced exactly one intended value change and one invocation, confirmed by the exact text, one mutation notification and one Send click through pagehide. SetValue took 3–16 ms and Invoke 2–5 ms rounded. Both unfocused reuse runs and the earlier build's unfocused new tab needed another focus observation without a second request.
- The additional optimized focused new-tab shakeout used frame visibility without a label paint timestamp. From that frame it reached Ready at 434 ms, confirmed focus at 435, returned from entry at 447 and invoked at 527–530, with one exact edit and click. Excluded from the paired comparison.
- Excluded earlier baseline attempts where unique page acquisition failed or Browser Control lost the original window during focus confirmation (incomplete). Both closed without a mutation or click. Fresh one-use targets supplied the completed rows.

### Interpretation
- The matched fixture samples were faster after pinning in all four pairs. The paint-to-Invoke interval also fell in each pair, by 555, 758, 230 and 165 ms respectively. The slowest optimized case still took 1.112 s. On that unfocused reuse pair the first affirmative check was later (758 vs 638 ms), with pinning itself later (698 vs 545 ms). This did not isolate a regression in submission. Timing variability before pinning, deferred focus, fixture preparation and single observations limit attribution.
- These are native stage observations. The earlier fixture verifies its page with separate lookups. The optimized probe uses submission_page, omits the redundant focused verification, and runs observe_send. Both use native entry and activation. The nonce-labelled editor uses the generic writable path. It cannot exercise the live conversation identity or the special id-less ChatGPT action check. Fixture success orchestration cannot establish successful production submit.
- The approved Chrome environment provides window isolation only. The normal Chrome command can delegate to a shared receiver. No isolated default launch environment or designated disposable conversation was present in the task inputs or fixture configuration. A blank chat lacks the required HTTPS conversation identity. Existing conversations were excluded and no seed message was authorized. Neither live timing, Hub dispatch nor live receipt was observed.
- Times in the reported 1–2 s range occurred on the fixture. Reproduction and improvement of the original visible ChatGPT delay remain unverified. The remaining comparison requires an authorized disposable conversation and isolated Windows Chrome receiver, measuring visible composer, affirmative action, focus, entry, invocation and single receipt on each route under both builds.
- No demonstrated production regression or remaining bottleneck justified a correction. Removed all probes, listeners, temporary copies, generated lock and build output. Verified the current chrome.rs blob matches c073c815, source diff checks were clean and only this report remained in Git status.

## 5. User Verification Message
- Both foreground interruption checks passed on the isolated native path. No Send followed either interruption. After entry the result stayed uncertain, so check the conversation before retrying. All four fixture comparisons improved, but the original live delay and receipt remain unverified. Task 800 is unchanged.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"802","task_workload_id":"ecfc4887044f440982556f228914fe1b"}
<!-- TASK_END_RUNTIME_METADATA_END -->
