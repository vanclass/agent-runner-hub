# Session Report

## 1. Task Info
- Task Number: 376
- Task Title: Repair Windows Work completion popups
- Task Title (KR): Windows Work 완료 팝업 수정
- Summary: Investigate missing Work completion popups, correct confirmed delivery defects, and surface failures in the Hub log.
- Summary (KR): Work 완료 팝업 누락 원인을 조사하고 확인된 전달 결함을 수정하며 실패를 Hub 로그에 기록한다.

## 2. Work Plan
- Trace authoritative Runner completion through eligibility, event delivery, queueing, Windows display selection, and window visibility.
- Inspect the installed Windows runtime and reproduce the reported behavior where the host permits.
- Repair confirmed defects in their existing owners, add actionable Hub log diagnostics, and update the affected specification.
- Run focused regression checks and distinguish actual Runner-to-Windows observations from narrower validation evidence.

## 3. Work Summary
- The reported symptom is a missing desktop notification after successful Work, including delivery on the configured monitor. The installed Hub log contained successful Work outcomes but no popup-delivery records. Those records establish Work success and do not locate the reported popup failure.
- Traced the production flow from the Runner's correlated Work observation through `RunnerSessions`, `HubWorkNotifications`, the main WebView queue, the toast renderer, and Windows placement and hit-region calls. Preserved confirmed live Work, start, terminal-success and per-tab deduplication requirements. Silent remains a sound setting. Disabled popups and stale generations remain intentional suppression.
- Fixed the readiness ordering that allowed card publication after renderer registration but before native positioning completed. Both conditions now precede card publication.
- Corrected the display join for cloned paths sharing one GDI desktop source. A new selection stores that source identity, follows it when Hub ordinals change, and falls back to primary if the source is absent. Numeric-only preferences retain their existing meaning. The Hub shows both its ordinal and the GDI source name. The public Windows APIs reviewed establish no Settings Identify number mapping. [Windows path priority](https://learn.microsoft.com/en-us/windows-hardware/drivers/display/path-priority-order) [Windows display identification](https://support.microsoft.com/en-us/windows/hardware/display-graphics/how-to-use-multiple-monitors-in-windows)
- Routed popup failures through the existing Hub log presentation, queue and native store. Records contain the operation, stable diagnostic code, known cause, and available tab and display information. Native failures caught after command admission include positioning, clipped regions, visibility and display updates. Repeated failures are deduplicated. Payloads, instructions, revisions and credentials are excluded from diagnostic records.
- Updated the existing Hub preferences specification. The AgentRunnerHub project policy index was checked. The notification change required no additional project policy on Runner information retrieval.

## 4. Validation Evidence
- Baseline Windows probe using the installed Runner disconnected before Work submission. Baseline synthetic-card placement passed on both Windows surfaces and exercised primary fallback. The Hub listed ordinal 1 for primary `DISPLAY1` and ordinal 2 for secondary `DISPLAY6`. The Settings Identify overlay numbers were unavailable for independent observation.
- Current Windows Tauri/WebView2 probes passed synthetic-card bottom-right placement on both surfaces, source-name precedence over a different saved ordinal, missing-source fallback to primary, live movement, disabled-window hiding, nonactivation, clipboard round-trip and both click modes. Five repeated clipped-region commands yielded one persisted `WORK_POPUP_REGION_FAILED` Hub log record with the operation, clipping cause and destination. Evidence is in `temp/native-probe/732175fa-1b4c-48cf-bf57-bf8797ba5fc0/`.
- Actual installed-Runner cases for background, minimized, tray-hidden and disabled operation stopped before submission. Both isolated-profile and existing configured-profile attempts failed. A displayed background Hub and a Hub visible at creation reproduced `Runner did not provide a v1 control hello` after the 30-second native handshake limit. Runner-side session logs recorded startup readiness. The origin of the missing hello remains unresolved, so no real Work completion was available to verify a popup on this host. The visible-at-creation evidence is in `temp/native-probe/83ef871c-bb1c-4cbe-955b-310b058d3f8f/`.
- The existing standalone native read-only Runner test passed with both the normal environment and the Windows probe's configured-profile allowlist. It authenticated the installed Runner, confirmed the Work capability, completed read-only Session Config inspection and settled its owned session. It provides transport evidence outside the Hub WebView launch path without submitting Work.
- Three focused Chromium checks passed on the final frontend. They exercised native-initialization ordering using a delayed open result, simulated authoritative Work, Silent delivery, deduplication, disabled suppression, queueing, monitor reordering, and the Hub log projection of a rejected state event. Those checks do not establish real Runner or Windows acceptance.
- The complete i18n catalog check reported the existing unused `panel.runnerManagement` and `sidebar.workspace` keys. No changed popup catalog key or interpolation was flagged.
- Changed tracked files retained UTF-8, LF, BOM state, and their original Korean source comments. `git diff --check` passed.

## 5. User Verification Message
- The reported symptom remains open at the actual-host acceptance boundary. The installed Runner must complete its v1 control handshake with a task-owned Hub so that a real Work completion can be submitted and observed on the configured display in the required window states.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"376","task_workload_id":"ebac9052690d42209b6777147dc71879"}
<!-- TASK_END_RUNTIME_METADATA_END -->
