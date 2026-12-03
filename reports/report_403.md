# Session Report

## 1. Task Info
- Task Number: 403
- Task Title: Event-driven Hub Work notifications
- Task Title (KR): Hub 작업 알림의 이벤트 기반 전환
- Summary: Deliver Work popups from merged Runner observations. Show Task Run publication as soon as Runner reports it and default desktop popups to off.
- Summary (KR): Runner 관측 결과를 반영할 때 작업 팝업을 표시한다. Task Run의 게시 결과를 즉시 알리고 데스크톱 팝업을 기본적으로 끈다.

## 2. Work Plan
- Feed accepted live Work observations from RunnerWork to the Hub notification owner, using the existing live and reconciliation inputs.
- Deduplicate by Work identity, preserve request and interruption behavior, and separate Task Run publication popups from whole-work completion sounds.
- Preserve saved popup choices and existing delivery behavior. Update the notification and Work specifications.
- Exercise the five Run Modes in focused fixtures and attempt a native popup observation with the configured Claude account.

## 3. Work Summary
- RunnerWork emits accepted live whole-Work observations after merging notifications and receipts. Newly discovered results from connection reconciliation reach the same Hub handler through that boundary.
- HubWorkNotifications deduplicates outcomes by tab and Work identity. It no longer traverses presented Work histories for completion or requires separate start evidence for authoritative success. Request and interruption logic still uses the applicable session and current Work evidence.
- A Task Run popup uses the first reported published_revision and labels the card Task Published. Final settlement plays the Work Completed sound. The other four modes use whole-work success for both. Popup delivery also responds when native event registration finishes.
- Missing popup preferences now default to off. Saved preferences and popup controls retain their existing paths.
- Updated the Hub preferences, Runner terminal, and native automation specifications and their index. The AgentRunnerHub project policy index routed to the Runner information retrieval policy. The implementation reuses the existing Work data and requests.

## 4. Validation Evidence
- The TypeScript/Vite build passed. Focused Chromium checks exercised the five Run Modes, Task Run publication before settlement, sound timing, reconnect reconciliation, candidate-only suppression, popup preferences, stack and dismissal, exact revision copying, activation, and delivery diagnostics. Project attention delivery passed with desktop notifications enabled.
- The broader selector also matched an unrelated shortcut fixture that received pty-2 where it expected pty-1. The separate catalog check reported the existing unused restart.failures key. The focused popup and preference batch passed.
- Source review confirmed that completion dispatch is fed by RunnerWork observation merges and no longer uses the presented Work history from session change callbacks. UTF-8, LF and the tracked diff whitespace check passed.
- Native Claude observation. The Windows Hub build and ordinary native library check passed. The desktop-work-toast-claude probe opened the actual Hub with the installed Runner and reached the configured Claude selection. It was blocked before submitting Pure Direct Run work because the saved Direct Root points to a removed worktree. No Claude Work settlement or desktop popup was observed. The live Claude symptom remains unverified. The probe recorded the blocked observation in temp/native-probe/bb4a48a0-c1e2-4761-8fbf-0e797d5a4ad8/desktop-work-toast-claude/evidence.json.

## 5. User Verification Message
- Desktop Work Notifications now opens with popups off when there is no saved choice. Enable it in Settings to see Work cards. A published Task Run shows one Task Published card whose revision-copy action uses the exact published revision.
- A valid saved Direct Root is required to rerun the live Claude Pure Direct Run popup check with the configured account.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"403","task_workload_id":"88616c5b8cc74feb99747cfee29f858c"}
<!-- TASK_END_RUNTIME_METADATA_END -->
