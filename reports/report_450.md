# Session Report

## 1. Task Info
- Task Number: 450
- Task Title: Simplify Hub Runner terminal geometry and process replacement
- Task Title (KR): Hub Runner 터미널 크기 조정 및 프로세스 교체 단순화
- Summary: Reconcile terminal resize transitions and preserve tab-owned presentation across Runner replacement. Verify PTY output and sidebar observations through the existing Hub paths.
- Summary (KR): 터미널 크기 전환을 조정하고 Runner 교체 중에도 탭의 표시 상태를 보존한다. 기존 Hub 경로에서 PTY 출력과 사이드바 상태를 검증한다.

## 2. Work Plan
- Trace initial attachment, pool promotion, viewport changes, process replacement, and authenticated observation delivery against the existing native contracts.
- Consolidate resize scheduling and recover unsettled operations within their process generation. Preserve the existing xterm presentation and correct any confirmed Hub observation defect.
- Run focused regressions and attempt Windows acceptance with the configured Runner. Record component and host evidence separately and update the affected specifications.

## 3. Work Summary
- The old finish path could issue consecutive status requests until the lease expired when settlement was delayed. The apply path also repeated `NOT_READY` immediately. The old recovery path latched the resize warning after one failed recovery, and measurement discarded equal dimensions before the session could retry. The replacement bounds operation-specific observations, retries the original token on a relevant later event, and coalesces host changes into one active fit and the latest pending measurement.
- The session still waits for the retirement OSC to parse at the old size and for authenticated native readback before fitting xterm and releasing the writer. PTY reads, parsing and acknowledgements continue during geometry coordination. An uncertain native submission, or a submitted resize first observed at the target after the hold expired, lacks required settlement evidence under Local Control v1. Those outcomes retain a diagnostic.
- The logical tab retains its identity, name, xterm, text, scrollback, search and viewport. The existing xterm handles reflow and the presentation maps selected cells through it. The process owns its PTY, control observations and geometry token. Same-tab replacement appends to the existing presentation after native exit and parser drain. A released pool member clears the prior tab's history and selection when assigned to a different tab. Single Entry's Hub Log stays separate.
- Updated the existing `runner_terminals.md` specification through its current index route. It now describes fit scheduling, recovery triggers and selection through reflow.

## 4. Validation Evidence
- Focused Chromium with simulated native transport passed five geometry, launch viewport, sidebar, log search/copy and restart-provenance checks. The burst changed width and height three times and reached one prepare, one accepted apply (plus one explicit `NOT_READY` retry), two status reads and one finish. No geometry traffic followed during the 300 ms idle observation. The recovery fixture first withheld settlement, then supplied it on a later host event at the same terminal dimensions. The original token recovered, visible Activity returned, and the following fit settled.
- Three more Chromium checks passed for startup queuing and the Single Entry TaskRun assignment's admitted and rejected paths.
- The Windows baseline probe with the configured Runner completed ordinary fits and its injected lease-expiry recovery. The intermittent production warning did not reproduce. In the changed build, the Windows burst used one prepare, one native submission, one authenticated readback and one finish. The trace stayed idle for the next 250 ms. The injected warning recovered on its original PTY and generation, and a normal fit followed. Durable help reached xterm while that fit was suspended.
- The Windows pool and individual restart cases passed. The original standby retained its PTY and generation on Add. After safe return, Single Entry assigned that PTY to a new tab without the old help history. Individual restart changed PTYs and retained the tab, unsent draft and original help, with 45 rows of scrollback and fresh startup output visible below it. The probe released its owned resources.
- The final Windows geometry probe passed with a real native window enlargement and restoration. The viewport fitted 86×23, 151×28, then 86×22. The restored outer rectangle matched the original, and its measured client area was one pixel shorter. Both size changes retained the help history, historical viewport and selected-text copy results without a geometry warning. The nonactivating driver's maximize command did not change the outer rectangle, so the OS maximize transition itself remains unverified.
- Windows Single Entry Pure Direct work without a window resize succeeded. The original instruction appeared exactly once before terminal settlement, and the provider reply appeared in xterm. The live sample showed Activity in xterm and matched the authenticated Running observation to the sidebar on the same PTY, generation and observation serial. Settlement matched authenticated Idle to Verified idle. These samples established no Hub observation delivery mismatch, so the existing classification and delivery code stayed in place.
- An earlier successful Windows Pure Direct run also logged the installed Runner's `STATUS_EVENT_PROJECTION_UPDATE_FAILED` for a status-projection file replacement (Windows error 5). The later run had no such diagnostic. The probes did not establish a causal link to the original Hub symptoms.
- The Windows TaskRun attempt stopped before submission with `CONFIG_TARGET_INVALID`. The registered disposable project was detached. The existing settlement-isolation check also confirmed that this installation would send TaskRun Telegram notifications. No TaskRun was submitted. The actual Task-specific live Activity, log timing and sidebar transitions therefore remain unverified.

## 5. User Verification Message
- Windows verification covered tab creation, clean pool reuse, restart with retained history, same-process resize recovery, native window enlargement and restoration, and ordinary Single Entry Pure Direct execution. The uninterrupted TaskRun-specific flow and the OS maximize transition remain open under the fixture and driver conditions recorded above.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"450","task_workload_id":"ba4f16a07f9642bdbabf1fb4c4ad98f0"}
<!-- TASK_END_RUNTIME_METADATA_END -->
