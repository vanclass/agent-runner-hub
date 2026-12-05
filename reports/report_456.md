# Session Report

## 1. Task Info
- Task Number: 456
- Task Title: Restore Runner ownership of configuration and Target binding
- Task Title (KR): Runner 설정 및 대상 바인딩 소유권 복원
- Summary: Limit Hub configuration writes to explicit configuration actions and non-Target restoration during initial Hub startup.
- Summary (KR): Hub 설정 변경을 명시적 설정 작업과 Hub 최초 시작 시 대상 이외의 설정 복원으로 제한한다.

## 2. Work Plan
- Trace configuration requests from Hub actions, startup, observation, recovery, pools, submission, and native adapters.
- Remove automatic writes outside initial Hub startup and forward Task Run instructions unchanged. Keep explicit Runner configuration and authoritative workload recovery on their existing paths.
- Update affected specifications and focused regressions. Exercise Target release and subsequent Project admission with the installed Runner and canonical Hub tooling.

## 3. Work Summary
- Confirmed that the old startup and replacement path could take a bound Target from last-verified tab metadata or saved preferences and feed it into a configuration plan. Same-session observation and initial option loading also wrote observed settings into that preference path. Task Run submission could then fill missing Target metadata from a preferred or observed binding. These paths gave historical Workspace state authority that belongs to Runner and could cause a subsequent Project instruction to encounter `TARGET_BINDING_MISMATCH`.
- Restricted `RunnerQuickConfig` writes to explicit Runner-tab configuration and the initial Hub startup pass for eligible saved tabs. Startup plans include only applicable non-Target settings. `HubSelections` saves explicit confirmed non-Target changes. Target presentation follows authenticated observations, and legacy saved Target fields have no write authority.
- Audited `RunnerSessions`, `RunnerRecovery`, `RunnerPool`, `SingleEntry`, `runnerSubmission`, the retired `RunnerNewTabConfig`, and `RunnerWorkloadAction`. Removed replacement replay, recovery's mode-only apply fallback, catalog-only Provider switching, submission-time setting changes and metadata injection, and configuration through sidebar Add or drag. Removed additional Workload Management preparation writes that pre-bound a Reissue Target or switched a Settle destination's mode.
- Single Entry now exposes Provider and Run Mode as optional allocation constraints. It uses already-configured destinations and reports a mismatch without sending work. Settle uses a destination already in Task Run mode. Recover and Reissue use their typed Runner operations. Explicit Quick Settings and slash commands remain on their existing request paths, including Runner-owned confirmation. The native `runner_feature` and command adapters continue to validate and forward supplied requests. The final production call-site audit found configuration apply and Provider selection callers in `RunnerQuickConfig` only.
- Updated the existing session configuration, Hub preferences, Runner terminal, navigation and Workload Management specifications. The exact Project policy index selected `runner_information_retrieval_policy.md` for the changed catalog and Runner request paths.

## 4. Validation Evidence
- The focused Chromium batch passed 64 checks. It covered a fixture Workspace Task Run followed by Target release and an unchanged Project instruction, non-Target startup settings, replacement and reconnect, cold catalog discovery, Single Entry allocation and submission, explicit Target release and other Quick Settings, retained recovery, sidebar placement and typed Workload Management operations. The follow-up batch passed 14 checks for commands, draft history, Task Run text and Workload Management. Its recovery Target case exposed an incomplete synthetic Target projection. The corrected case separately passed and rendered the exact Target adopted through Runner recovery without a Hub configuration request.
- TypeScript type checking, eight localization and native harness checks, and `git diff --check` passed.
- The canonical `runner-task-unbound` native probe passed with the installed Runner. It observed an unset Target and Hub displayed Runner's `TARGET_REQUIRED` rejection for the unchanged instruction. Evidence is under `temp/native-probe/dffeb2c2-be86-4f6b-b918-0dd334b05b35/runner-task-unbound/`.
- The native `runner-task-target-release` probe verified the installed reuse setting was off and attempted both disposable Project orderings. Runner rejected each first instruction with `PROJECT_DETACHED` for `HubTerminalGeometry342` or `HubTerminalGeometryGit342`. Both probes released their owned processes. Evidence is under `temp/native-probe/d068aa59-309d-49d3-8b07-d8bd97f0389f/` and `temp/native-probe/ec0b9752-4852-4ee1-a883-c52525c5e50c/`. Native automatic release and successful subsequent admission remain unverified because neither registration was eligible for a first run.

## 5. User Verification Message
- Hub's configuration ownership and Target presentation changes are implemented and exercised by focused browser coverage. The installed-Runner sequence needs two attached disposable Project registrations to verify automatic Target release and a second successful Task Run on the same tab with reuse disabled.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"456","task_workload_id":"1418d236e04f45018982c8345ad0c812"}
<!-- TASK_END_RUNTIME_METADATA_END -->
