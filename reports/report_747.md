# Session Report

## 1. Task Info
- Task Number: 747
- Task Title: Independent desktop popup and notification sound preferences
- Task Title (KR): 데스크톱 팝업과 알림음 설정 분리
- Summary: Gate new popup and automatic sound delivery independently while keeping admitted cards interactive and category previews available.
- Summary (KR): 새 팝업과 자동 알림음을 각각 제어하고 기존 카드의 동작과 항목별 미리 듣기를 유지합니다.

## 2. Work Plan
- Trace shared delivery, queue identity, Windows interaction and preference storage across the three notification sources.
- Remove disable-time destruction, add a localized sound toggle and preserve category choices and explicit previews.
- Update implementation specifications and exercise channel combinations, retained actions, restart and native window behavior with focused checks.

## 3. Work Summary
- HubPreferences owns the optional version 1 notificationSoundsEnabled flag. Missing values enable automatic playback. The first checkable sound menu item controls that flag independently of category editing and previews.
- The shared dispatcher reads current automatic selections at delivery. The desktop queue checks popup admission once. Toggling no longer empties cards, cancels queued requests, advances the generation or changes native visibility. Native regions and clicks still reject mismatched generations.
- Updated the Hub preferences specification and focused renderer and Windows regressions. Checked the AgentRunnerHub PROJECT_POLICY_INDEX.md. No project-specific leaf applied because Runner retrieval and request paths were unchanged.

## 4. Validation Evidence
### Delivery combinations
- The Chromium Workload Management export case used configured WAV files, simulated native transport and muted Web Audio. Repeated observations after re-enabling produced no replay.
- Popup on, sound on. The card waited for window readiness and playback started once.
- Popup on, sound off. The second card joined the first in order without another automatic read. The original playback ended naturally.
- Popup off, sound off. Neither channel accepted the next event.
- Popup off, sound on. Only the updated selection played. Restoring popup delivery admitted only the next fresh card.
- Runner Task action and Project Management observations exercised the production listeners with simulated events. Silent categories, channel failures, unread and attention behavior, Korean states, keyboard focus, muted preview and saving, legacy defaults, rejected malformed settings and preference restoration after renderer reload were covered.

### Retained cards
- Renderer fixtures covered delayed opening, rapid toggles, stable IDs, queued archive clicks behind an active action, dismissal, resolution and stale click rejection. Simulated native commands verified copy, activation, URL and Send Revision ordering and retry while disabled.
- Windows native probe desktop-work-toast-zorder passed. Synthetic cards in a real popup retained visible pixels and hit testing after a same-generation disabled settings payload. Scripted execute and middle-click dismissal reached native IPC. The empty stack hid the window and the window was reusable. No physical mouse input was used.
- Windows notification-sounds passed for file discovery, muted WebView playback and file retention across process restart. Preference restart evidence comes from fresh HubPreferences instances and renderer reloads. A full installed Runner restart with toggles, audible speaker output and live external browser submission were not observed.

### Checks
- An initial Chromium run timed out during native compilation. Focused reruns passed the affected checks after correcting expectations for the checkmark, retained attention cards and inherited category defaults. The 55-case run passed 54 and exposed a missing inherited Project completion entry in the legacy test. All 8 targeted follow-up cases passed including the corrected test.
- TypeScript no-emit, all four localization tests, catalog integrity and git diff --check passed. Verified the notification routes and headings separately from reviewing dispatch, queue, native IPC and preference semantics.

## 5. User Verification Message
- In Work → Notification Sounds, switch off the first item to mute new alerts. Previews still work. Turning off Notification Popups leaves admitted cards available until they finish or are dismissed. Neither switch replays missed events.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"747","task_workload_id":"51191e4f68424b9689191f40c6847e6d"}
<!-- TASK_END_RUNTIME_METADATA_END -->
