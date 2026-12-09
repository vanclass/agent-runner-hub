# Session Report

## 1. Task Info
- Task Number: 619
- Task Title: Custom Runner Domains
- Task Title (KR): 사용자 지정 Runner 도메인
- Summary: Add persistent, editable Runner domains as a third Sidebar projection and preserve existing Runner execution and tab identity.
- Summary (KR): 사이드바에 편집하고 저장할 수 있는 Runner 도메인 표시 방식을 추가하고 기존 Runner 실행과 탭 식별자를 유지합니다.

## 2. Work Plan
- Keep RunnerNavigation as the sole presentation mutation owner. Store ordered domain records with stable IDs and ordered tab IDs, and seed independent presentation orders from the legacy order.
- Bind new and promoted tabs at the existing allocation boundary. Bind existing tabs in place on reuse and restore retained memberships through RunnerWorkspace.
- Reuse Sidebar domain rendering, drag geometry, context menus and inline editing. Keep Hub preferences and process lifecycle ownership in their existing components.
- Exercise the production Sidebar and focused storage, allocation and navigation flows with project validation tooling. Update the navigation and preferences specifications.

## 3. Work Summary
- Added Custom to View > Domain Display with a localized Default Domain, peer domain creation, context-menu and double-click rename, and persistent empty domains.
- RunnerNavigation owns presentation mutations. Ordered domain records use stable UUIDs and ordered tab UUIDs. This keeps membership and order in a single representation without synchronizing a second membership map or using the editable label as identity. RunnerWorkspace owns validation and atomic storage in the existing v1 workspace record. HubPreferences owns the selected display mode.
- Routed fresh and promoted tab identities through the existing allocation boundary. Local Add targets its custom domain. Other allocations use the top domain. Visible reuse and workspace restoration keep their original membership. Unified and By Execution Mode keep separate orders seeded from the old saved order.
- Reused Sidebar pointer dragging, context menus and inline rename conventions. Removed the former split drop-order mutation path from RunnerSessions. Hub composes the projection and RunnerSessions publishes workspace changes. Updated the navigation, preferences and specification index documentation.
- Checked the AgentRunnerHub Project policy index. Its information-retrieval policy did not apply to these presentation and workspace changes.

## 4. Validation Evidence
- TypeScript and Vite production build passed with the bundle-size advisory. The English and Korean localization checks passed for 1,149 semantic keys.
- Seventeen distinct focused Playwright cases passed across the initial run and targeted reruns on Windows with Chromium 141. The tests exercised the production Hub renderer with simulated native responses. They covered legacy order and workspace migration, preference persistence, menu order, default seed order, adding and renaming domains, empty destinations, and restoring retained tab IDs and order on reload. English and Korean in Light and Black were checked in the rendered UI and captured in the final menu test.
- Actual mouse events in the renderer exercised same-domain and cross-domain tab drops. The working-tab case retained selected identity, the same simulated PTY and Work record, settings and composer draft. It also exercised a Run Mode edit followed by a projection switch, domain-local Add, default placement from Unified, keyboard selection, and closing the selected tab.
- Single Entry reused a visible Runner in its lower domain and placed a new Runner in the top domain. Fresh recovery, promoted recovery, and Reissue received top-domain placement while displayed By Execution Mode. The existing Unified and By Execution Mode checks also passed. An older layout assertion was aligned with the existing 12-pixel domain spacing. The other initial failures were corrected in menu and native fixture assertions and rerun.
- Native Windows WebView interaction and installed Runner process continuity were not exercised. The working-tab evidence is scoped to the production renderer and simulated native transport.

## 5. User Verification Message
- Open View > Domain Display > Custom. Use a domain header's context menu to add a peer domain, double-click its name to edit it, or drag a Runner tab onto the new domain. Switching display modes and returning to Custom brings back the saved layout.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"619","task_workload_id":"844f56c600a8475c9d52a4a74729d593"}
<!-- TASK_END_RUNTIME_METADATA_END -->
