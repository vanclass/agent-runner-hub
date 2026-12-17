# Session Report

## 1. Task Info
- Task Number: 804
- Task Title: Use verified Runner commands for Unity Sandbox Count
- Task Title (KR): 검증된 Runner 명령으로 Unity 샌드박스 수 설정
- Summary: Delegate effective capacity and storage to Runner while preserving the existing Hub settings editor.
- Summary (KR): 기존 Hub 설정 편집기를 유지하면서 유효 용량 조회와 저장을 Runner에 위임합니다.

## 2. Work Plan
- Trace the verified launch path, command protocol and settings lifecycle.
- Replace direct storage with bounded get and set calls. Preserve exact counts, localize failures and guard asynchronous edits.
- Check both directions with a disposable Runner installation and isolated storage. Exercise the editor, localization and builds, then update the affected specifications.

## 3. Work Summary
- The main-window Tauri commands in `src-tauri/src/desktop_terminal/unity_pool.rs` take a snapshot of the installation retained by `runner_resolve` after `runner::resolve` checks the managed Python prefix, module identity and absolute interpreter. The existing ExternalWorkManager now returns the verified snapshot instead of a presence flag. No worker is claimed. The frontend supplies only the count for a save.
- In a blocking task, the verified base interpreter runs `-I -B -m runner unity-sandbox-count get` or `set COUNT` with discrete arguments in the verified root. `clean_environment`, the verified venv launcher and isolated imports preserve the verified source registration. The hidden child receives null stdin, a separately drained stdout and discarded stderr. It shares the verification wait and kill/reap deadline in `desktop_terminal/runner.rs`.
- Runner alone owns paths, defaults, schema, numeric limits, profile conflicts, permissions, staging, publication and effective capacity. Removed the Hub file implementation and unused serde_json raw_value feature. Other owners still use tempfile and Windows Shell and FileSystem APIs. No direct configuration access remains in production. Only isolated test setup and fault injection touch disposable files.
- Retained the numeric input and native command names. `useUnitySandboxCount.ts` shares pending reads and serializes fresh reads after stale work because standalone Settings can change the value. It guards saves and discards late results. The local draft and confirmed decimal string stay separate to preserve editing and precision without a numeric conversion or preference copy. Settings and editor entry trigger reads, with no startup or periodic requests.
- Success requires exit zero, a positive decimal string and exact save agreement. Structured exit 2 input errors and exit 1 operational codes map to Korean and English messages. Empty stdout with exit 2 suggests an older parser and offers update or installation selection. Other incompatible responses fail safely. Conflicts and uncertain saves allow explicit Refresh without repeating Apply.
- Checked AgentRunnerHub PROJECT_POLICY_INDEX.md and applied runner_information_retrieval_policy.md. Updated the existing Unity Sandbox Count section of `docs/implementation_specs/hub_preferences.md` and its IMPLEMENTATION_SPEC_INDEX.md route to describe Runner ownership and point to the adapter, hook, native and browser tests.

## 4. Validation Evidence
- Actual Windows Hub and Runner integration passed. `node --test tests/native/unity-sandbox-count.mjs` built the native probe, checked the ordinary library and ran a hidden WebView with isolated app data and a disposable Runner installation. The fixture redirected Windows known folders before registering Runner source and prevented interactive and management sessions. The menu displayed 1, standalone set 3 appeared on entering the editor, and Hub Apply displayed 9007199254740993 and standalone get returned that exact string. No tab appeared. No user Project or Editor was needed. Probe 7b2f6159-6ad2-465c-89ff-35635181ab95 recorded both observations and released resources.
- Native Rust tests passed 9/9 with `cargo test --offline --lib --features desktop-terminal,native-io -- unity_pool pty::runner::tests --include-ignored --nocapture` from src-tauri using HUB_RUNNER_ACCEPTANCE_ROOT. The first fixture lacked Runner’s English catalog. Adding the installed localization resources to the disposable copy resolved that setup failure. Cold native get took 2.59 s on the final run. The real registered command ran with isolated storage, no console and stdin EOF. Checks covered initial and external values, exact precision, malformed configuration, locked storage, a non-directory, legacy conflict and an unsafe junction. Fixture faults forced missing profile, competing publication and failed readback after successful publication. Explicit reads observed the competing and saved values.
- Separate protocol and synthetic installation cases covered malformed, missing and contradictory output, invalid input and statuses, unknown errors, startup failure, stderr isolation and an older parser with no registered command. Termination without a status was exercised at the response boundary. No actual older installation was changed. The deadline was reviewed, not forced in a hung process. The adapter has no worker submission, session or tab launch path. External allocation was checked by code inspection and unchanged simulated external configuration, without live scheduler instrumentation.
- Simulated frontend evidence from `npm run test:e2e -- tests/e2e/unity-sandbox-count.spec.mjs tests/e2e/preferences.spec.mjs` passed 72/72, including External Runner Count, localized guidance, arrows, Tab, Escape, cancellation, dismissal, restored focus, duplicate Apply, retry and refresh. All 7 sandbox cases passed again after tightening stale-read handling across repeated close/reopen. The hidden native case independently exercised real IPC.
- `npm run build` passed with the Vite chunk-size advisory. `npm run test:i18n` failed one of four tests. The catalog checker applied to the original HEAD inputs and final inputs found exactly the same unused keys, `lifecycle.observationDiagnostic` and `runtime.control.compatibility`. No new diagnostics. Those unrelated keys remain unchanged.
- Structural checks passed for the specification heading and six route destinations, UTF-8 and LF preservation, and `git diff --check`. Semantic review traced verification, argument construction, status matching and Settings consumers. No production pool file access, legacy checks, old presence accessor, digit ceiling or RawValue usage remains.

## 5. User Verification Message
- The real Windows Settings editor and standalone Runner observed each other’s changes in isolated storage. If a save cannot be confirmed, Refresh checks the current value without resubmitting it. The only failing check was the existing pair of unused localization keys. No live configuration or user action was required.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"804","task_workload_id":"0181317268934f56968b541edbe2f71a"}
<!-- TASK_END_RUNTIME_METADATA_END -->
