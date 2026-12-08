# Session Report

## 1. Task Info
- Task Number: 585
- Task Title: Verify Chrome conversation readiness before revision entry
- Task Title (KR): 리비전 입력 전 Chrome 대화 준비 상태 확인
- Summary: Investigate the Windows Chrome submission sequence and reported errors, and repair supported defects using native evidence.
- Summary (KR): Windows Chrome의 전송 순서와 보고된 오류를 조사하고 네이티브 증거로 확인된 결함을 수정합니다.

## 2. Work Plan
- Correlate the reported timestamps with the running Hub artifact and source history.
- Observe task-owned Chrome composer controls during loading, generation, idle and populated states. Apply a pre-entry readiness gate only if the observations support it.
- Keep any repair within the Windows Chrome action, document the resulting sequence and run focused native and popup checks.

## 3. Work Summary
- The Windows Chrome adapter excludes the writable loading placeholder. For the observed English and Korean composer layout, it waits for an enabled Start Voice or Send control before requesting focus. A visible Korean Stop control takes precedence. Other composer layouts continue through the existing writable-editor path because their native readiness signals were not established.
- The action uses the existing readiness deadline and checks focus immediately after requesting it. Draft protection runs before the single ValuePattern write. The post-entry stage polls only while it cannot confirm content or one invokable Send control. It distinguishes unobserved input, unavailable Send and multiple enabled Send controls through the existing failed outcome. It keeps the check-conversation warning after uncertain entry and never compares composer text with the revision.
- The tab scan rechecks an initially selected tab whose address was unknown after it has checked other tabs, using the remaining discovery budget. Previously that first unknown observation could prevent a match even after the address became available. This retains destination verification and the duplicate-tab safeguard.
- Updated the Work Completion URL Integration specification in `docs/implementation_specs/hub_preferences.md`. Popup handlers and browser serialization use the existing Task 583 contracts.

## 4. Validation Evidence
- The installed Hub at the time of inspection was version 0.1.0, BuildWeave output `dc9226c577d441efa6a0b13705fdc6e4`, executable SHA-256 `8ef16972dd1ceb1deab5f46c52136ff0073e4be09749ab55a72042cb8c714ef7`. Its process started December 7 at 23:27:08 KST and the executable still contains the obsolete mismatch diagnostic. The persisted `hub-logs/events.jsonl` contains all four reported timestamps with no per-record build identifier.
- `WORK_POPUP_BROWSER_MESSAGE_MISMATCH`, 16:58:46 and 17:17:16 KST — obsolete-build-only. The log reason matches the installed executable and Task 566 commit `162f9eb` removed this diagnostic and the original comparison. The current source emits neither.
- `WORK_POPUP_BROWSER_TAB`, 16:54:59 KST — unresolved on the current build. The historical row is consistent with the older running artifact and cannot distinguish selection failure, unavailable or delayed address, incomplete scanning, or collapsed groups. The source-confirmed missed recheck was repaired independently. Incomplete discovery that still cannot rule out a matching tab, including when a collapsed group conceals it, remains an expected failure. Current Hub popup reproduction remains unverified.
- `WORK_POPUP_BROWSER_SEND_READY`, 16:57:49 KST — unresolved on the current build. On the older source path this code followed a successful revision observation in the last applicable poll. Its reason could cover a missing, disabled, ambiguous or uninvokable Send control. Windows UI Automation independently reproduced the prerequisite for one failure mode: the composer stayed writable while generating and Send was unavailable. The pre-entry gate addresses this mode in the observed layout. The historical log cannot attribute the cause to generation, control ambiguity or replacement, and no current Hub popup reproduced the timeout.
- Real Windows Chrome observation in a Runner-owned window showed a temporarily missing document, a writable `pending-conversation-input`, a disabled Send control during restoration, and a disabled Start Voice control before idle. Idle exposed an enabled Start Voice control in Korean and English. A populated Korean composer exposed an enabled Send control. During generation, the writable empty Korean composer exposed Stop in place of Send and Start Voice. One scratch setup message was sent using the normal page control and appeared once. Live generation was sampled in Korean, and the idle control was verified in English as well. This established the native accessibility signals. Delivery through the changed Hub action, grouping, genuine discard restoration and live interruption remain unverified. The browser provider later returned `SESSION_LOST`, confirmed `CONNECTION_UNAVAILABLE`, and no longer owned the window. The installed Hub was shared and used the older build, and the foreground browser tool closes its window at sequence completion.
- Windows Cargo tests passed (10) with `--lib --features desktop-terminal,native-io work_completion_url`. They cover composer action classification, temporary observations, interruption, address and renderer identity, draft emptiness, serialized execution and outcome mapping. The initial run without `native-io` failed capability setup and was rerun with the feature enabled.
- Two focused Chromium popup tests passed with simulated native commands. They cover retained cards, fresh retry, dismissal, middle-click without execution and cross-source ownership release. Live focus, revision entry and Send invocation as one sequence remain unverified.

## 5. User Verification Message
- Use the updated Windows Hub with an authorized scratch ChatGPT conversation. Start a response through the page and left-click a Send Revision card while it generates. Confirm the composer stays empty until the conversation is ready, then verify exactly one revision appears in the conversation and the card closes.
- Repeat with the target active, inactive, freshly opened and manually discarded. Confirm Hub uses the matching tab or opens one tab when it is absent. Switch tabs or applications while the card waits and confirm it remains available for a fresh retry with no automatic draft. Separately leave a draft in the target, confirm Hub preserves it, then clear it manually and retry. Middle-click a retained card to confirm it dismisses without sending.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"585","task_workload_id":"ee2b4e7a8c46497f8212ebf3ec2c5ca3"}
<!-- TASK_END_RUNTIME_METADATA_END -->
