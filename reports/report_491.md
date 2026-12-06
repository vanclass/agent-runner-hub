# Session Report

## 1. Task Info
- Task Number: 491
- Task Title: Handle Generation Cache diagnostics on the first native PTY output
- Task Title (KR): 네이티브 PTY 첫 출력의 Generation Cache 진단 처리
- Summary: Recognize startup waits while preserving PTY stream binding, and check outstanding activity and recovery observations with the installed Runner.
- Summary (KR): PTY 스트림 연결 정보를 유지하며 시작 대기를 인식하고, 설치된 Runner에서 남은 활동 및 복구 항목을 확인합니다.

## 2. Work Plan
- Trace native first-output metadata through the Hub bridge and xterm. Filter bootstrap diagnostics before terminal delivery while retaining the stream binding and acknowledgment semantics.
- Exercise complete and fragmented first-output diagnostics, readiness, replacement, and provenance in focused tests. Update the Runner terminal specification.
- Use the existing native Hub probe and authenticated submission path to observe startup, active work, and recovery. Record each unavailable observation separately.

## 3. Work Summary
- RunnerSession sends the first native PTY bytes through the bounded startup parser and retains the stream binding until the first terminal write. It acknowledges a fully filtered or buffered chunk immediately. The existing presentation initializes provenance after any replacement boundary and before xterm parses the forwarded bytes.
- The startup parser forwards the CSI queries and cursor controls that ConPTY places before the first printable line, retaining the text boundary across chunks. In-band OSC 6975 output stays with the existing provenance owner. The focused fixtures cover the observed ConPTY prefix at every byte split and send first-event metadata with both a fragmented diagnostic and a fully consumed diagnostic before replacement replay.
- Updated the existing Runner terminal implementation specification in `docs/implementation_specs/runner_terminals.md`. Its index already routes to the affected section and to the startup filter, session, native PTY reader and focused tests.

## 4. Validation Evidence
- The TypeScript/Vite build passed. All 11 focused Chromium checks passed after the CSI correction. They cover first-event acknowledgment, the ConPTY prefix and diagnostic byte splits, localized wait retirement, replay across replacement, PTY input and terminal replies. Git diff whitespace and UTF-8/LF checks passed.
- The first Windows native Hub run observed the installed Runner's Generation Cache wait diagnostic during ordinary startup. The active PTY carried the stream binding on sequence 1 only, continued to deliver OSC 6975 frames, rendered startup text, and reached authenticated Idle. See `temp/native-probe/cb9b0e09-dd7e-4ee4-b6ad-2e5b3ada574c/installed-startup-and-activity/evidence.json`.
- A separate Windows native Hub run reached Idle with the confirmed sidebar identity present, submitted `/help` through the normal composer, and observed its accepted completion and rendered output on the same authenticated generation. See `temp/native-probe/cbdf1306-4abc-417c-b1b6-c2e40d2e8166/installed-startup-and-command/evidence.json`.
- Before the CSI correction, a genuine wait reached the active PTY after ConPTY queries, mode switches and cursor positioning. The complete JSON still appeared in xterm and the header missed the wait. See `temp/native-probe/63b9f3e8-ab85-4885-915d-57048476e796/installed-startup-2/evidence.json`.
- The corrected Windows build completed three ordinary installed-Runner starts. Each active PTY received first-event metadata, later OSC 6975 frames and ordinary terminal text, reached authenticated Idle, and settled its owned resources. Genuine contention recurred on the hidden standby only. The visible native wait and its retirement during that same startup remain unverified. The Chromium integration verified those two behaviors using the observed ConPTY prefix. See `temp/native-probe/be18ca1c-6d92-465f-bad5-f3af1031eb07/` and `test-results/web-app/e6d18b92-1d8c-4ed3-b7e3-1ba0bd13b7a9/report/index.html`.
- Task 488 active Provider work and same-session observation recovery remain unverified. The installed Runner starts in Task Run and the saved Direct Root directory is missing. Selecting a new Direct Root in this installation would update the shared preference. Task 489 identity retention through a delivery interruption also remains unverified. The read-only command verified the ordinary authenticated submission path and steady-state identity.

## 5. User Verification Message
- The focused tests verified that complete and fragmented Generation Cache waits become one localized header status, with the PTY stream binding preserved for replay and the status cleared at readiness. The installed Runner verified native PTY delivery and ordinary command submission. Visible native contention and the active-work recovery observations remain open for the reasons above.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"491","task_workload_id":"decb7ee7521443d08213b795ef410c4a"}
<!-- TASK_END_RUNTIME_METADATA_END -->
