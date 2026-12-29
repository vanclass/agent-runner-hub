# Task Report

## Task Info
- Task Number: 950
- Task Title: Tab-scoped generated images across retained work pages
- Task Title (KR): Runner 탭별 보존 작업 페이지의 생성 이미지 모음
- Summary: Hub now synchronizes live and retained generated images, includes inline output and drops associations when pages leave the tab. The preview panel stays in place.
- Summary (KR): Hub가 인라인 출력을 포함한 실시간 및 보존 생성 이미지를 동기화합니다. 탭에서 작업 페이지가 사라지면 연결만 해제하며 기존 미리보기 패널은 유지합니다.

## Purpose
- Generated images placed inline are currently omitted from independent discovery, while unrelated earlier outputs can remain visible across work pages. The gallery needs a complete, correctly attributed collection that follows retained work.

## Work
- Authenticated control selects inventory v1 and subscribes before seeding. Native discovery follows short pages and opaque revisions, stages and deduplicates results and commits only complete revisions, including valid partial inventories. Gaps renew coverage. Failed requests preserve the prior catalog. Older Runners retain bounded list and push discovery without inferred ownership.
- RunnerPages supplies surviving occurrences, selectors and ordering. RunnerImages joins live metadata and independent retained samples to those occurrences, avoiding a second persisted page list. Deletion and eviction discard leases and stale completions. Restoration uses saved selectors, without replaying all transcripts. No file removal, Runner changes or WG3 UI changes.
- WG3 can subscribe to `control.images.collection.subscribe` with `snapshot` and read `value`. Select by group `identity` within the tab, use `selector` across restoration and render the current `number`. `groups` include empty pages newest first with ordered `items`, `count` and retained discovery `status`. Aggregate items and count include separate `unattributed` live output. Placement affects only the existing panel.
- With RunnerImages mounted, call `showGallery(item)` for visible demand and release its returned callback on hide. The existing 256 MiB cache serves verified previews. Live reads use image ID alone, retained lookup also uses the exact page and producing execution. Shared IDs anchor journal and live order. Reviewed mockups remain live-only.
- Applied the AgentRunnerHub PROJECT_POLICY_INDEX.md and runner_information_retrieval_policy.md. Live invalidations coalesce. Retained samples fill missing historical metadata on page admission, completion changes and reconnection. The native retrieval lock requires serial requests per connection, with preview demand ahead of background history. No polling or measured concurrency speedup.
- Updated the existing generated-image description in `docs/implementation_specs/runner_terminals.md` under the existing IMPLEMENTATION_SPEC_INDEX.md route, linking `generated_inventory.rs` and `runnerImageCollection.ts`. Checked ownership and links against RunnerPages, RunnerImages, generated control tests and the work-pages and generated-consumer fixtures.

## Validation
- Windows Cargo library tests with desktop-terminal and native-io passed all 26 focused generated-image and control cases. The fixture crossed 128 with 130 single-row pages, changed revision, invalidated an in-flight read, accepted partial results, sampled history, failed a refresh and verified the final live original. Control tests covered authentication, subscribe-before-seed, gap renewal, legacy correlation and file verification.
- Cargo was outside PATH and the checkout lacked a lockfile for --locked. Used the installed user toolchain offline and removed its generated lockfile. An initial fixture sent a 17-byte reply against an unclamped read. Matching the existing bridge chunk request fixed that test.
- TypeScript and Vite builds passed with a chunk-size warning. Focused Chromium batches passed 9/9, then 7/9. The new coverage fixture accessed coverage before snapshot construction. The older persistence check omitted active-page saves already made by RunnerPages. Sent coverage on the simulated snapshot and checked the complete saved work-page sequence alongside the last selector. Both rechecks passed. Final build and eight affected Chromium checks passed after order and stale-placement handling.
- Browser fixtures verified two inline IDs despite a repeated placement, isolation across pages and tabs, delayed updates during history viewing, renumbering, deletion during a held request, eviction, stale restoration, live-only ordering and coverage renewal. Missing evidence stayed distinct from an empty result. Cold enumeration issued no original reads in the collection fixture. Two demands reused one retained lookup. Cache pressure, ordinary Markdown handling, inline enlargement and panel behavior passed. No separate first-use timing claim.
- Git whitespace and localized byte checks passed. Native verification used synthetic metadata and fixture files. Browser tests used simulated control. No end-to-end installed Runner generation or real workload artifact inspection was performed because these focused fixtures do not create authenticated backend runs. Cleanup was checked through membership, preview release and read-only bridge behavior.
