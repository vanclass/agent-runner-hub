# Session Report

## 1. Task Info
- Task Number: 673
- Task Title: Refresh Quick Settings catalogs per Runner session
- Task Title (KR): Runner 세션별 빠른 설정 목록 갱신
- Summary: Isolate Runner options and retain the newest complete choices per installation, Provider and Account for Single Entry.
- Summary (KR): Runner별 선택 목록을 분리하고 설치 경로, 제공자 및 계정별 최신 수집 결과를 단일 입력에서 유지합니다.

## 2. Work Plan
- Trace authenticated collection, reuse and restart wiring. Reproduce stale model choices with controlled Runner replies before correcting the cause.
- Separate session storage from retained Single Entry inventory. Route successful scoped replacements by request order and preserve settings authority, saved selections, standby promotion and allocation.
- Exercise the affected controls and lifecycle in focused browser regressions, review consumers and update the owning specifications. Record installed-runtime evidence separately.

## 3. Work Summary
- Reproduced the stale list on the original code. RunnerSessions injected one installation-wide RunnerOptionCatalogs into visible and standby sessions. A matching account satisfied lookupOptions before the replacement could inspect its own runtime. The shared read map also joined independent Runners.
- RunnerConfigService now constructs private RunnerOptionCatalogs. RunnerSessions wires a write-only catalog destination through RunnerSession and RunnerControl, then supplies Single Entry with the retained projection. SingleEntryCatalogs holds independent copies in Hub memory. Both stores use the same replacement and projection logic. No legacy shared collector, compatibility wrapper, polling or persistence was added.
- Each validated result advances only its own installation list, Provider's Accounts or exact Provider/profile's models, including reasoning and tiers. Request start order guards against delayed successes. Incomplete or failed collections cannot replace good choices. A new session starts empty. Closing clears session data while Single Entry remains available.
- Authenticated connection, replacement, reconnect and advertised Latest capability changes drive preparation. Provider, Account, reservation and setup observations reuse applicable local results or trigger required reads. Verified complete lists replace directly and conflicting partial pages require collection. Guarded pages remain sequential because the next offset and revision come from the preceding page. Foreground admission and per-session background limits remain in force.
- RunnerSelectionBindings now prepares saved accounts on their own sessions. Standby promotion retains the collector. Configured allocation still uses Single Entry's explicit selections and the destination Runner's authoritative plan, apply and verification. Catalog changes alone do not save or apply settings.
- Checked the AgentRunnerHub PROJECT_POLICY_INDEX.md and applied runner_information_retrieval_policy.md. Updated existing specifications in docs/implementation_specs/runner_session_config.md and runner_terminals.md for ownership, refresh and restoration. IMPLEMENTATION_SPEC_INDEX.md already routes to RunnerConfigService.ts, RunnerOptionCatalogs.ts, session-config.spec.mjs and quick-settings-startup.spec.mjs. No route change was needed.

## 4. Validation Evidence
- Before the fix, Chromium showed m4 in both menus. After Restart all Runners the visible replacement pty-4 still offered m4 and failed the added-model assertion despite the changed fixture replies. With the fix, the same Hub showed and selected added on both surfaces. Removed m4, high reasoning and Fast on for m0 disappeared. The preconfigured and actual m0 remained unchanged until explicit selection. Corrected the new test's initial Fast label expectation to the existing Default label.
- npm run build passed TypeScript and Vite with a chunk-size warning. The initial focused configuration run passed 51 cases. The first broad run hit the default 120-second suite limit and exposed an ambiguous alert query. The expected raw installation error and an independent log alert were both present. Scoped the assertion to the installation dialog without changing application behavior.
- npm run test:e2e -- quick-settings hub-selection runner-restarts runner-pool single-entry-work session-config test-account-selection --global-timeout=720000 --workers=3 --reporter=list passed all 272 cases. The subsequent session-config.spec run passed 41 cases including the added exact-case, Provider and installation isolation check. These counts overlap. Coverage includes cold preparation, same-session joining, independent tabs and reconnect, delayed and failed reads, guard validation, all fields, saved choices, reservation markers, cancellation, confirmation, Target release, Direct Root, configured standby and fresh allocation, submission, layout and no repeated reads on menu or tab changes.
- Windows test:native:probe with the installed Runner and isolated Hub profiles passed single-entry-catalog and runner-pool. Single Entry displayed seven aligned controls, changed Reasoning and Target without changing Runner settings and retained choices after exit. Pool promotion preserved identity, prepared a replacement and supported Single Entry assignment.
- The first quick-settings native probe could not verify a direct read receipt. Native features.rs retires completed reads on the next feature request. Updated the probe to wait for the mounted session's config.loadingOptions before issuing independent reads. A fresh isolated quick-settings run passed in 53.5 seconds with authenticated observations of 3 Providers, 3 Accounts and 10 Models. It confirmed Account, Model, Reasoning, Fast, mode, Target and Provider changes, invalid Direct Root rejection and shared layout. All probe attempts reported resource release. The original receipt remains unverified.
- Source review traced both QuickSettings bindings, per-session saved preparation and restoration, pool promotion and Single Entry configured delivery. Only RunnerConfigService creates RunnerOptionCatalogs. RunnerSessions creates SingleEntryCatalogs and exposes no shared session read map. Verified the specification route and heading separately from the source review. Localized edits preserved UTF-8 and LF, and git diff --check passed.
- Installed evidence covers the current Windows runtime. The change in model availability across restart and reconnect used simulated catalogs. No installed runtime upgrade, cross-version timing or independent runtime-update notification was verified.

## 5. User Verification Message
- The restarted Runner and Single Entry both offered the new model in the controlled restart test. Simultaneous Runner tabs retained their own choices. The installed Windows probes confirmed current Quick Settings and standby behavior. An actual installed-version transition remains unverified.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"673","task_workload_id":"6f9c436e9272448faeab77fa51c7f94a"}
<!-- TASK_END_RUNTIME_METADATA_END -->
