# Session Report

## 1. Task Info
- Task Number: 863
- Task Title: Preserve visible Runner tab order across domain display modes
- Task Title (KR): 도메인 표시 모드 전환 시 Runner 탭 순서 유지
- Summary: Carry forward the visible sequence and restore multiple Custom domains from their latest ordered display names across restarts.
- Summary (KR): 전환 직전의 탭 순서를 유지하고 재시작 후에도 최신 표시 이름 순서로 여러 Custom 도메인을 복원한다.

## 2. Work Plan
- Trace Hub rendering, session edits and workspace restoration. Reproduce the single-domain switch in the UI fixture.
- Centralize transitions in RunnerNavigation and persist independent Custom name lists through RunnerWorkspace with legacy migration.
- Check rendered ordering, repeated names, edits and restart behavior alongside focused navigation and session regressions.

## 3. Work Summary
- RunnerNavigation owns the active mode, visible sequence, shared order and Custom name matching. Hub passes the same rendered sequence used by selection and shortcuts. Transition replaced initializeCustom in Hub and the session publication test. No wrapper remains.
- Custom records keep live tab membership for session operations and ordered display names for placement. Each remembered occurrence takes the next exact match. The last receives excess copies. Unknown names append to the first domain. A single domain adopts the incoming order directly.
- RunnerSessions supplies committed records at the existing save boundary. RunnerNavigation updates names only in Custom and on its transitions. Rebuilding memory from inactive membership would lose deleted names before replacement tabs arrived. Separate per-edit histories would retain stale placements.
- RunnerWorkspace retains the v1 envelope, derives missing names from legacy membership and reads legacy runModeOrder for an active execution view. The shared order replaces independent writes. No changes to Runner control, resume, status or session identity.
- Checked AgentRunnerHub/PROJECT_POLICY_INDEX.md. No project leaf matched local navigation. The AgentRunnerHub root web-app-ui surfaces are the Sidebar Runner domains, rows and View mode switch. No design domains were registered at 23223f8a. Existing styles and controls remain.
- Updated the existing docs/implementation_specs/runner_navigation.md through IMPLEMENTATION_SPEC_INDEX.md for the changed order and persistence contracts in src/hub/RunnerNavigation.ts and RunnerWorkspace.ts. The original routes and headings still apply. Reviewed the affected session and terminal descriptions and the navigation, workspace and drag tests against those contracts.

## 4. Validation Evidence
- Before the fix, npm run test:e2e on runner-navigation-drag.spec.mjs with Task Run alone reproduced [2,1] reverting to [1,2] in the same Custom domain. Chromium artifact 8f999931-c6e8-49b9-839e-c3117646f618.
- npm ci succeeded. npm run build passed TypeScript and Vite with a large-chunk advisory. git diff --check passed. Localized byte comparisons and LF checks found no encoding or line-ending drift.
- npm run test:e2e on navigation, runner-workspace, runner-navigation-drag and custom-domains under tests/e2e yielded 34 passes and one failure (d878b2bb-2d89-4e10-9016-c26eb3bac358). The original mouse drag and menu switch now kept [2,1]. Rendered groups flattened to 12345 and 41253. The replacement B, F rename and reload outside Custom yielded ACF / D / B. Later unknown a and E appended in order. Both duplicate layouts preserved incoming identity order and the last matched slot. Legacy migration, atomic saves, selection, drafts and active moves passed.
- The failed page-wide separator count included the sidebar divider and the menu separator. Scoped the check to the Default Domain menu. The follow-up npm run test:e2e selection on custom-domains, runner-duplicate, runner-navigation-domains, runner-navigation-keyboard and runner-tab-races passed 18 of 18 (ba36e6b9-eef7-45a6-ad20-bb577b467054), including that failure, empty domains, merge, deletion, duplication inside and outside Custom, mode changes, shortcuts, session publication and retry.
- Chromium exercised the production Hub with simulated native transport. Reload tested persisted workspace reconstruction. No installed Windows Hub process restart or live Runner execution was attempted because the changed ordering and storage paths are frontend-owned. Native restart and process continuity remain unverified.

## 5. User Verification Message
- With an existing single Custom domain, reorder two Task Run tabs and switch back to Custom. The reordered pair stays in place. With multiple domains, replacing a closed tab with one of the same name restores that position even after reloading outside Custom.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"863","task_workload_id":"98081d3f282e4cffb262cdc50e4f2401"}
<!-- TASK_END_RUNTIME_METADATA_END -->
