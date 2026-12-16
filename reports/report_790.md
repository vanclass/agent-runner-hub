# Session Report

## 1. Task Info
- Task Number: 790
- Task Title: Integrate manual Art Run into AgentRunnerHub
- Task Title (KR): AgentRunnerHub 수동 Art Run 통합
- Summary: Use authenticated Runner subjects and typed requests for inspection and optional correction, retaining result and recovery evidence.
- Summary (KR): Runner에서 프로젝트별 분야와 작업을 선택하고 명시적 실행 후 조사, 교정, 게시 및 복구 상태를 구분한다.

## 2. Work Plan
- Compare WG2 selection, submission and restoration against WG3 and WG4 and current authenticated contracts.
- Extend shared Hub controls and native adapters, preserve explicit confirmation, and distinguish receipts from settled outcomes.
- Exercise focused native and UI flows, check disposable Windows integration feasibility and record remaining coverage.

## 3. Work Summary
- Extended Hub WG2 (08f9be20749941e0cafbed4cac4935d416431147) against Runner WG3 ffa8eb70, WG4 a09a1ee9, report 6965 and current LOCAL_CONTROL and SESSION_CONFIG at bd6bd0bc61190c3fd1d332e34ea09b8097b0081b. AgentRunnerHub PROJECT_POLICY_INDEX selected runner_information_retrieval_policy.md.
- Manual Art Run uses advertised mode configuration and registered Projects. DesignSelection and QuickSettings share the existing option buttons with Subagent selection. RunnerCommands retains a session-scoped list. The next list depends on confirmed domain selection. No parallel catalog, polling timer, registry scan or automatic role execution. Switching Projects initially invalidated a fresh list when the prior binding cleared late. The common selectedArt projection now ignores mismatched Project evidence.
- Runner owns the binding, operation, execution and publication. The native control and run adapters preserve stage, disabled reasons, labels and nested Art evidence. RunnerTypedRun uses the existing single outstanding status check, original integer request and matching session. PendingInputs owns restored drafts. Reconnection rechecks status without dispatch. Single Entry retains unbound instructions. Recovery with new text is rejected before the tab clears its draft.
- Kept the composer and terminal representations unchanged. Quick Settings derives display text from observations and passes advertised IDs to the existing command path. Separate mutable selection or recovery stores would duplicate ownership. Run receipts, inspection, correction and publication remain distinct. Art work pages use existing subagent identities and pagination. Internal turns do not produce independent work-success notices.
- Existing specifications updated in docs/implementation_specs/runner_terminals.md and runner_session_config.md with IMPLEMENTATION_SPEC_INDEX.md routing to the shared owners and tests/e2e/art-run.spec.mjs. The specification explains confirmation, binding and recovery across these owners. No Runner, external Project or installed library source edits.

## 4. Validation Evidence
- Live Windows Hub Rust PTY and authenticated Local Control, installed_art_selection. The installed Runner applied art-run and AgentRunnerHub. Empty discovery returned ART_RUN_FAILED with empty availability and the specific no-concept message in original terminal output. A staged current Runner from disposableInstallation used local Git, a fixture catalog and a credential-free test account. Its first inspect required Provider selection. Configured the disposable Codex fixture and reran.
- Live disposable single Project local and multi-Project Game / Shared. Confirmed web-app-ui and both operation selections, with no workload created. Single Project HEAD 1d35cccd278a2128e537909d5f43c1e486fa2b7c unchanged. Shared listed only web-app-ui, with archive separately marked unsupported_service. Multi-Project HEAD 8f520f1ec613e214640e8bd67717577d34c2adb5 remained clean. A stricter probe initially missed the operation observation after command completion. It passed after requesting an observation on mismatch as the production selector already does.
- Controlled Windows Runner tests InspectionTests.test_control and test_correction passed with disposable registered Git repositories and controlled roles. Verified partial read-only reporting, compliant and non-compliant items, unchanged source, managed role history pairs, usage attribution, corrected source, one local parent commit and resume without replay. WG4 live publication and retry evidence remains historical. No new paid native agent run or full live Hub correction.
- npm run build passed with Vite chunk warning. Cargo test --offline --lib with desktop-terminal,native-io passed 28 focused run_tests, work_tests and subject discovery checks. Initial --locked was unavailable without a tracked lockfile. Generated lock removed. git diff --check, UTF-8 LF and changed local specification links checked.
- Controlled Chromium. Initial Art suite passed 5 of 6 before stale-binding repair and 6 of 6 afterward. A combined 234-case selection hit the 120-second limit with 77 passes, one draft-retention failure and 156 unrun. Repaired recovery preflight. Focused rerun 642c7812-1776-4d1f-bac4-d9f711c0802a passed 79 Art, Design, Subagent, history and Work cases including Task and Issue. Nine additional work-page cases passed in 2e5539b8-1145-45b7-9bc0-c50c0ddb9526. Covered staged choices, empty availability, Single Entry, discussion, brief, explicit confirmation, pending status, generation change, lost admission, bare recovery, no-change, partial, publication and interrupted results. History fixture preserves retry, token and single completion text across cursors.
- npm run test:i18n failed. The catalog checker against WG2 and current source reported exactly the same unused lifecycle.observationDiagnostic and runtime.control.compatibility keys. Unrelated catalog cleanup excluded. No confirmed external contract defect. Automatic approval review blocked recursive cleanup by policy, including the verified literal directory. Ignored temp/art790/project-fixture remains in the task worktree.

## 5. User Verification Message
- In Art Run select a registered Project, then open Design to choose the advertised domain and operation. Discuss or request /brief before /run. For interrupted work use /resume without new instructions in the original session with the same binding. Check Runner output for individual findings and the Design menu for result and publication evidence.
- Windows selection was live. Mounted UI execution, recovery and history were controlled. Full native Hub restart, live Surveyor and Artist rendering with token totals, end-to-end live execution and macOS/Linux remain unverified. Runner owns the final revision after this handoff. No child commit or canonical completion gate was run.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"790","task_workload_id":"0f192c27fab54d458d73a90fcb48ff80"}
<!-- TASK_END_RUNTIME_METADATA_END -->
