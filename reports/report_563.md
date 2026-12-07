# Session Report

## 1. Task Info
- Task Number: 563
- Task Title: Validate integrated macOS Runner drag delivery
- Task Title (KR): 통합된 macOS Runner 드래그 전달 검증
- Summary: Validate task 562 on the published production revision and record the remaining WG2 acceptance evidence.
- Summary (KR): 작업 562의 공개된 프로덕션 리비전을 검증하고 남은 WG2 인수 근거를 기록한다.

## 2. Work Plan
- Pin evidence to the published task 562 revision. Inspect existing Windows x64 and macOS CI and reuse established native observations.
- Run the existing production macOS drag probe and evaluate native text delivery and visual observations independently.
- Trace the supported Wry resolution paths and managed tooling redistribution. Correct demonstrated project-owned defects and record final results in the affected specifications.

## 3. Work Summary
- Evaluated the published task 562 revision `3285be71d61154c7d29f93a89d2dc012e32031df` and dispatched its existing Apple Silicon `macos_drag_probe` workflow once. Reused the earlier Runner, Single Entry and file-ingress evidence from reports 562, 553 and 549.
- Traced both Wry integration points, compared them with the distributed templates, and checked the recorded ownership proofs. The AgentRunnerHub policy index had no applicable leaf.
- Updated the existing [native automation](../docs/implementation_specs/native_automation.md#platform-and-follow-up-boundaries) and [Runner drag](../docs/implementation_specs/runner_terminals.md#drag-copy-selected-log-text) specifications with the production probe, dependency selection and evidence boundaries.
- The integrated text path passed without a demonstrated in-scope runtime defect. The Windows fixture failure and managed-template conflict are recorded separately.

## 4. Validation Evidence
- **Platform CI.** The published [Hub development matrix](https://github.com/vanclass/agent-runner-hub/actions/runs/47829507650) passed staged frontend and native Cargo check/test on Windows x64, Apple Silicon and Intel macOS. Each macOS job compiled Wry 0.57.4 from the staged vendor path. The [Desktop matrix](https://github.com/vanclass/agent-runner-hub/actions/runs/47829507599) passed the native checks on both Macs. All three jobs skipped packaging because the public repository had no authorized private BuildWeave delivery, so the matrix supplies no installer or macOS bundle result.
- **Windows Desktop CI failure.** The `runner_job` integration target failed at `src-tauri/tests/runner_job.rs:21` with Windows error 183 creating a PID-and-timestamp fixture directory. That error occurred before the test exercised Job/ConPTY behavior. The exact-revision Hub job passed `runner_job` and the failure has no execution path through Wry or the drag code. [Failed job](https://github.com/vanclass/agent-runner-hub/actions/runs/47829507599/job/146664374701)
- **Windows executable.** The project-owned `node tools/hub-native.mjs build` passed using a short, isolated Cargo output directory. The produced `web-app-native.exe` had an AMD64 PE header and SHA-256 `18f9bdec1ca380aacc6aec1ffd5b5c484d301cd56d71f41062f04bf8f6a06802`.
- **Wry selection.** Offline Cargo metadata against isolated copies produced by the current `stageBackend` resolved one Wry 0.57.4 per target. Both macOS triples resolved staged `vendor/wry`. Windows x64 resolved crates.io. The native Hub build, managed check, launcher, development entry and drag probe share that staging owner. Portable macOS BuildWeave CI uses the separate wrapper in `.project-config/managed/web-app-desktop/ci/build.py`. Task 562 verified its scoped Cargo invocation against a staged-backend fixture. The current public CI run could not exercise the private package end to end.
- **Cross-owner conflict.** The Workspace Tauri and Desktop CI templates lack the two Project-specific hooks. The current files differ from both the templates and their applied ownership receipts. Review/Apply checks those receipts and reports a managed-file conflict before replacement. Replacing either file with its stock template outside that protection would remove Wry selection from the corresponding path. BuildWeave distribution installs under `.project-config/tools/buildweave/`. The Tauri staging hook and Desktop CI wrapper belong to separate managed components. No redistribution was applied.
- **Earlier preview observation.** Inspected `runner-default-hover.png` in the [task 560 artifact](https://github.com/vanclass/agent-runner-hub/actions/runs/47821204832/artifacts/16058899422). The owned-window image shows the green copy badge and the composer insertion point with the xterm source still selected. It cannot establish the moving compositor layer, forbidden-target cursor feedback, or their behavior on the integrated revision.
- **Production native drag.** [Actions attempt 1](https://github.com/vanclass/agent-runner-hub/actions/runs/47832590090) passed on Apple Silicon, macOS 15.8.2 (24H232). It built the instrumented Hub with ordinary desktop features and staged Wry 0.57.4. The [retained ZIP](https://github.com/vanclass/agent-runner-hub/actions/runs/47832590090/artifacts/16064224720) matched SHA-256 `7dd5ec1c383473f488af1412661dfec5a2349e6a95fbc632c12082393ffee0e5`. Its log identified the exact published commit and its core result passed `runner-default` with no failed checks.
- **Delivery and history.** A trusted unmodified primary press hit the selected xterm text. The native drag used the default WKWebView image and held through release. The trusted composer drop carried `text/plain` and generated `insertFromDrop`, producing exactly `LEFTRunnerDrag|RIGHT`. The original `RunnerDrag` selection survived, temporary draggable state cleared, and no Tauri file-drop event fired. Undo restored `LEFT|RIGHT` and Redo restored `LEFTRunnerDrag|RIGHT`.
- **Moving preview.** The current display-capture owner refused the idle, forbidden-hover and composer-hover crops because the fixture did not own their visible regions. The resulting artifact contains the trace and core result. Readability, translucency and cross-app rendering remain unobserved.
- **Cursor feedback.** The new trace recorded `dropEffect: none` at observed hovers and `copy` on `dragend`. This confirms the completed copy operation. The held copy and forbidden badges remain unverified on this revision.
- **Escape.** The current probe did not perform a cancellation gesture while held.
- **Finder.** The current probe did not exercise Finder ingress. [Report 549](report_549.md#4-validation-evidence) retains the separate native mixed-path and attachment ownership fixture evidence.
- **Documentation.** The scoped diff check passed. Both specification edits preserve LF and UTF-8 and use the existing registered headings.

## 5. User Verification Message
- Native Runner text delivery is accepted on the published Apple Silicon integration. The remaining interactive observations are the moving preview, held cursor feedback, Escape while held, cross-app preview and actual Finder ingress. Hosted installer and macOS package verification requires authorized private BuildWeave delivery.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"563","task_workload_id":"c70d1b3965c448a6bd9bff4269ea4c99"}
<!-- TASK_END_RUNTIME_METADATA_END -->
