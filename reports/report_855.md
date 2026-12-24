# Session Report

## 1. Task Info
- Task Number: 855
- Task Title: Reduce repeated Hub Markdown processing
- Task Title (KR): Hub Markdown 반복 처리 최적화
- Summary: Implement WG2 using bounded parsed Markdown reuse and stable mixed-output snapshots.
- Summary (KR): Markdown 파싱 결과와 변경되지 않은 혼합 출력 스냅샷을 재사용해 WG2를 구현한다.

## 2. Work Plan
- Trace verified receipts, immutable content and the live and historical viewport paths against report 854.
- Retain bounded parser data at the page owner and keep image placement, localized controls and copy actions in presentation. Reuse verified placement work only where the snapshot and mutable guards allow it.
- Compare lexer calls across ordinary viewport remounts. Exercise eviction, replacement, fallback, image associations, live terminal updates and historical reuse with focused fixtures.

## 3. Work Summary

- `PageContent` owns a lazy LRU keyed by the immutable `Content` object from the verified receipt. Each page retains at most 32 parser results covering at most 262,144 UTF-16 source code units in total. The source budget bounds retained input and serves as a proxy for token memory. Every miss uses the existing source limit, lexer configuration, render budget, nesting limit and terminal fallback.
- Replacement, invalid guards, scrollback retirement, page deletion and disposal remove the receipt's cached data. Image placement changes evict the affected message. Disconnect releases prior image-associated entries before changing content identity. Verified text-only receipts that survive a stream replacement can retain their tokens. An obsolete block cannot reinsert a retired entry. The cache contains parser data only. Presentation builds image bindings and localized copy controls with its current inputs.
- The page reuses confirmed geometry and fallback rows when the same immutable cell snapshot returns. Mutable receipt guards run first, and a different snapshot still checks mutable placements. The mounted mixed reader skips line and block element projection when its inputs are unchanged. Incremental live groups and the existing cold-history reader cache retain their owners.
- The Hub mixed log is the affected web UI surface in Product AgentRunnerHub. Its registered design domain inventory was empty. The Workspace Project index had no matching request-path policy for this rendering work.
- Viewport DOM creation, syntax highlighting, layout, scroll restoration, search and image presentation still contribute to remount cost. Hub subscriptions, background publication and integrated benchmarking belong to later groups. A larger cache could help when a page presents more than its bounded working set and would retain more memory. Caching rendered elements across remounts would also require a separate lifetime and invalidation design for presentation state.

## 4. Validation Evidence

- The same image-bearing message and three Chromium tab returns produced six lexer calls before implementation and zero after the cache was warm. The baseline reached the count assertion and failed there as expected. The final fixture preserved fragmented Unicode image placement, emphasis, tables and source copy. Run IDs `1440bbaa-48a0-4dc7-8ec4-5e76b62513a7` and `de684d7b-59ac-4fbd-bd27-948df89d41d7`.
- The focused page-owner fixture used 33 guarded messages. Confirming a fresh snapshot wrapper over the same rows read 99 rows. Projecting the same immutable snapshot again read zero. The fixture confirmed a cache hit, reconstruction after eviction, replacement with different text under the same ID, retirement after invalidating a guard on the same snapshot, and release on page clear.
- `npm run build` passed with Vite's chunk-size warning. The three focused Chromium runs passed 11, 14 and 4 case executions. They covered highlighted code and code copy, preview rendering limits, ordinary terminal fallback, live chunks and reflow, image release and deletion, mixed theme and history navigation, cold Markdown reuse, and shared Direct Run and Task Run replacement paths. Additional run IDs `5dcebaca-7c97-4d58-8891-fa36f3cb066b` and `1191d6ec-bb05-415d-9764-11949313b169`.
- The fixtures exercised shared code downstream of provider delivery. Live Codex and Claude sessions and native WebView timing were outside the executed checks. The measurements establish reductions in lexer calls and placement row reads. End-to-end CPU, paint and tab-switch latency remain unmeasured.

## 5. User Verification Message

- Focused automated verification passed. An ordinary mixed page can reuse verified Agent Markdown on tab return, and eviction falls back to rebuilding the same presentation. No manual verification is required for the scoped processing and rendering checks.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"855","task_workload_id":"540cbf1a687d4deeb83fe5ca1994ab33"}
<!-- TASK_END_RUNTIME_METADATA_END -->
