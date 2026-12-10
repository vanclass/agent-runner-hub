# Session Report

## 1. Task Info
- Task Number: 659
- Task Title: WG 5 Playwright suite ownership
- Task Title (KR): WG 5 Playwright 테스트 소유권 분리
- Summary: Move Runner scenarios into independently discoverable feature suites while preserving coverage and execution settings.
- Summary (KR): Runner 테스트를 기능별 Playwright 스펙으로 분리하고 기존 시나리오와 실행 조건을 보존한다.

## 2. Work Plan
- Capture the existing Playwright inventory and representative results. Move scenarios to feature-owned specs, retain the managed fixture and transport setup, and update test references. Compare discovery and scenario code, then run focused checks against the migrated suites.

## 3. Work Summary
- Retired runners.spec.mjs and its central registrations. Converted existing Runner feature modules to discoverable specs and moved inline scenarios to the pool, workspace, tab, Single Entry, interaction, installation, preference, generated-image and workload owners.
- Navigation has separate domain management, drag, keyboard and workload placement specs. Custom-domain management extends the existing custom-domains suite. Quick Settings uses separate layout, configuration, startup and interaction specs.
- The shared Runner setup supplies the existing managed Playwright fixture, native transport initialization, installation setup and Runner creation helpers. Reused feature helpers stay with navigation, drag, Quick Settings, terminal input, Single Entry, attachments, generated images and notifications. Pool and workload scenario setup stays with its spec. The attachment case groups retain one feature-owned entry and their existing configured expect.
- Updated the existing implementation specifications and their index, the architecture reference and the native-probe README to point to the new test entry paths. The AgentRunnerHub project policy index was checked. Its information-retrieval policy had no applicable change.

## 4. Validation Evidence
- Discovery via npm run test:e2e -- --list with the JSON reporter at baseline 5a3bfc6 and after migration found 1,177 cases in both inventories, across 24 and 68 spec files respectively. Case titles, project, expected status and tags matched, with zero missing, extra or duplicate cases.
- Compared all 412 migrated test declarations, including parameterized callbacks and assertions. They match after accounting for the helper aliases used to preserve distinct setup implementations. The migrated specs apply the original 90-second test timeout and 60-second navigation timeout. The managed setup, 120-second global timeout, fully parallel mode, two configured workers, zero retries and attachment suite 30-second expect override were preserved.
- Focused Chromium execution through npm run test:e2e produced 17 passes and one baseline failure in the representative batch, then two passes and two baseline failures in the parameterized batch. The standalone runner-promotion.spec.mjs run passed its one case. The focused total was 20 passed and three failed.
- Confirmed baseline failures: Single Entry launch failure retains its draft without retry timed out waiting for the Spare unavailable status. The historical workspace case observed Fresh B/task-run instead of Historical A/issue-run in lastVerified. The suspended Runner exclusion case timed out with a nonempty Hub activity region. Each failed at the same assertion on the original source.
- Verified resolution of new documentation paths, removal of the former entry references, and LF preservation. Full browser execution and installed-Runner/native platform checks were outside the focused run.

## 5. User Verification Message
- Select a feature spec directly with npm run test:e2e -- runner-promotion.spec.mjs. Use npm run test:e2e -- --list to inspect all discoverable suites. The three known baseline failures remain visible in their new feature suites.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"659","task_workload_id":"4eecc9ebeb8b483481dbd23922f084cd"}
<!-- TASK_END_RUNTIME_METADATA_END -->
