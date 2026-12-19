# Session Report

## 1. Task Info
- Task Number: 834
- Task Title: Investigate Send Revision interruptions in Hub completion popups
- Task Title (KR): Hub 작업 완료 팝업의 수정 요청 전송 중단 조사
- Summary: Determine what triggers yellow feedback after navigation and how far retained events support a safe correction.
- Summary (KR): 페이지 이동 후 노란색 표시가 나타나는 조건을 추적하고 보존된 기록으로 판단할 수 있는 안전한 수정 범위를 확인한다.

## 2. Work Plan
- Locate Hub event storage and separate revision attempts, retries and unrelated actions in retained diagnostics.
- Map observations to Windows automation, popup feedback and existing fixtures. Identify evidence gaps and the smallest safe next step without live interaction or product edits.

## 3. Work Summary
- The page can appear before Hub authorizes typing. Six recorded Send Revision actions ended in yellow interruptions. Five stopped while checking the page and one while acquiring the destination. All six are consistent with stopping before input. None records a timeout, a request to check the conversation or a confirmed Send. A particular click cannot be identified from the symptom alone.
- The confirmed cause of yellow feedback is the terminal interruption classification. The generic English explanation says the window, tab or page was left or closed (src/hub/locales/en.json:759–760). The same explanation covers missing evidence and failed identity checks. It overstates what Hub knows about user activity.
- The two latest interruptions had no eligible page document in the observed set. A temporary gap in Chrome's UI Automation (UIA) tree can trigger that branch without a user action. A real page loss produces the same result. The three earlier identity conflicts could reflect an address, a competing page, a changed window or a replaced document. No event identifies which. No recorded terminal condition implicates editor replacement, foreground departure, lost focus, slow Send or input propagation in these six.
- Recommend changing only the pre-entry explanation for discussion, for example “Hub could not verify the Chrome destination. Check the tab and page before retrying.” Preserve the stronger post-entry warning. Defer changes to automatic waiting or retry until the missing observation is distinguished. No production, test, preference, instrumentation or specification changes were made.

## 4. Validation Evidence
### Retained incidents

- Read %LOCALAPPDATA%/com.runner.webapp.appd095b183621fc82f/hub-logs/events.jsonl directly without triggering cleanup. src-tauri/tauri.conf.json supplies the identifier. src-tauri/src/lib.rs:89–92 and hub_instance.rs:15–49 give the lock holder persistent storage. Contending instances use memory only. Their history and any expired, lost or unwritten records are unavailable. hub_log.rs:47–51,66–81,112–141 prunes by requested days during transactions. src/hub/HubLog.ts:46,167 and preferences.ts:295 default to 30 days with an override. Historical settings are unknown.
- All 8,866 nonempty JSON records parsed with increasing sequence, 2026-11-20 17:52:43 through 2026-12-19 20:31:56 UTC. Snapshot SHA-256 a94c44e83eccb96ce8bd95da9967620bfbec63bd4c520c930016e1de898e177a was unchanged on the correlation check.
- Of 95 desktop-work-popup/completion-url records from Dec 7–19, 87 have older plain causes without structured action and stage. They are other error codes. Do not assign them to revision or URL-only attempts. Eight explicitly say revision, zero explicitly say url. One separate work-completion-url/open-page settings action timed out at destination/incomplete dispatched. Four popup activation errors belong to a different operation.
- The entire log contains six WORK_POPUP_BROWSER_INTERRUPTED records, all in this popup subset. The table groups the eight structured popup records by sanitized actual value. All eight have inspect-browser and no check_conversation flag.

| UTC in December 2026 | Diagnostic | Result | Count |
| --- | --- | --- | ---: |
| 15 16:10:30 | revision destination/incomplete route/dispatched | Interrupted | 1 |
| 15 18:41:30 | revision renderer/identity_mismatch route/dispatched | Interrupted | 1 |
| 15 18:41:47 and 18:53:01 | revision destination/incomplete route/dispatched timeout | Failed, WORK_POPUP_BROWSER_TARGET | 2 |
| 15 18:41:57 and 18:42:00 | revision renderer/identity_mismatch route/reused | Interrupted | 2 |
| 17 04:36:10 | revision renderer/missing route/reused | Interrupted | 1 |
| 19 20:22:55 | revision renderer/missing route/dispatched | Interrupted | 1 |

- Three interruptions per route. Dispatched means Chrome accepted a launch request, without proof of a newly created tab. Reused means a matching tab was selected. The four records at 18:41:30–18:42:00 share a nonempty Hub runner key. Two dispatches followed by two reuse events 2.701 seconds apart are compatible with explicit retries. The key identifies a Hub tab, not a popup or attempt. There is no reliable initial/retry pair, subsequent success receipt or total click count. Silence cannot establish recovery, success rate or comparative route reliability.

### Execution at 8545a1b9

- src/hub/useWorkNotificationPopups.ts:25–28,48–104 captures an enabled completion URL and trigger per click. Send Revision requires publication text, otherwise navigation alone can run. Failed revision copy blocks submission. Optional Hub activation can fail separately. Settings Open Page requests a new tab without revision (WorkCompletionUrlSettings.tsx and desktopNotifications.ts:299–312).
- desktopNotifications.ts:107–114,141–161,198–204 serializes actions, blocks duplicate clicks in flight and retains a current valid card on noncompletion. Explicit retry captures settings again. workCompletionUrl.ts:19–35 formats terminal problems. DesktopNotificationStack.tsx:149–152,237–262 and desktopNotifications.css:42–43 show interrupted in attention yellow and failed in termination red (hub.css:6,16). Completion removes the card without a browser success event.
- src-tauri/src/work_completion_url.rs:59–129,147–173 checks origin, URL, conversation and payload and serializes browser workers. Interrupted resolves as departed before entry or check_conversation when uncertain. Other errors reject.
- work_completion_url/chrome.rs:110–144,291–303,490–510,829–849 gives the activated primary window a 15 s scan with up to 1.2 s per candidate selection. Unresolved candidates can be skipped. A miss or unavailable placement dispatches once. Explicit new-tab skips discovery. Losing a retained target never restarts discovery. Polls sleep up to 140 ms.
- Lines 417–425,731–775,854–874 give dispatch 15 s to confirm foreground Chrome, unique selected native tab, address and page evidence. A matching address can bridge an empty document set. Acquisition errors poll until timeout and report the last condition as failure. URL-only confirmation separately checks redirects and document stability (722–729,794–827). Its terminal mismatch or timeout interrupts without typing.
- Historical discrepancy resolved at source level. At f52ab6b3 chrome.rs:691–697 an unavailable desktop snapshot immediately interrupts destination/incomplete. By c2d6e064:641–649 acquisition polls. The Dec 15 16:10 event fits the older branch and cannot come from current dispatch. Events lack build IDs. reports/report_771.md:16–24 documented a Windows Reading List sibling and reproduced prior rejection branches. Current lines 612–632 exclude exact Find and Reading List URLs. Their presence during incidents is unknown. reports/report_772.md:23–30 records synthetic native Send with the panel open and fixture retry after a draft. It cannot confirm a real popup retry.

### Where submission stops

- chrome.rs:439–456,616–632,648–712,883–914 distinguishes unknown renderer observations from contradictory ones. Incomplete traversal, unknown document comparison or an unreadable renderer can wait. A temporary address or empty document list with no contrary address can wait before document pinning. A lone empty ContentsWebView becomes an empty list. Once pinned, an empty list yields missing immediately. Even before pinning, a nonempty list containing only excluded ancillary documents falls through to missing. Both routes share this check (also c74ae21b:565–582,802–818). The log cannot distinguish those two cases.
- A different window element, conflicting address or page including Project, or changed pinned document can each yield renderer/identity_mismatch. Editing the bar, ambiguity, confirmed foreground loss or tab change also interrupt with distinct conditions. No guard checks for physical user input. Even a single conflicting observation stops polling.
- Lines 237–244,512–551,854–874,908–965 allow 30 s for a writable editor, conversation readiness and focus. A pending or initially unavailable editor, missing action on the recognized layout, generation, rejected focus or delayed acquisition can wait. After SetFocus succeeds the request is not repeated. Lost or unreadable focus at a guard interrupts. After editor pinning, disappearance, replacement or unknown comparison interrupts at composer. Incomplete active checks there or at entry can also interrupt. Unreadable draft or Send enumeration interrupts. Existing content or enabled Send blocks entry as a draft failure.
- Lines 555–594,964–1003 attempt SetValue once. Rejection and subsequent errors carry uncertainty. For 25 s initial absence of propagated content, no enabled Send or unavailable Invoke pattern can wait. Expiry fails. Multiple enabled buttons fail immediately. Content disappearing after observation, incomplete reads, final disabled Send, lost focus or departure interrupt. Content is checked for presence, not exact equality. Successful Invoke returns completed once without server delivery proof. Failed Invoke leaves submission uncertain. Automatic replay could duplicate a manual or already accepted send even with an empty editor. Following replacements could target another conversation.
- Static fixture review only. chrome.rs:1256–1305,1371–1421,1436–1453,1517–1528 cover acquisition, ancillary documents, polling, timeout, positive identity and retained elements. work_completion_url.rs:182–214 covers action and outcome separation. tests/e2e/work-completion-url.spec.mjs:668–704,797–808 simulates interrupted feedback, suppression, retry with recaptured URL and URL-only diagnostics. No suites, live browser actions or messages were run. Simulations cannot recover the missing incident observations.

## 5. User Verification Message
- Keep the current stop rules. For the next naturally occurring incident, the smallest useful diagnostic is a sanitized terminal record with build, anonymous card and attempt ordinal, entry phase, specific failed check, document and editor pin state, raw and eligible document counts, and whether window, tab, address and focus still matched. Distinguish an empty host from ancillary-only evidence. A linked completion marker would establish retry outcome at the Invoke boundary. Exclude URLs, text and account details.
- To establish transience, compare the last good observation with one bounded read-only follow-up after a missing result, without refocusing, typing or sending. Only evidence of the same retained target returning would support discussing a short pre-entry wait within the existing deadline. Waiting risks resuming after genuine departure. Never relax identity, repin, redispatch or replay entry or Send.
- Focused acceptance for a future change should cover both routes, empty then identical versus replaced documents, ancillary-only and conflicting pages, tab or focus loss, existing draft and post-entry uncertainty. Require no input on unresolved evidence, one entry and one invocation on a verified path, accurate yellow versus red feedback, explicit retry only and unchanged URL-only and settings behavior.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"834","task_workload_id":"cb3fe26948cf4eb9ae15613bc0b1b3a3"}
<!-- TASK_END_RUNTIME_METADATA_END -->
