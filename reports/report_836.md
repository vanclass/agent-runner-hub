# Session Report

## 1. Task Info
- Task Number: 836
- Task Title: Remove Unity sandbox count from Hub Settings
- Task Title (KR): 허브 설정에서 Unity 샌드박스 수 제거
- Summary: Retire the Hub editor and Runner request path while preserving independent preferences and terminal sessions.
- Summary (KR): 독립 설정과 터미널 세션을 유지하면서 허브의 Unity 수량 편집기와 Runner 요청 경로를 제거한다.

## 2. Work Plan
- Trace Settings and native consumers, remove the dedicated controls, translations, commands and fixtures, and update current specifications.
- Check bilingual navigation and numeric editing, inspect outbound requests and exercise launch, restart and communication in isolated fixtures. Record any limits on live Windows coverage.

## 3. Work Summary
- Removed the shared full and compact Settings entry, navigation ID, installation and menu reads, save guards, pending states, retry and refresh handling from ApplicationMenu.tsx and deleted useUnitySandboxCount.ts. Removed 17 English and Korean keys per catalog. RetentionPopover.tsx now handles only bounded numeric inputs, keeping validation, Tab cycling and return focus for log retention, page retention and External Runner Count.
- Removed both Tauri registrations, the Windows unity_pool handlers, request validation, reply and error parsing, main-window permission check, CLI get/set process and dedicated Rust, native and browser tests. Removed the unused ExternalWorkManager getter and fixture responses. No separate permission file needed editing. No compatibility wrapper or new capacity policy remains.
- Hub preferences still own numeric values. The external work manager retains verified installation state and live Worker resizing. Runner resolution still uses clean_environment and wait_for_exit. Project management and video editing also use environment cleaning. Installation selection, PTY and control transport, restoration, restart and notification owners were unchanged.
- Updated existing docs/implementation_specs/hub_preferences.md and IMPLEMENTATION_SPEC_INDEX.md to retire the obsolete responsibility and map the shared editor to tests/e2e/preferences.spec.mjs and tests/native/verified-settings.mjs. Updated tools/native-probe/README.md for the isolated Windows case. Applied AgentRunnerHub PROJECT_POLICY_INDEX.md and runner_information_retrieval_policy.md. No replacement retrieval was added.

## 4. Validation Evidence
- Build and localization passed with npm run build and npm run test:i18n (4 tests and both catalogs). Vite reported a chunk-size warning. git diff --check and localized byte comparisons passed. Active source, permissions, tests, tools and documentation searches found no retired identifier, command or fixture path outside reports.
- Browser Settings and navigation passed in the final 15 focused Chromium checks across preferences, installation setup and Runner restarts. Covered pointer, keyboard, compact, Escape, Tab, Korean panel layout, notification and theme menus. Five initial fixture errors came from missing transformCallback. Enabled the existing shell event bridge and pinned the compact disabled-workloads scenario to a non-Windows user agent after the bridge exposed Windows capabilities. No production capability check changed.
- Numeric editors passed invalid input, cancellation, save and menu return. External Runner Count also retained its default, live resize, arrow navigation to Shortcuts and reload behavior. Temporary browser IPC tracing from startup through verification and External Runner Count navigation, cancel and save observed external_work_configure and no Unity count call. Removed tracing. This mock supplied neither retired command.
- Windows Settings passed in background WebView2 with a fresh Hub profile and a verified disposable installation staged from installed Runner HEAD. The exact ordered menu entries matched in Korean and English. All three numeric settings saved and reopened. Physical foreground presentation and a separately released Runner build without the command were not tested.
- Startup and communication passed natively. A new Runner tab reached a verified connection and /help produced terminal output. Browser fixtures separately passed pending installation verification, restoration and installation changes. The focused Rust attachment replay, cursor and geometry test passed using tools/hub-native.mjs after direct locked Cargo invocation found no source lockfile.
- Restart passed through the Windows tab menu. The session changed, the tab and help scrollback survived and another /help produced fresh output. Final verified-settings evidence 4183a0c6-4ee3-4715-863e-e6be7b497861. An earlier native Restart All attempt timed out waiting for the success event. A retry never reached the fixture's settled removal state after help. Native global restart remains unverified. Individual and global mocked restarts passed. All three native probe invocations recorded resource release.

## 5. User Verification Message
- Rebuild and deploy Hub, then reopen it before retiring the Runner command for those clients. This revision has no remaining dependency on unity-sandbox-count. Runner-side removal can proceed for updated Hubs. Older builds may still request it. No Runner configuration migration or deployment was performed. For separate native Restart All coverage, use a configured isolated Runner that reports idle.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"836","task_workload_id":"450632ed11474406b55bfd39ffbb0a6f"}
<!-- TASK_END_RUNTIME_METADATA_END -->
