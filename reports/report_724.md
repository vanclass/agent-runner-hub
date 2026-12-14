# Session Report

## 1. Task Info
- Task Number: 724
- Task Title: Mixed terminal output and Agent Markdown in Runner Hub
- Task Title (KR): 러너 허브 터미널 출력과 에이전트 마크다운 통합
- Summary: Integrate WG3 content with ordered PTY output and retained work pages using a shared Markdown renderer.
- Summary (KR): WG3 콘텐츠를 순서가 보장된 터미널 출력 및 보관된 작업 페이지와 연결하고 마크다운 렌더러를 공유한다.

## 2. Work Plan
- Trace the capability, fragment offsets and committed PTY cuts through the native adapter and page lifecycle.
- Bind complete content to verified work ranges, project styled cells around typed React blocks and share bounded Markdown with file preview.
- Integrate viewport interactions and retention. Exercise focused browser, protocol and available Windows checks and document fallback boundaries.

## 3. Work Summary
- The native control snapshot exposes the presentation content type and rejects unadvertised subscriptions. RunnerPageStream opts into content on its existing generation-bound log/work subscription. Committed candidate ranges wake the same single-flight drain because existing work events alone cannot provide message bodies. No polling or separate transport was added. Checked AgentRunnerHub/PROJECT_POLICY_INDEX.md and applied runner_information_retrieval_policy.md.
- RunnerContent assembles bounded code-point fragments by execution, turn, kind, content ID and PTY address. RunnerPtyProvenance uses xterm's ordered range, end and commit handling with the row mutation guard. PageContent joins by stream, writer, batch and index within the exact occurrence, work boundary and selector. It verifies the body only inside the witnessed lines, allowing the producer's inline delimiter removal. Arrival order and matching text elsewhere never place a block.
- The live xterm remains the VT authority. PageCells keeps logical styled lines and a physical eviction index. RunnerPages seals cells and cuts before rotation. MixedOutput interleaves disjoint terminal lines with intrinsic-height blocks in one scroll container. A split parser would lose VT continuity and padding would change coordinates. Uncertain output stays in terminal form. Search uses DOM ranges on the mixed view. The viewport manages navigation, selection, clipboard, drag-copy, following and fallback.
- Extracted the bounded token and syntax renderer into markdownDocument.tsx. MarkdownPreview retains file-specific sizing and failure guidance. The Agent renderer supplies code-copy controls and inert GFM. The typed outputRenderers map accepts trusted components with immutable content, copy and fallback props. No Agent HTML execution or resource acquisition is exposed.
- For WG5, add an additive cut after a verified range and pass a scoped verified generated-image handle from the existing image owner. WG6 can extend validated payloads, coverage rules and registered components. Neither later feature ships here. Updated the terminal specification and its index.
- Rich associations are in-memory only. Cold history without fresh witnesses stays ordinary. Missing fragments, unsupported kinds, non-isolated or partial body ranges, rewritten rows, lost coverage and unresolved reflow can leave a message unformatted. Committed lines frozen into the page can survive resize. Pages release content on removal and no rich payload is checkpointed.

## 4. Validation Evidence
- Producer evidence. Inspected the Workspace WG3 associate_completion, AgentMessagePresenter, retained main-buffer writer, frame_output, PresentationStream.content and PresentationAPI. Invoked the actual framing, content emission and subscription/read implementations with a synthetic final publication and work identity. The resulting tests/e2e/runner-content.json includes Unicode fragments ending at code points 512 and 535. This checks producer serialization with controlled input. No running Agent or authenticated desktop session generated the fixture.
- Simulated transport and rendered UI. TypeScript no-emit passed. npm run test:e2e -- work-pages.spec.mjs runner-pty-provenance.spec.mjs log-viewport.spec.mjs page-history.spec.mjs --workers=3 passed 56 Chromium cases (dfc2b3c6-9b6e-4f5b-9c17-82365ff5a879). Mocked native replies and PTY delivery exercise the Hub reader, actual xterm parser, rendered DOM and interaction handlers. Coverage includes split OSC, duplicate delivery, delayed and missing anchors, same-glyph overwrite, gap fallback, repeated text, Unicode, inert HTML, table, checklist, code highlighting and copying, search, selection, drag-copy, bookmark, following, resizing, rotation, deletion, replay and ordinary history. Earlier failures identified missing clipboard routing in the fixture, Chromium's selected trailing space and the disabled bookmark setting. The tests now exercise the bridge, compare the actual selection and enable the bookmark through the menu. Visual review exposed dialog-only syntax colors, now shared and asserted.
- File previews. npm run test:e2e -- composer-attachments.spec.mjs -g Markdown passed 3 Chromium cases in English Light, Korean Black and over-budget raw fallback (11da28c3-1314-46ab-8e38-536d9980332c).
- Windows native protocol. From src-tauri, cargo test --offline --lib --features desktop-terminal,native-io presentation_tests --quiet passed 8 tests with Visual Studio 2022 and setup telemetry disabled. This covers authenticated capability discovery, allowed and rejected subscriptions, generation checks and response handling with controlled packets. git diff --check passed.
- Windows host limitation. Both PowerShell shell entries remained pending without output and were cancelled. The supported Windows WebView probe depends on PowerShell. Native application launch, actual ConPTY delivery with a running producer and WebView rendering remain unverified. No unrelated host diagnosis or shared desktop interaction was attempted.

## 5. User Verification Message
- Verified messages now display Markdown between the original terminal lines on live and retained work pages. The message remains plain when the Hub cannot establish its exact location. Chromium and Windows protocol tests passed. Full Windows desktop behavior remains unverified because PowerShell stalled.

<!-- TASK_END_RUNTIME_METADATA_BEGIN -->
artifact_ref_json: {"repository_namespace":"project-d095b183621fc82fa74029d3","task_number":"724","task_workload_id":"9ba41e7c4cea4b71a14e9268599506c1"}
<!-- TASK_END_RUNTIME_METADATA_END -->
